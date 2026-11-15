import type IStorageArea from '../chrome/IStorageArea'
import { validateRecipe } from '../view/application/helpers/crafterDetail'
import { loadBlueprintList } from '../web/nexus.background'
import { renameNewBlueprintName } from '../web/rename'

export type CrafterAction = { type: string; name: string; value?: string }

/** Share pending requests and bound the number of actual recipe downloads. */
export class CrafterRecipeQueue {
    private readonly pending = new Map<string, Promise<void>>()
    private readonly waiting: (() => void)[] = []
    private active = 0
    constructor(private readonly fetch: (name: string) => Promise<void>, private readonly limit = 3) {}
    load(name: string): Promise<void> {
        const existing = this.pending.get(name)
        if (existing) return existing
        const work = new Promise<void>((resolve, reject) => {
            this.waiting.push(() => {
                this.active++
                Promise.resolve().then(() => this.fetch(name)).then(resolve, reject).finally(() => { this.active--; this.pump() })
            })
        })
        this.pending.set(name, work)
        void work.finally(() => { if (this.pending.get(name) === work) this.pending.delete(name) }).catch(() => {})
        this.pump()
        return work
    }
    private pump(): void { while (this.active < this.limit && this.waiting.length) this.waiting.shift()!() }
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

/** Load an item's web data while preserving cached results on failure. */
export async function loadCrafterMaterial<T extends { map: Record<string, any> }>(state: T, name: string, kind: 'item' | 'rawMaterials' | 'usage'): Promise<{ state: T; failed: boolean }> {
    if (typeof name !== 'string' || !name.trim()) throw new Error('Item name is required.')
    const { loadFromWeb } = await import('../web/loader')
    let result: any = {}
    try {
        for await (const response of loadFromWeb<any>(source => kind === 'item' ? source.loadItem(name) : kind === 'usage' ? source.loadUsage(name) : source.loadRawMaterials(name))) {
            if (response.data || response.errors) result = response
        }
    } catch (error) { result = { errors: [{ message: error instanceof Error ? error.message : 'Material unavailable.', href: '' }] } }
    const item = state.map[name] ?? { markup: {} }
    const prior = item.web?.[kind]
    const failed = !result.data
    const value = failed ? { data: prior?.data, errors: result.errors ?? [{ message: 'Material unavailable.', href: '' }] } : result
    return { state: { ...state, map: { ...state.map, [name]: { ...item, markup: item.markup ?? {}, web: { ...item.web, [kind]: value } } } }, failed }
}
