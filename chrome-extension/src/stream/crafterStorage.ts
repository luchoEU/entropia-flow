import type IStorageArea from '../chrome/IStorageArea'
import { validateRecipe } from '../view/application/helpers/crafterDetail'
import { loadBlueprintList } from '../web/nexus.background'
import { renameNewBlueprintName } from '../web/rename'
export { selectMissingCrafterRecipes } from './crafterRecipeQueue'

export type CrafterAction = { type: string; name: string; value?: string }

let localBlueprintWrites: Promise<void> = Promise.resolve()
/** Use a cross-window lock when available; the fallback serializes this process. */
export function withCrafterBlueprintLock<T>(operation: () => Promise<T>): Promise<T> {
    if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request('entropia-flow-crafter-blueprints', operation)
    const result = localBlueprintWrites.then(operation)
    localBlueprintWrites = result.then(() => {}, () => {})
    return result
}

/** Apply only the view's edits to the newest shared state, preserving unrelated updates. */
export function mergeCrafterBlueprintEdits(before: any, edited: any, latest: any): any {
    const object = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value)
    if (JSON.stringify(before) === JSON.stringify(edited)) return latest
    if (!object(edited)) return edited
    const original = object(before) ? before : {}
    const result = object(latest) ? { ...latest } : {}
    for (const key of new Set([...Object.keys(original), ...Object.keys(edited)])) {
        if (!Object.prototype.hasOwnProperty.call(edited, key)) { delete result[key]; continue }
        if (JSON.stringify(original[key]) === JSON.stringify(edited[key])) continue
        Object.defineProperty(result, key, { value: mergeCrafterBlueprintEdits(original[key], edited[key], result[key]), enumerable: true, configurable: true, writable: true })
    }
    return result
}

export function parseCrafterQueueAction(action: CrafterAction): { owner: string; names: string[] } {
    const owner = typeof action.name === 'string' ? action.name.trim() : ''
    if (!/^[a-f0-9-]{36}$/i.test(owner)) throw new Error('Invalid recipe queue owner.')
    let names: unknown
    try { names = JSON.parse(action.value ?? '') } catch { throw new Error('Invalid recipe queue.') }
    if (!Array.isArray(names) || names.length > 50000 || names.some(name => typeof name !== 'string' || !name.trim() || name.length > 500)) throw new Error('Invalid recipe queue.')
    return { owner, names: names.map(name => name.trim()) }
}

type RecipeJob = { name: string; owners: Set<string>; manual: boolean; started: boolean; promise: Promise<void>; resolve: () => void; reject: (error: unknown) => void }
/** Share pending requests and bound the number of actual recipe downloads. */
export class CrafterRecipeQueue {
    private readonly pending = new Map<string, RecipeJob>()
    private readonly failed = new Set<string>()
    private readonly interests = new Map<string, Set<string>>()
    private readonly leases = new Map<string, ReturnType<typeof setTimeout>>()
    private readonly waiting: RecipeJob[] = []
    private active = 0
    private changed: () => void = () => {}
    constructor(private readonly fetch: (name: string, isManual: () => boolean) => Promise<void>, private readonly limit = 3) {}
    onChange(callback: () => void): void { this.changed = callback }
    snapshot(): Record<string, 'queued' | 'loading' | 'failed'> {
        return Object.fromEntries([...Array.from(this.failed, name => [name, 'failed'] as const), ...[...this.pending].map(([name, job]) => [name, job.started ? 'loading' : 'queued'] as const)])
    }
    reconcile(blueprints: Record<string, any>): void {
        let changed = false
        for (const name of this.failed) {
            const local = blueprints[name]?.user?.materials
            const web = blueprints[name]?.web?.blueprint
            const materials = web?.data?.value?.materials
            if (Array.isArray(local) && local.length || Array.isArray(materials) && materials.length && !web?.errors?.length) {
                this.failed.delete(name); changed = true
            }
        }
        if (changed) this.notify()
    }
    load(name: string): Promise<void> {
        this.failed.delete(name)
        const job = this.ensure(name)
        job.manual = true
        this.pump()
        return job.promise
    }
    replace(owner: string, names: string[]): void {
        const previous = this.interests.get(owner) ?? new Set<string>()
        const next = new Set(names)
        const lease = this.leases.get(owner)
        if (lease) clearTimeout(lease)
        this.leases.delete(owner)
        if (next.size) {
            const timer = setTimeout(() => this.replace(owner, []), 30000)
            ;(timer as any).unref?.()
            this.leases.set(owner, timer)
        }
        if (next.size) this.interests.set(owner, next); else this.interests.delete(owner)
        for (const name of previous) if (!next.has(name)) {
            const job = this.pending.get(name)
            if (!job) continue
            job.owners.delete(owner)
            if (!job.started && !job.manual && !job.owners.size) {
                this.pending.delete(name)
                const index = this.waiting.indexOf(job)
                if (index >= 0) this.waiting.splice(index, 1)
                job.resolve()
            }
        }
        for (const name of next) {
            if (this.failed.has(name)) continue
            if (previous.has(name) && !this.pending.has(name)) continue
            const job = this.ensure(name)
            job.owners.add(owner)
            void job.promise.catch(() => {})
        }
        this.notify()
        this.pump()
    }
    private ensure(name: string): RecipeJob {
        const existing = this.pending.get(name)
        if (existing) return existing
        let resolve!: () => void, reject!: (error: unknown) => void
        const promise = new Promise<void>((ok, fail) => { resolve = ok; reject = fail })
        const job: RecipeJob = { name, owners: new Set(), manual: false, started: false, promise, resolve, reject }
        this.pending.set(name, job)
        this.waiting.push(job)
        this.notify()
        return job
    }
    private notify(): void { try { this.changed() } catch { /* Observers do not affect downloads. */ } }
    private pump(): void {
        while (this.active < this.limit && this.waiting.length) {
            const job = this.waiting.shift()!
            job.started = true
            this.active++
            this.notify()
            const finish = (error?: unknown) => {
                this.active--
                if (this.pending.get(job.name) === job) this.pending.delete(job.name)
                if (error !== undefined) this.failed.add(job.name)
                this.notify()
                this.pump()
                if (error === undefined) job.resolve(); else job.reject(error)
            }
            void Promise.resolve().then(() => this.fetch(job.name, () => job.manual)).then(() => finish(), error => finish(error ?? new Error('Recipe load failed.')))
        }
    }
}

export async function fetchCrafterRecipe(name: string): Promise<any> {
    const { loadFromWebMultiple } = await import('../web/loader')
    const renamed = renameNewBlueprintName(name)
    const names = renamed === name ? [name] : [name, renamed]
    let result: any = {}
    try {
        for await (const response of loadFromWebMultiple(names, (source, requested) => source.loadBlueprint(requested))) {
            if (response.data || response.errors) result = response
        }
    } catch (error) {
        result = { errors: [{ message: error instanceof Error ? error.message : 'Blueprint unavailable.', href: '' }] }
    }
    return result
}

/** Refresh effective recipe items independently so one failure does not stop the rest. */
export async function refreshCrafterRecipeItems(blueprint: any, load: (name: string) => Promise<void>): Promise<void> {
    const recipe = blueprint?.web?.blueprint?.data?.value
    const materials = Array.isArray(blueprint?.user?.materials) ? blueprint.user.materials : recipe?.materials ?? []
    const names = [...new Set<string>([...materials.map((item: any) => item?.name), recipe?.item?.name]
        .filter((name): name is string => typeof name === 'string' && !!name.trim()).map((name: string) => name.trim()))]
    const failed: string[] = []
    for (const name of names) {
        try { await load(name) } catch { failed.push(name) }
    }
    if (failed.length) throw new Error(`Could not refresh item data: ${failed.join(', ')}. Retry.`)
}

/** Call under the same storage lock used by recipe and favorite edits. */
export async function storeCrafterRecipe(area: IStorageArea, name: string, result: any): Promise<void> {
    const blueprints = await area.get('craft-blueprints') ?? {}
    const current = blueprints[name] ?? {}
    const previous = current.web?.blueprint
    if (!result.data) {
        await area.set('craft-blueprints', { ...blueprints, [name]: { ...current, web: { ...current.web, blueprint: { data: previous?.data, errors: result.errors ?? [{ message: 'Blueprint unavailable.', href: '' }] } } } })
        throw new Error('Blueprint unavailable. Retry.')
    }
    const value = { ...result.data.value, name, item: { ...result.data.value.item, name: name.split('Blueprint')[0].trim() } }
    await area.set('craft-blueprints', { ...blueprints, [name]: { ...current, web: { ...current.web, blueprint: { data: { ...result.data, value } } } } })
}

/** Read only data needed by the layout; sessions and budgets remain private to the role. */
export async function loadCrafterState(area: IStorageArea) {
    const [web, blueprints, favorites] = await Promise.all([
        area.get('craft-webData'), area.get('craft-blueprints'), area.get('craft-stared'),
    ])
    if (!web && !blueprints && !favorites) return undefined
    return {
        catalog: Array.isArray(web?.simpleBlueprintList) ? web.simpleBlueprintList : [],
        refreshedAt: web?.refreshedAt,
        catalogError: web?.catalogError,
        blueprints: Object.fromEntries(Object.entries(blueprints ?? {}).map(([name, entry]: [string, any]) => [name, { web: entry?.web, user: entry?.user }])),
        favorites: Array.isArray(favorites?.list) ? favorites.list : [],
    }
}

/** Caller serializes mutations with other writes to the same storage. */
export async function saveCrafterAction(area: IStorageArea, action: CrafterAction): Promise<void> {
    if (action.type === 'crafter-catalog-refresh') {
        const list = await loadBlueprintList()
        const current = await area.get('craft-webData') ?? {}
        if (!list?.length) {
            await area.set('craft-webData', { ...current, catalogError: 'Blueprint catalog unavailable. Retry.' })
            throw new Error('Blueprint catalog unavailable. Retry.')
        }
        await area.set('craft-webData', { ...current, simpleBlueprintList: list, refreshedAt: Date.now(), catalogError: undefined })
        return
    }
    const name = typeof action.name === 'string' ? action.name.trim() : ''
    if (!name) throw new Error('Blueprint name is required.')
    if (action.type === 'crafter-favorite' || action.type === 'crafter-unfavorite') {
        const current = await area.get('craft-stared') ?? { expanded: true, sortType: 0, list: [] }
        const list = Array.isArray(current.list) ? current.list.filter((entry: unknown) => typeof entry === 'string' && entry !== name) : []
        if (action.type === 'crafter-favorite') list.push(name)
        await area.set('craft-stared', { ...current, list })
        if (action.type === 'crafter-favorite') {
            const blueprints = await area.get('craft-blueprints') ?? {}
            if (!blueprints[name]) await area.set('craft-blueprints', { ...blueprints, [name]: {} })
        }
        return
    }
    if (action.type === 'crafter-recipe-load' || action.type === 'crafter-recipe-ensure') {
        if (action.type === 'crafter-recipe-ensure') {
            const existing = (await area.get('craft-blueprints'))?.[name]?.web?.blueprint
            if (existing?.data || existing?.errors || existing?.loading) return
        }
        await storeCrafterRecipe(area, name, await fetchCrafterRecipe(name))
        return
    }
    if (action.type !== 'crafter-recipe-save' && action.type !== 'crafter-recipe-reset') throw new Error('Invalid Crafter action.')
    const blueprints = await area.get('craft-blueprints') ?? {}
    const current = blueprints[name] ?? {}
    if (action.type === 'crafter-recipe-reset') {
        const { user, ...remaining } = current
        await area.set('craft-blueprints', { ...blueprints, [name]: remaining })
        return
    }
    let materials: unknown
    try { materials = JSON.parse(action.value ?? '') } catch { throw new Error('Invalid recipe.') }
    if (!Array.isArray(materials) || materials.some(row => !row || typeof row.name !== 'string' || typeof row.quantity !== 'string')) throw new Error('Invalid recipe.')
    const clean = materials.map(row => ({ name: row.name.trim(), quantity: row.quantity.trim() }))
    const error = validateRecipe(clean)
    if (error) throw new Error(error)
    await area.set('craft-blueprints', { ...blueprints, [name]: { ...current, user: { ...current.user, materials: clean } } })
}

/** Apply a local item override without changing its shared markup, notes, or web data. */
export function updateCrafterItem<T extends { map: Record<string, any> }>(state: T, action: CrafterAction & { unit?: string }): T {
    const name = typeof action.name === 'string' ? action.name.trim() : ''
    if (!name) throw new Error('Item name is required.')
    const item = state.map[name] ?? { markup: {} }
    let user: any
    if (action.type === 'crafter-item-override') {
        const value = typeof action.value === 'string' && action.value.trim() ? Number(action.value) : NaN
        const type = typeof action.unit === 'string' ? action.unit.trim() : ''
        if (!type || !Number.isFinite(value) || value < 0) throw new Error('Enter a type and a non-negative unit TT value.')
        user = { name, type, value, valueOnEdit: action.value!.trim() }
    } else if (action.type !== 'crafter-item-reset') throw new Error('Invalid item action.')
    return { ...state, map: { ...state.map, [name]: { ...item, markup: item.markup ?? {}, user } } }
}

const pendingCrafterMaterialLoads = new Map<string, Promise<any>>()

/** Load an item's web data while preserving cached results on failure. */
export async function loadCrafterMaterial<T extends { map: Record<string, any> }>(state: T, name: string, kind: 'item' | 'rawMaterials' | 'usage'): Promise<{ state: T; failed: boolean }> {
    if (typeof name !== 'string' || !name.trim()) throw new Error('Item name is required.')
    const key = JSON.stringify([kind, name])
    let pending = pendingCrafterMaterialLoads.get(key)
    if (!pending) {
        pending = (async () => {
            let result: any = {}
            try {
                const { loadFromWeb } = await import('../web/loader')
                for await (const response of loadFromWeb<any>(source => kind === 'item' ? source.loadItem(name) : kind === 'usage' ? source.loadUsage(name) : source.loadRawMaterials(name))) {
                    if (response.data || response.errors) result = response
                }
            } catch (error) { result = { errors: [{ message: error instanceof Error ? error.message : 'Material unavailable.', href: '' }] } }
            return result
        })()
        pendingCrafterMaterialLoads.set(key, pending)
        void pending.finally(() => { if (pendingCrafterMaterialLoads.get(key) === pending) pendingCrafterMaterialLoads.delete(key) })
    }
    const result = await pending
    const item = state.map[name] ?? { markup: {} }
    const prior = item.web?.[kind]
    const failed = !result.data
    const value = failed ? { data: prior?.data, errors: result.errors ?? [{ message: 'Material unavailable.', href: '' }] } : result
    return { state: { ...state, map: { ...state.map, [name]: { ...item, markup: item.markup ?? {}, web: { ...item.web, [kind]: value } } } }, failed }
}
