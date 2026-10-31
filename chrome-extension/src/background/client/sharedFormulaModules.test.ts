import { evaluateSharedModules } from './sharedFormulaModules'
import { SharedFormulaModule } from '../../stream/data'
import { initialSharedModules } from '../../stream/defaultFormulaModules'

describe('shared formula modules', () => {
    it('evaluates dependencies before dependents and isolates failures', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = (id: string, source: string, dependencies: string[] = [], enabled = true): SharedFormulaModule => ({ id, name: id, source, dependencies, enabled })
        const modules = [
            module('dependent', 'var output = { value: base.value + 1 };', ['base']),
            module('base', 'var output = { value: input };'),
            module('missing', 'var output = {};', ['absent']),
            module('disabled', 'var output = {};', [], false),
            module('needsDisabled', 'var output = {};', ['disabled']),
            module('cycleA', 'var output = {};', ['cycleB']),
            module('cycleB', 'var output = {};', ['cycleA']),
            module('broken', 'throw new Error("bad source");'),
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(modules, { input: 4 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.outputs.dependent).toEqual({ value: 5 })
        expect(result.errors.missing).toContain('missing module absent')
        expect(result.errors.needsDisabled).toContain('disabled module disabled')
        expect(result.errors.cycleA).toContain('Cyclic')
        expect(result.errors.cycleB).toContain('Cyclic')
        expect(result.errors.broken).toContain('bad source')
    })
    it('provides consecutive inventory comparisons to module source', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [{ id: 'changes', name: 'Changes', enabled: true, dependencies: [],
            source: 'var output = inventoryUpdateComparisons(inventoryHistory, inventorySessionBoundary);' }]
        const history = [
            { meta: { date: 1 }, itemlist: [{ id: '1', n: 'Ore', q: '1', v: '1.00', c: 'AUCTION' }] },
            { meta: { date: 2 }, itemlist: [] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(modules, { inventoryHistory: history, inventorySessionBoundary: 1 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.changes).toMatchObject({ incomplete: false, auctionChanges: [{ pedChange: 0 }] })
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
    })

})
