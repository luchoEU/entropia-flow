import { applyCraftingScreenReading, craftingSelection, initialCraftingSession, recordCraftingGroups, summarizeCraftingClicks, updateCraftingSession } from './craftingSession'

describe('crafting session', () => {
    it('classifies loot without the product as near success and updates when the product arrives', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const selection = { blueprint: 'A', product: 'Product', cost: 1 }
        const group = { id: '1', items: [{ name: 'Residue' }] }
        // ============================================================================
        // ACT
        // ============================================================================
        const near = recordCraftingGroups([], [group], selection)
        const success = recordCraftingGroups(near, [{ ...group, items: [...group.items, { name: 'Product' }] }], selection)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(near[0].outcome).toBe('near')
        expect(success[0].outcome).toBe('success')
        expect(recordCraftingGroups([], [group], null)[0].outcome).toBe('unknown')
    })
    it('retains both click costs and each loot item markup as it arrives', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const selection = { blueprint: 'A', product: 'Product', cost: 1, costTT: 1, costMarkup: 1.5 }
        const first = recordCraftingGroups([], [{ id: '1', total: 1, items: [{ name: 'Product', value: 1, quantity: 1 }] }], selection, { Product: { markup: { value: 150, unit: '%' } } })
        // ============================================================================
        // ACT
        // ============================================================================
        const next = recordCraftingGroups(first, [{ id: '1', total: 3, items: [{ name: 'Product', value: 1, quantity: 1 }, { name: 'Oil', value: 2, quantity: 2 }] }], { ...selection, costTT: 9, costMarkup: 10 }, { Product: { markup: { value: 900, unit: '%' } }, Oil: { markup: { value: 200, unit: '%' } } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(next[0]).toMatchObject({ costTT: 1, costMarkup: 1.5, loot: 3, lootMarkupParts: [1.5, 4] })
    })
    it('applies screen outcomes only when the complete numbered results match the loot groups', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const selection = { blueprint: 'A', product: 'Product', cost: 0.1 }
        const clicks = recordCraftingGroups([], [{ id: '10', total: 0.07, items: [{ name: 'Product' }] }, { id: '20', total: 0.03, items: [] }], selection)
        const state = { ...initialCraftingSession(), selected: 'A', clicks }
        // ============================================================================
        // ACT
        // ============================================================================
        const partial = applyCraftingScreenReading(state, { blueprint: 'A', results: [{ number: 2, outcome: 'near success', value: 0.03 }] })
        const complete = applyCraftingScreenReading(partial, { blueprint: 'A', results: [{ number: 1, outcome: 'success', value: 0.07 }] })
        const mismatch = applyCraftingScreenReading(state, { blueprint: 'A', results: [{ number: 1, outcome: 'success', value: 0.09 }, { number: 2, outcome: 'failed', value: 0.03 }] })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(partial.clicks[1].outcome).toBe('unknown')
        expect(complete.clicks.map(click => click.outcome)).toEqual(['success', 'near'])
        expect(mismatch.clicks[1].outcome).toBe('unknown')
        expect(summarizeCraftingClicks(complete.clicks)).toMatchObject({ success: 1, near: 1, failed: 0, successPercent: 50 })
    })
    it('records independent first and consecutive failures and deduplicates repeated readings', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = { ...initialCraftingSession(), selected: 'A' }
        const reading = { blueprint: 'A', results: [{ number: 1, outcome: 'failed', value: 0 }, { number: 2, outcome: 'failed', value: 0 }] }
        // ============================================================================
        // ACT
        // ============================================================================
        const first = applyCraftingScreenReading(state, reading)
        const repeated = applyCraftingScreenReading(first, reading)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.clicks.map(click => click.screenNumber)).toEqual([1, 2])
        expect(applyCraftingScreenReading({ ...state, screenBlueprint: 'A', screenResults: { '2': { outcome: 'failed', value: 0 } } }, { blueprint: 'A', results: [] }).clicks).toHaveLength(1)
        expect(first.clicks.every(click => click.outcome === 'failed' && click.loot === 0)).toBe(true)
        expect(repeated.clicks).toEqual(first.clicks)
    })
    it('records a screen-only failure after a uniquely matched run and deduplicates scans', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const selection = { blueprint: 'A', product: 'Product', cost: 1, costTT: 1, costMarkup: 1 }
        const clicks = recordCraftingGroups([], [{ id: '100', total: 1.4248, items: [{ name: 'Product' }] }, { id: '200', total: 1.0839, items: [{ name: 'Residue' }] }, { id: '300', total: 1.2041, items: [{ name: 'Product' }] }, { id: '400', total: 1.4103, items: [{ name: 'Product' }] }], selection)
        const state = { ...initialCraftingSession(), selected: 'A', clicks }
        const reading = { blueprint: 'A', results: [{ number: 12, outcome: 'success', value: 1.42 }, { number: 13, outcome: 'near success', value: 1.08 }, { number: 14, outcome: 'success', value: 1.20 }, { number: 15, outcome: 'success', value: 1.41 }, { number: 16, outcome: 'failed', value: 0 }] }
        // ============================================================================
        // ACT
        // ============================================================================
        const first = applyCraftingScreenReading(state, reading)
        const repeated = applyCraftingScreenReading(first, reading)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.clicks.map(click => click.outcome)).toEqual(['success', 'near', 'success', 'success', 'failed'])
        expect(first.clicks[4]).toMatchObject({ loot: 0, cost: null, costTT: null, costMarkup: null, screenNumber: 16 })
        expect(repeated.clicks).toEqual(first.clicks)
    })
    it('records consecutive failures once as the screen run grows', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const selection = { blueprint: 'A', product: 'Product', cost: 1 }
        const clicks = recordCraftingGroups([], [1, 2, 3].map((value, i) => ({ id: String(i + 1), total: value, items: [{ name: 'Product' }] })), selection)
        const state = { ...initialCraftingSession(), selected: 'A', clicks }
        const results = [1, 2, 3].map((value, i) => ({ number: i + 1, outcome: 'success', value }))
        // ============================================================================
        // ACT
        // ============================================================================
        const first = applyCraftingScreenReading(state, { blueprint: 'A', results: [...results, { number: 4, outcome: 'failed', value: 0 }] })
        const second = applyCraftingScreenReading(first, { blueprint: 'A', results: [...results, { number: 4, outcome: 'failed', value: 0 }, { number: 5, outcome: 'failed', value: 0 }] })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(second.clicks.map(click => click.outcome)).toEqual(['success', 'success', 'success', 'failed', 'failed'])
        expect(second.clicks.filter(click => click.outcome === 'failed').map(click => click.screenNumber)).toEqual([4, 5])
    })
    it('records a historical failure regardless of following results', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const selection = { blueprint: 'A', product: 'Product', cost: 1 }
        const clicks = recordCraftingGroups([], [1, 2, 3, 4].map((value, i) => ({ id: String(i + 1), total: value, items: [{ name: 'Product' }] })), selection)
        const state = { ...initialCraftingSession(), selected: 'A', clicks }
        const results = [1, 2, 3].map((value, i) => ({ number: i + 10, outcome: 'success', value }))
        results.push({ number: 13, outcome: 'failed', value: 0 }, { number: 14, outcome: 'success', value: 4 })
        // ============================================================================
        // ACT
        // ============================================================================
        const matched = applyCraftingScreenReading(state, { blueprint: 'A', results })
        const mismatched = applyCraftingScreenReading(state, { blueprint: 'A', results: results.map(row => row.number === 14 ? { ...row, value: 5 } : row) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(matched.clicks.filter(click => click.outcome === 'failed')).toHaveLength(1)
        expect(mismatched.clicks.filter(click => click.outcome === 'failed')).toHaveLength(1)
    })
    it('records a screen-only failure without matching nearby results', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const selection = { blueprint: 'A', product: 'Product', cost: 1 }
        const clicks = recordCraftingGroups([], [{ id: '1', total: 1, items: [{ name: 'Product' }] }, { id: '2', total: 2, items: [{ name: 'Product' }] }, { id: '3', total: 3, items: [{ name: 'Product' }] }], selection)
        const state = { ...initialCraftingSession(), selected: 'A', clicks }
        const reading = { blueprint: 'A', results: [{ number: 12, outcome: 'success', value: 1 }, { number: 13, outcome: 'success', value: 2 }, { number: 14, outcome: 'success', value: 4 }, { number: 15, outcome: 'failed', value: 0 }] }
        // ============================================================================
        // ACT
        // ============================================================================
        const mismatch = applyCraftingScreenReading(state, reading)
        const otherBlueprint = applyCraftingScreenReading(state, { ...reading, blueprint: 'B', results: reading.results.map(row => row.number === 14 ? { ...row, value: 3 } : row) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(mismatch.clicks[mismatch.clicks.length - 1]).toMatchObject({ screenNumber: 15, outcome: 'failed' })
        expect(otherBlueprint.clicks[otherBlueprint.clicks.length - 1]).toMatchObject({ blueprint: 'B', screenNumber: 15, outcome: 'failed' })
    })
    it('records a failure even when nearby results repeat', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const selection = { blueprint: 'A', product: 'Product', cost: 1 }
        const clicks = recordCraftingGroups([], [1, 2, 3, 4, 1, 2, 3, 4].map((value, i) => ({ id: String(i + 1), total: value, items: [{ name: 'Product' }] })), selection)
        const state = { ...initialCraftingSession(), selected: 'A', clicks }
        const results = [1, 2, 3].map((value, i) => ({ number: i + 1, outcome: 'success', value }))
        results.push({ number: 4, outcome: 'failed', value: 0 }, { number: 5, outcome: 'success', value: 4 })
        // ============================================================================
        // ACT
        // ============================================================================
        const next = applyCraftingScreenReading(state, { blueprint: 'A', results })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(next.clicks.filter(click => click.outcome === 'failed')).toHaveLength(1)
    })
    it('resolves the effective recipe and optional material markup', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = { blueprints: { Widget: { user: { materials: [{ name: 'Ore', quantity: '2' }] }, web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', value: 0.1 }] } } } } } } }
        const metadata = { Ore: { markup: { value: 150, unit: '%' } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const tt = craftingSelection('Widget', source, metadata, false)
        const markup = craftingSelection('Widget', source, metadata, true)
        const partial = craftingSelection('Widget', source, { Ore: { user: { type: 'Metal' }, web: { item: { data: { value: { value: 0.3 } } } } } }, false)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(tt).toEqual({ blueprint: 'Widget', product: 'Widget', cost: 0.2 })
        expect(markup?.cost).toBeCloseTo(0.3)
        expect(partial?.cost).toBeCloseTo(0.6)
        expect(craftingSelection('Unknown', source, metadata, false)?.cost).toBeNull()
    })
    it('includes limited blueprint wear in recorded TT and markup click costs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const blueprint = 'Widget Blueprint (L)'
        const source = { blueprints: { [blueprint]: { user: { materials: [{ name: 'Ore', quantity: '2' }] }, web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', value: 0.1 }] } } } } } } }
        const metadata = { [blueprint]: { markup: { value: 150, unit: '%' } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const tt = craftingSelection(blueprint, source, metadata, false)
        const mu = craftingSelection(blueprint, source, metadata, true)
        const plus = craftingSelection(blueprint, source, { [blueprint]: { markup: { value: 0.02, unit: '+' } } }, true)
        const perThousand = craftingSelection(blueprint, source, { [blueprint]: { markup: { value: 30, unit: '/k' } } }, true)
        const invalid = craftingSelection(blueprint, source, { [blueprint]: { markup: { value: -1, unit: '%' } } }, true)
        const clicks = recordCraftingGroups([], [{ id: '1', total: 0.3, items: [] }], { ...tt!, costTT: tt!.cost, costMarkup: mu!.cost }, metadata)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(tt?.cost).toBeCloseTo(0.21)
        expect(mu?.cost).toBeCloseTo(0.215)
        expect(plus?.cost).toBeCloseTo(0.23)
        expect(perThousand?.cost).toBeCloseTo(0.23)
        expect(invalid?.cost).toBeNull()
        expect(clicks[0]).toMatchObject({ limitedWearIncluded: true, costTT: tt?.cost, costMarkup: mu?.cost })
    })
    it('retains the original cost and deduplicates groups', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = recordCraftingGroups([], [{ id: '1', items: [{ name: 'Widget' }] }], { blueprint: 'Widget Blueprint', product: 'Widget', cost: 0.2 })
        // ============================================================================
        // ACT
        // ============================================================================
        const clicks = recordCraftingGroups(first, [{ id: '1', items: [] }, { id: '2', items: [] }], { blueprint: 'Other Blueprint', product: 'Other', cost: 0.4 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(clicks).toEqual([{ id: '1', blueprint: 'Widget Blueprint', product: 'Widget', loot: null, cost: 0.2, outcome: 'success' }, { id: '2', blueprint: 'Other Blueprint', product: 'Other', loot: null, cost: 0.4, outcome: 'unknown' }])
        expect(summarizeCraftingClicks(clicks)).toMatchObject({ clicks: 2, success: 1, unknown: 1, successPercent: 50 })
        expect(summarizeCraftingClicks(clicks).cost).toBeCloseTo(0.6)
    })
    it('recognizes a product added to a recorded group after selection changes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = recordCraftingGroups([], [{ id: '1', items: [] }], { blueprint: 'Widget Blueprint', product: 'Widget', cost: 0.2 })
        // ============================================================================
        // ACT
        // ============================================================================
        const clicks = recordCraftingGroups(previous, [{ id: '1', items: [{ name: 'Widget' }] }], { blueprint: 'Other Blueprint', product: 'Other', cost: 0.4 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(clicks).toEqual([{ id: '1', blueprint: 'Widget Blueprint', product: 'Widget', loot: null, cost: 0.2, outcome: 'success' }])
    })
    it('excludes groups from before the tracking boundary', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = initialCraftingSession(100)
        const groups = [{ time: 100, items: [] }, { time: 101, items: [] }]
        // ============================================================================
        // ACT
        // ============================================================================
        const next = updateCraftingSession(state, groups, null)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(next.clicks).toHaveLength(1)
        expect(next.clicks[0].id).toBe('101')
    })
    it('leaves unknown costs and outcomes unavailable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const groups = [{ id: '1', items: [] }]
        // ============================================================================
        // ACT
        // ============================================================================
        const summary = summarizeCraftingClicks(recordCraftingGroups([], groups, null))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(summary).toMatchObject({ clicks: 1, cost: null, successPercent: null, unknown: 1 })
    })
})
