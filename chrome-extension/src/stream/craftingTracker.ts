import { applyCraftingScreenReading, craftingSelection, initialCraftingSession, updateCraftingSession, type CraftingScreenReading, type CraftingSessionState } from './craftingSession'
import type { StreamStateVariable } from './data'

interface CraftingTrackerStorage {
    loadCraftingSession(): Promise<CraftingSessionState | undefined>
    saveCraftingSession(state: CraftingSessionState): Promise<void>
    loadCrafterState(): Promise<any>
    loadItems(): Promise<{ map: Record<string, any> }>
    loadLast(): Promise<{ showMarkup: boolean }>
}
type Groups = Array<{ time: number; items: Array<{ name: string }>; total?: number }>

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
        return [{ name: 'craftingSession', value: { ...this.state, clicks: this.state.clicks.map(click => ({ ...click })), error: this.failure } as any, description: 'Crafting session click records and selected blueprint.' }]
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
    private async selected() {
        if (!this.state.selected) return null
        const [source, items, last] = await Promise.all([this.storage.loadCrafterState(), this.storage.loadItems(), this.storage.loadLast()])
        return craftingSelection(this.state.selected, source, items.map ?? {}, !!last.showMarkup)
    }
    private async update(groups: Groups): Promise<CraftingSessionState> {
        const known = new Set(this.state.clicks.map(click => click.id))
        const needsSelection = groups.some(group => group.time > this.state.boundary && !known.has(String(group.time)))
        return updateCraftingSession(this.state, groups, needsSelection ? await this.selected() : null)
    }
    observe(groups: Groups): Promise<void> {
        if (!this.ready) return Promise.resolve()
        const snapshot = groups.map(group => ({ time: group.time, total: group.total, items: group.items.map(item => ({ name: item.name })) }))
        return this.enqueue(async () => {
            try {
                const next = await this.update(snapshot)
                if (JSON.stringify(next) !== JSON.stringify(this.state)) await this.save(next)
            } catch (error) { this.failure = `Crafting tracking unavailable: ${error instanceof Error ? error.message : String(error)}`; await this.onChanged?.(); throw error }
        })
    }
    select(name: string, groups: Groups): Promise<void> {
        if (!this.ready) return Promise.reject(new Error('Crafting tracking is not ready'))
        const snapshot = groups.map(group => ({ time: group.time, total: group.total, items: group.items.map(item => ({ name: item.name })) }))
        return this.enqueue(async () => {
            try {
                const current = await this.update(snapshot)
                await this.save({ ...current, selected: name })
            } catch (error) { this.failure = `Crafting tracking unavailable: ${error instanceof Error ? error.message : String(error)}`; await this.onChanged?.(); throw error }
        })
    }
    acceptScreen(reading: CraftingScreenReading, groups: Groups): Promise<void> {
        if (!this.ready) return Promise.reject(new Error('Crafting tracking is not ready'))
        const snapshot = groups.map(group => ({ time: group.time, total: group.total, items: group.items.map(item => ({ name: item.name })) }))
        return this.enqueue(async () => {
            const source = await this.storage.loadCrafterState()
            const name = typeof reading?.blueprint === 'string' ? reading.blueprint.trim() : ''
            const names = new Set<string>([...(Array.isArray(source?.catalog) ? source.catalog : []), ...Object.keys(source?.blueprints ?? {})])
            const matches = [...names].filter(candidate => candidate.toLowerCase() === name.toLowerCase())
            if (matches.length !== 1 || !Array.isArray(reading?.results)) throw new Error('The detected blueprint does not match the catalog.')
            const current = await this.update(snapshot)
            const next = applyCraftingScreenReading({ ...current, selected: matches[0] }, { blueprint: matches[0], results: reading.results })
            await this.save(next)
        })
    }
    reset(groups: Groups): Promise<void> {
        return this.enqueue(async () => {
            try { await this.save({ ...initialCraftingSession(Math.max(0, ...groups.map(group => group.time))), incomplete: false, selected: this.state.selected }) }
            catch (error) { this.failure = `Crafting tracking unavailable: ${error instanceof Error ? error.message : String(error)}`; await this.onChanged?.(); throw error }
        })
    }
}
