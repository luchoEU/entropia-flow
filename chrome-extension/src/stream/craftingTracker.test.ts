import { CraftingTracker } from './craftingTracker'
import type { CraftingSessionState } from './craftingSession'

describe('crafting tracker', () => {
    it('resumes tracking after a reset recovers from an initial storage failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let fail = true
        let saved: CraftingSessionState | undefined
        const tracker = new CraftingTracker({ loadCraftingSession: async () => { if (fail) throw new Error('unavailable'); return saved }, saveCraftingSession: async state => { saved = state }, loadCrafterState: async () => ({}), loadItems: async () => ({ map: {} }), loadLast: async () => ({ showMarkup: false }) })
        await tracker.initialize([])
        fail = false
        // ============================================================================
        // ACT
        // ============================================================================
        await tracker.reset([])
        await tracker.observe([{ time: 1, total: 0.1, items: [] }])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved?.clicks).toHaveLength(1)
        expect((await tracker.getVariables())[0].value).toMatchObject({ error: '' })
    })
    it('reports a failed reset without silently discarding the tracked session', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved: CraftingSessionState | undefined
        let fail = false
        const storage = { loadCraftingSession: async () => saved, saveCraftingSession: async (value: CraftingSessionState) => { if (fail) throw new Error('disk unavailable'); saved = value }, loadCrafterState: async () => ({ catalog: [], blueprints: {} }), loadItems: async () => ({ map: {} }), loadLast: async () => ({ showMarkup: false }) }
        const tracker = new CraftingTracker(storage)
        await tracker.initialize([])
        await tracker.observe([{ time: 1, total: 1, items: [] }])
        fail = true
        // ============================================================================
        // ACT
        // ============================================================================
        const reset = tracker.reset([])
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(reset).rejects.toThrow('disk unavailable')
        expect(saved?.clicks).toHaveLength(1)
        expect((await tracker.getVariables())[0].value).toMatchObject({ error: expect.stringContaining('disk unavailable') })
    })
    it('marks a saved session incomplete when its game-log groups have disappeared', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved: CraftingSessionState = { selected: 'A', boundary: 0, clicks: [{ id: '1', blueprint: 'A', product: 'A', cost: 1, loot: 2, outcome: 'success' }] }
        const tracker = new CraftingTracker({ loadCraftingSession: async () => saved, saveCraftingSession: async state => { saved = state }, loadCrafterState: async () => ({}), loadItems: async () => ({ map: {} }), loadLast: async () => ({ showMarkup: false }) })
        // ============================================================================
        // ACT
        // ============================================================================
        await tracker.initialize([])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.incomplete).toBe(true)
    })
    it('accepts only a detected blueprint that matches the catalog', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved: CraftingSessionState | undefined
        const storage = { loadCraftingSession: async () => saved, saveCraftingSession: async (value: CraftingSessionState) => { saved = value }, loadCrafterState: async () => ({ catalog: ['Widget Blueprint'], blueprints: {} }), loadItems: async () => ({ map: {} }), loadLast: async () => ({ showMarkup: false }) }
        const tracker = new CraftingTracker(storage)
        await tracker.initialize([])
        // ============================================================================
        // ACT
        // ============================================================================
        await tracker.acceptScreen({ blueprint: 'widget blueprint', results: [] }, [])
        const rejected = tracker.acceptScreen({ blueprint: 'Unknown Blueprint', results: [] }, [])
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(rejected).rejects.toThrow('does not match the catalog')
        expect(saved?.selected).toBe('Widget Blueprint')
    })
    it('persists costs before switching blueprint and does not guess missed costs on restart', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved: CraftingSessionState | undefined
        const source = { blueprints: { A: { web: { blueprint: { data: { value: { item: { name: 'A product' }, materials: [{ name: 'Ore', value: 0.1, quantity: 2 }] } } } } }, B: { web: { blueprint: { data: { value: { item: { name: 'B product' }, materials: [{ name: 'Ore', value: 0.1, quantity: 3 }] } } } } } } }
        const storage = { loadCraftingSession: async () => saved, saveCraftingSession: async (value: CraftingSessionState) => { saved = JSON.parse(JSON.stringify(value)) }, loadCrafterState: async () => source, loadItems: async () => ({ map: {} }), loadLast: async () => ({ showMarkup: false }) }
        const tracker = new CraftingTracker(storage)
        await tracker.initialize([])
        await tracker.select('A', [])
        // ============================================================================
        // ACT
        // ============================================================================
        await tracker.select('B', [{ time: 1, items: [{ name: 'A product' }] }])
        await tracker.observe([{ time: 1, items: [{ name: 'A product' }] }, { time: 2, items: [] }])
        const restored = new CraftingTracker(storage)
        await restored.initialize([{ time: 1, items: [{ name: 'A product' }] }, { time: 2, items: [] }, { time: 3, items: [] }])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved?.selected).toBe('B')
        expect(saved?.clicks.map(click => [click.blueprint, click.cost, click.outcome])).toEqual([['A', 0.2, 'success'], ['B', 0.30000000000000004, 'unknown'], ['', null, 'unknown']])
    })
})
