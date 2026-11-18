import { applyCraftingScreenReading, craftingSelection, initialCraftingSession, updateCraftingSession, type CraftingScreenReading, type CraftingSessionState } from './craftingSession'
import type { StreamStateVariable } from './data'

interface CraftingTrackerStorage {
    loadCraftingSession(): Promise<CraftingSessionState | undefined>
    saveCraftingSession(state: CraftingSessionState): Promise<void>
    loadCrafterState(): Promise<any>
    loadItems(): Promise<{ map: Record<string, any> }>
    loadLast(): Promise<{ showMarkup: boolean }>
}
type Groups = Array<{ time: number; items: Array<{ name: string; value?: number; quantity?: number }>; total?: number }>

/** Serializes observations and selection changes so earlier groups keep their original cost. */
export class CraftingTracker {
    onChanged?: () => Promise<void>
    private state = initialCraftingSession()
    private tail: Promise<void> = Promise.resolve()
    private ready = false
    private failure = ''
    constructor(private readonly storage: CraftingTrackerStorage) {}
    getName() { return 'craftingSession' }
    async getVariables(): Promise<StreamStateVariable[]> {
        let current
        try { current = await this.selected() } catch { /* The current recipe can be temporarily unavailable. */ }
        return [{ name: 'craftingSession', value: { ...this.state, clicks: this.state.clicks.map(click => ({ ...click })), currentCostTT: current?.costTT ?? null, currentCostMarkup: current?.costMarkup ?? null, error: this.failure } as any, description: 'Crafting session click records and selected blueprint.' }]
    }
    private enqueue(task: () => Promise<void>): Promise<void> {
        const operation = this.tail.then(task)
        this.tail = operation.catch(() => {})
        return operation
    }
    private async save(next: CraftingSessionState) {
        await this.storage.saveCraftingSession(next)
        this.state = next
        this.failure = ''
        this.ready = true
        await this.onChanged?.()
    }
    async initialize(groups: Groups) {
        await this.enqueue(async () => {
            try {
                const stored = await this.storage.loadCraftingSession()
                if (stored && (typeof stored.selected !== 'string' || !Array.isArray(stored.clicks) || !Number.isFinite(stored.boundary))) throw new Error('Invalid saved crafting session')
                this.state = stored ?? initialCraftingSession(Math.max(0, ...groups.map(group => group.time)))
                if (stored) {
                    this.state = updateCraftingSession(this.state, groups, null)
                    if (stored.clicks.length && !groups.length) this.state = { ...this.state, incomplete: true }
                }
                await this.storage.saveCraftingSession(this.state)
                this.ready = true
            } catch (error) {
                this.failure = `Crafting tracking unavailable: ${error instanceof Error ? error.message : String(error)}`
            }
            await this.onChanged?.()
        })
    }
    private async selected(items?: { map: Record<string, any> }) {
        if (!this.state.selected) return null
        const [source, actualItems, last] = await Promise.all([this.storage.loadCrafterState(), items ?? this.storage.loadItems(), this.storage.loadLast()])
        const tt = craftingSelection(this.state.selected, source, actualItems.map ?? {}, false)
        const markup = craftingSelection(this.state.selected, source, actualItems.map ?? {}, true)
        return tt ? { ...tt, cost: last.showMarkup ? markup?.cost ?? null : tt.cost, costTT: tt.cost, costMarkup: markup?.cost ?? null } : null
    }
    private async update(groups: Groups): Promise<CraftingSessionState> {
        const known = new Map(this.state.clicks.map(click => [click.id, click]))
        const needsSelection = groups.some(group => group.time > this.state.boundary && !known.has(String(group.time)))
        const needsItems = needsSelection || groups.some(group => { const previous = known.get(String(group.time)); return previous?.lootMarkupParts && group.items.length > previous.lootMarkupParts.length })
        const items = needsItems ? await this.storage.loadItems() : undefined
        return updateCraftingSession(this.state, groups, needsSelection ? await this.selected(items) : null, items?.map)
    }
    observe(groups: Groups): Promise<void> {
        if (!this.ready) return Promise.resolve()
        const snapshot = groups.map(group => ({ time: group.time, total: group.total, items: group.items.map(item => ({ name: item.name, value: item.value, quantity: item.quantity })) }))
        return this.enqueue(async () => {
            try {
                const next = await this.update(snapshot)
                if (JSON.stringify(next) !== JSON.stringify(this.state)) await this.save(next)
            } catch (error) { this.failure = `Crafting tracking unavailable: ${error instanceof Error ? error.message : String(error)}`; await this.onChanged?.(); throw error }
        })
    }
    select(name: string, groups: Groups): Promise<void> {
        if (!this.ready) return Promise.reject(new Error('Crafting tracking is not ready'))
        const snapshot = groups.map(group => ({ time: group.time, total: group.total, items: group.items.map(item => ({ name: item.name, value: item.value, quantity: item.quantity })) }))
        return this.enqueue(async () => {
            try {
                const current = await this.update(snapshot)
                await this.save({ ...current, selected: name })
            } catch (error) { this.failure = `Crafting tracking unavailable: ${error instanceof Error ? error.message : String(error)}`; await this.onChanged?.(); throw error }
        })
    }
    async acceptScreen(reading: CraftingScreenReading, groups: Groups): Promise<string> {
        if (!this.ready) throw new Error('Crafting tracking is not ready')
        let selected = ''
        const snapshot = groups.map(group => ({ time: group.time, total: group.total, items: group.items.map(item => ({ name: item.name, value: item.value, quantity: item.quantity })) }))
        await this.enqueue(async () => {
            const source = await this.storage.loadCrafterState()
            const name = typeof reading?.blueprint === 'string' ? reading.blueprint.trim() : ''
            const names = new Set<string>([...(Array.isArray(source?.catalog) ? source.catalog : []), ...Object.keys(source?.blueprints ?? {})])
            const matches = [...names].filter(candidate => candidate.toLowerCase() === name.toLowerCase())
            if (matches.length !== 1 || !Array.isArray(reading?.results)) throw new Error('The detected blueprint does not match the catalog.')
            const current = await this.update(snapshot)
            const next = applyCraftingScreenReading({ ...current, selected: matches[0] }, { blueprint: matches[0], results: reading.results })
            await this.save(next)
            selected = matches[0]
        })
        return selected
    }
    reset(groups: Groups): Promise<void> {
        return this.enqueue(async () => {
            try { await this.save({ ...initialCraftingSession(Math.max(0, ...groups.map(group => group.time))), incomplete: false, selected: this.state.selected }) }
            catch (error) { this.failure = `Crafting tracking unavailable: ${error instanceof Error ? error.message : String(error)}`; await this.onChanged?.(); throw error }
        })
    }
}
