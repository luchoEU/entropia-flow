import { CraftingTracker } from './craftingTracker'
import type { CraftingSessionState } from './craftingSession'
import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { createInitialStreamState } from './defaultLayouts'

describe('crafting tracker', () => {
    it('records limited blueprint wear and reconciles estimated residue on refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const blueprint = 'Widget Blueprint (L)'
        let saved: CraftingSessionState | undefined
        const source = { blueprints: { [blueprint]: { web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', value: 0.1, quantity: 2 }] } } } } } } }
        const storage = { loadCraftingSession: async () => saved, saveCraftingSession: async (value: CraftingSessionState) => { saved = JSON.parse(JSON.stringify(value)) }, loadCrafterState: async () => source, loadItems: async () => ({ map: { [blueprint]: { markup: { value: 150, unit: '%' } } } }), loadLast: async () => ({ showMarkup: false }) }
        const tracker = new CraftingTracker(storage)
        await tracker.initialize([])
        await tracker.select(blueprint, [])
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        // ============================================================================
        // ACT
        // ============================================================================
        await tracker.observe([{ time: 20, total: 0.3, items: [{ name: 'Widget', value: 0.3, quantity: 1 }] }])
        const session = (await tracker.getVariables())[0].value
        const calculate = (snapshotTime: number, deltaNoMarkup: number) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { craftingSession: session, currentInventory: { snapshotTime }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup } }).map(entry => [entry.name, entry.value]))
        const before = calculate(10, 0)
        const after = calculate(30, 0.04)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved?.clicks[0]).toMatchObject({ limitedWearIncluded: true, outcome: 'success' })
        expect(saved?.clicks[0].costTT).toBeCloseTo(0.21)
        expect(saved?.clicks[0].costMarkup).toBeCloseTo(0.215)
        expect(before).toMatchObject({ craftingValid: true, craftingEstimated: true, craftingReturnTip: 'Loot: 0.30 PED / Cycle: 0.21 PED' })
        expect(after).toMatchObject({ craftingValid: true, craftingEstimated: false, craftingDelta: '0.04', craftingReturnTip: 'Loot: 0.30 PED / Cycle: 0.26 PED' })
    })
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
    it('persists a matched screen-only failure across restart and clears it on reset', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const blueprint = 'Widget Blueprint'
        let saved: CraftingSessionState | undefined
        const storage = { loadCraftingSession: async () => saved, saveCraftingSession: async (value: CraftingSessionState) => { saved = JSON.parse(JSON.stringify(value)) }, loadCrafterState: async () => ({ catalog: [blueprint], blueprints: { [blueprint]: { web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', value: 1, quantity: 1 }] } } } } } } }), loadItems: async () => ({ map: {} }), loadLast: async () => ({ showMarkup: false }) }
        const tracker = new CraftingTracker(storage)
        const groups = [1.08, 1.20, 1.41].map((total, i) => ({ time: (i + 1) * 100, total, items: [{ name: 'Widget', value: total, quantity: 1 }] }))
        const results = groups.map((group, i) => ({ number: 13 + i, outcome: 'success', value: group.total }))
        results.push({ number: 16, outcome: 'failed', value: 0 })
        await tracker.initialize([])
        await tracker.select(blueprint, [])
        await tracker.observe(groups)
        // ============================================================================
        // ACT
        // ============================================================================
        await tracker.acceptScreen({ blueprint, results }, groups)
        const restored = new CraftingTracker(storage)
        await restored.initialize(groups)
        await restored.acceptScreen({ blueprint, results }, groups)
        const resumed = (await restored.getVariables())[0].value as any
        await restored.reset(groups)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(resumed.clicks.filter((click: any) => click.outcome === 'failed')).toHaveLength(1)
        expect(resumed.clicks[3]).toMatchObject({ screenNumber: 16, loot: 0, cost: null })
        expect(saved?.clicks).toEqual([])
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
