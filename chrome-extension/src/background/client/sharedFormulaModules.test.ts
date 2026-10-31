import { evaluateSharedModules, evaluateSharedModulesAsync } from './sharedFormulaModules'
import { SharedFormulaModule } from '../../stream/data'
import { initialSharedModules } from '../../stream/defaultFormulaModules'
import { getDifference } from '../../view/application/helpers/diff'
import { executeFormulaJavaScript } from './formulaJavaScript'

describe('shared formula modules', () => {
    it('avoids loading unused stream values while preserving dynamic global access', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const readHistory = jest.fn(() => [{ name: 'Ore' }])
        const context = { input: 4, get inventoryHistory() { return readHistory() } }
        // ============================================================================
        // ACT
        // ============================================================================
        const direct = executeFormulaJavaScript('var result = input + 1;', context)
        const readsAfterDirect = readHistory.mock.calls.length
        const dynamic = executeFormulaJavaScript("var count = eval('inventory' + 'History').length;", context)
        const escaped = executeFormulaJavaScript('var count = \\u0069nventoryHistory.length;', context)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(direct).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'result', value: 5 })]))
        expect(readsAfterDirect).toBe(0)
        expect(dynamic).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'count', value: 1 })]))
        expect(escaped).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'count', value: 1 })]))
        expect(readHistory).toHaveBeenCalled()
    })
    it('yields to browser events during a long calculation and preserves its result', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [{ id: 'slow', name: 'Slow', dependencies: [],
            source: 'var total = 0; for (var i = 0; i < 20000; i++) total += i;' }]
        let eventRan = false
        setTimeout(() => { eventRan = true }, 0)
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await evaluateSharedModulesAsync(modules, {})
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(eventRan).toBe(true)
        expect(result).toEqual(evaluateSharedModules(modules, {}))
    }, 30000)

    it('reuses the default inventory result until its inputs change', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = initialSharedModules()
        const cache = new Map()
        const history = [
            { meta: { date: 1 }, itemlist: [{ id: '1', n: 'Ore', q: '1', v: '1.00', c: 'CARRIED' }] },
            { meta: { date: 2 }, itemlist: [{ id: '1', n: 'Ore', q: '2', v: '2.00', c: 'CARRIED' }] }
        ]
        const common = { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [], showMarkup: false }, inventoryMarkups: {}, clock: 1 }
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync(modules, common, cache)
        const unchanged = await evaluateSharedModulesAsync(modules, { ...common, clock: 2 }, cache)
        const changed = await evaluateSharedModulesAsync(modules, { ...common, inventorySessionBoundary: 2 }, cache)
        const excluded = await evaluateSharedModulesAsync(modules, { ...common,
            inventorySessionSettings: { ...common.inventorySessionSettings, blacklist: ['Ore'] } }, cache)
        const markedUp = await evaluateSharedModulesAsync(modules, { ...common,
            inventoryMarkups: { Ore: { value: '200', unit: '%' } } }, cache)
        const changedHistory = await evaluateSharedModulesAsync(modules, { ...common, inventoryHistory: [history[0],
            { ...history[1], itemlist: [{ ...history[1].itemlist[0], q: '3', v: '3.00' }] }] }, cache)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(unchanged.outputs.inventoryChanges).toBe(first.outputs.inventoryChanges)
        expect(changed.outputs.inventoryChanges).not.toBe(first.outputs.inventoryChanges)
        expect(changed.outputs.inventoryChanges).toMatchObject({ deltaNoMarkup: 0 })
        expect(excluded.outputs.inventoryChanges).toMatchObject({ deltaNoMarkup: 0 })
        expect(markedUp.outputs.inventoryChanges).toMatchObject({ deltaWithMarkup: 2 })
        expect(changedHistory.outputs.inventoryChanges).toMatchObject({ deltaNoMarkup: 2 })
    })

    it('keeps evaluations of the same source isolated across inputs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [{ id: 'calc', name: 'Calculation', dependencies: [],
            source: 'var total = input; for (var i = 0; i < 10000; i++) total += 1;' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const [first, second] = await Promise.all([
            evaluateSharedModulesAsync(modules, { input: 1 }),
            evaluateSharedModulesAsync(modules, { input: 5 })
        ])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.outputs.calc).toMatchObject({ total: 10001 })
        expect(second.outputs.calc).toMatchObject({ total: 10005 })
    })
    it('evaluates dependencies before dependents and isolates failures', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = (id: string, source: string, dependencies: string[] = [], enabled = true): SharedFormulaModule => ({ id, name: id, source, dependencies, enabled })
        const modules = [
            module('dependent', 'var output = { value: base.value + 1 };', ['base']),
            module('base', 'var output = { value: input };'),
            module('missing', 'var output = {};', ['absent']),
            module('disabled', 'var value = 4;', [], false),
            module('needsDisabled', 'var value = disabled.value + 1;', ['disabled']),
            module('cycleA', 'var output = {};', ['cycleB']),
            module('cycleB', 'var output = {};', ['cycleA']),
            module('broken', 'throw new Error("bad source");'),
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(modules, { input: 4 })
        const asynchronous = await evaluateSharedModulesAsync(modules, { input: 4 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.outputs.dependent).toEqual({ value: 5 })
        expect(result.errors.missing).toContain('missing module absent')
        expect(result.outputs.disabled).toEqual({ value: 4 })
        expect(result.outputs.needsDisabled).toEqual({ value: 5 })
        expect(result.errors.cycleA).toContain('Cyclic')
        expect(result.errors.cycleB).toContain('Cyclic')
        expect(result.errors.broken).toContain('bad source')
        expect(asynchronous).toEqual(result)
    })
    it('exports root variables using the same rules as layout JavaScript', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [
            { id: 'base', name: 'Base', enabled: true, dependencies: [], source: 'const value = input * 2; var rows = [{ n: value }]; function internal() { return 1; } var __private = 7;' },
            { id: 'dependent', name: 'Dependent', enabled: true, dependencies: ['base'], source: 'var result = base.value + 1;' }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(modules, { input: 3 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.base).toEqual({ value: 6, rows: [{ n: 6 }] })
        expect(result.outputs.dependent).toEqual({ result: 7 })
    })

    it('does not inject hidden helpers into shared formulas', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [{ id: 'check', name: 'Check', enabled: true, dependencies: [],
            source: 'var output = { item: typeof item, param: typeof param, inventory: typeof inventorySessionChanges, updates: typeof inventoryUpdateComparisons };' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(modules, {})
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.outputs.check).toEqual({ item: 'undefined', param: 'undefined', inventory: 'undefined', updates: 'undefined' })
    })

    it('runs the default inventory module from common stream inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history = [
            { meta: { date: 1 }, itemlist: [{ id: 'ore', n: 'Ore', q: '1', v: '1.00', c: 'CARRIED' }] },
            { meta: { date: 2 }, itemlist: [{ id: 'ore', n: 'Ore', q: '2', v: '2.00', c: 'CARRIED' }] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [], showMarkup: false }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ available: true, deltaNoMarkup: 1,
            deltaItems: [{ name: 'Ore', quantity: 1, value: 1, excluded: false }] })
        expect(result.outputs.inventoryChanges).not.toHaveProperty('output')
        expect(result.outputs.inventoryChanges).not.toHaveProperty('patterns')
        expect(result.outputs.inventoryChanges).not.toHaveProperty('__inventoryResult')
    })

    it('derives mixed auction updates, exclusions, markup, and incomplete history inside the formula', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c = 'CARRIED') => ({ id: n, n, q, v, c })
        const history = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '2.00', 'AUCTION'), item('PED Card', '1', '10.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', '15.00'), item('Loot', '1', '3.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', '14.00'), item('Loot', '1', '3.00')] }
        ]
        const input = { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [], showMarkup: true },
            inventoryMarkups: { Loot: { value: '200', unit: '%' } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), input)
        const gap = evaluateSharedModules(initialSharedModules(), { ...input, inventoryHistory: [history[0], { meta: { date: 2 } }, history[1]] })
        const excluded = evaluateSharedModules(initialSharedModules(), { ...input, inventorySessionSettings: { ...input.inventorySessionSettings, blacklist: ['Loot'] } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ available: true, incomplete: false,
            huntingDeltaNoMarkup: 2, huntingDeltaWithMarkup: 5,
            auctionChanges: [{ historyIndex: 1, pedChange: 5, items: [expect.objectContaining({ n: 'Ore' })] }] })
        expect(gap.outputs.inventoryChanges).toMatchObject({ incomplete: true, auctionChanges: [] })
        expect(excluded.outputs.inventoryChanges).toMatchObject({ huntingDeltaNoMarkup: -1, huntingDiff: [expect.objectContaining({ n: 'Loot', e: true }), expect.objectContaining({ n: 'PED Card', e: false })] })
    })

    it.each([['10.00', 0], ['8.00', -2], ['15.00', 5]])('assigns the full PED change for a sale (%s)', (newPed, expected) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c = 'CARRIED') => ({ id: n, n, q, v, c })
        const history = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '1.00', 'AUCTION'), item('PED Card', '1', '10.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', newPed)] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ auctionChanges: [{ pedChange: expected }], huntingDeltaNoMarkup: 0 })
    })

    it('uses the legacy difference for transfers and does not treat them as sales', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c: string) => ({ id: n, n, q, v, c })
        const before = { meta: { date: 1 }, itemlist: [item('Ore', '1', '1.00', 'AUCTION')] }
        const after = { meta: { date: 2 }, itemlist: [item('Ore', '1', '1.00', 'CARRIED')] }
        const expected = getDifference(after, before)!
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: [before, after], inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ auctionChanges: [], sessionDiff: expected, huntingDeltaNoMarkup: 0 })
    })

    it('compares a realistic inventory without exhausting the formula execution limit', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const items = Array.from({ length: 1000 }, (_, index) => ({ id: String(index), n: `Item ${index}`, q: '1', v: '1.00', c: 'CARRIED' }))
        const newer = [...items.map((item, index) => index === 0 ? { ...item, q: '2', v: '2.00' } : item), { id: 'new', n: 'New item', q: '1', v: '1.00', c: 'CARRIED' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: [{ meta: { date: 1 }, itemlist: items }, { meta: { date: 2 }, itemlist: newer }],
            inventorySessionBoundary: 1, inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ huntingDeltaNoMarkup: 2 })
    }, 30000)

    it('calculates a session with multiple large inventory updates', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const items = Array.from({ length: 3000 }, (_, index) => ({ id: String(index), n: `Item ${index}`, q: '1', v: '1.00', c: 'CARRIED' }))
        const history = Array.from({ length: 14 }, (_, index) => ({ meta: { date: index + 1 }, itemlist: items.map((item, itemIndex) => itemIndex === 0 ? { ...item, q: String(index + 1), v: `${index + 1}.00` } : item) }))

        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ available: true, huntingDeltaNoMarkup: 13 })
    }, 60000)

    it('matches legacy comparison for duplicate item stacks and transfers', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (id: string, n: string, q: string, v: string, c: string) => ({ id, n, q, v, c })
        const before = { meta: { date: 1 }, itemlist: [item('1', 'Ore', '10', '1.00', 'AUCTION'), item('2', 'Ore', '20', '2.00', 'STORAGE')] }
        const after = { meta: { date: 2 }, itemlist: [item('1', 'Ore', '10', '1.00', 'CARRIED'), item('2', 'Ore', '20', '2.00', 'STORAGE')] }
        const expected = getDifference(after, before)!
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: [before, after], inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ auctionChanges: [], sessionDiff: expected })
    })

    it('matches legacy item differences across changing duplicate stacks', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let seed = 12345
        const random = (max: number) => { seed = (seed * 16807) % 2147483647; return seed % max }
        const names = ['Ore', 'Oil', 'Ammo']
        const containers = ['AUCTION', 'CARRIED', 'STORAGE']
        const snapshot = (date: number) => ({ meta: { date }, itemlist: Array.from({ length: 7 }, (_, index) => {
            const quantity = random(4) + 1
            return { id: String(index), n: names[random(names.length)], q: String(quantity), v: (quantity * 0.1).toFixed(2), c: containers[random(containers.length)] }
        }) })
        const cases = Array.from({ length: 12 }, () => [snapshot(1), snapshot(2)])
        // ============================================================================
        // ACT
        // ============================================================================
        const results = cases.map(([before, after]) => ({ expected: getDifference(after, before) ?? [],
            result: evaluateSharedModules(initialSharedModules(), { inventoryHistory: [before, after], inventorySessionBoundary: 1,
                inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} }) }))
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const { expected, result } of results) {
            expect(result.errors).toEqual({})
            expect((result.outputs.inventoryChanges as any).sessionDiff.map(({ key, n, q, v, c }: any) => ({ key, n, q, v, c }))).toEqual(expected)
        }
    }, 30000)

    it('groups multiple auction sales with a single PED Card change', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c = 'CARRIED') => ({ id: n, n, q, v, c })
        const history = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '2.00', 'AUCTION'), item('Oil', '1', '1.00', 'AUCTION'), item('PED Card', '1', '10.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', '15.00'), item('Loot', '1', '3.00')] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ huntingDeltaNoMarkup: 3, auctionChanges: [{ pedChange: 5,
            items: [expect.objectContaining({ n: 'Oil' }), expect.objectContaining({ n: 'Ore' })] }] })
    })

})
