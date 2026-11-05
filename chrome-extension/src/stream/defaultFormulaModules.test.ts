import { initialSharedModules, initializeTraderModule } from './defaultFormulaModules'
import { LEGACY_INVENTORY_FORMULA } from './defaultInventoryFormula'
import { LEGACY_TRADER_FORMULA_SOURCE } from './defaultTraderInventoryModule'

describe('default shared modules', () => {
    it('installs Trader once without replacing custom modules or restoring deleted modules', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [initialSharedModules()[0]] }
        const empty: any = { modules: [] }
        const custom: any = { modules: [{ id: 'traderInventory', source: 'custom' }] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeTraderModule(existing)
        const installed = existing.modules.some((module: any) => module.id === 'traderInventory')
        existing.modules = existing.modules.filter((module: any) => module.id !== 'traderInventory')
        initializeTraderModule(existing)
        initializeTraderModule(empty)
        initializeTraderModule(custom)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().map(module => module.id)).toContain('traderInventory')
        expect(installed).toBe(true)
        expect(existing.modules.map((module: any) => module.id)).not.toContain('traderInventory')
        expect(empty.modules).toEqual([])
        expect(custom.modules).toEqual([{ id: 'traderInventory', source: 'custom' }])
        expect(existing.traderModuleInitialized).toBe(true)
    })
    it('upgrades only an unedited Trader inventory module', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = { ...initialSharedModules()[1], source: LEGACY_TRADER_FORMULA_SOURCE }
        const edited = { ...original, source: LEGACY_TRADER_FORMULA_SOURCE + '\n// user edit' }
        // ============================================================================
        // ACT
        // ============================================================================
        const [migrated, preserved] = initialSharedModules([original, edited])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated.source).toContain('row.hidden =')
        expect(preserved).toEqual(edited)
    })
    it('initializes an older installation but preserves edits and explicit deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const edited = initialSharedModules().map(module => ({ ...module, id: 'myInventory', help: 'Custom help', source: 'var output = {custom: true};', enabled: false }))
        // ============================================================================
        // ACT
        // ============================================================================
        const firstRun = initialSharedModules(undefined)
        const upgraded = initialSharedModules(edited)
        const deleted = initialSharedModules([])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(firstRun[0].id).toBe('inventoryChanges')
        expect(upgraded).toEqual(edited)
        expect(deleted).toEqual([])
    })
    it('migrates only the untouched helper-based default source', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const oldSource = `// Edit this module to change the shared inventory results.\n// The helper follows the History page's inventory comparison rules.\nvar output = inventorySessionChanges(inventoryHistory, inventorySessionBoundary, inventorySessionSettings, inventoryMarkups);`
        const original = { ...initialSharedModules()[0], source: oldSource, help: 'My help' }
        const edited = { ...original, id: 'custom', source: oldSource + '\n// My edit' }
        const oldHelp = initialSharedModules()[0].help!.replace(
            'Declare variables at the top level. Layouts and dependent modules can access them through this module ID.',
            'Set `output` to an object. Layouts and dependent modules can access its properties through this module ID.'
        ).replace(
            'The JavaScript source defines all inventory comparison logic and uses the common stream variables.',
            'The `inventoryUpdateComparisons(inventoryHistory, inventorySessionBoundary)` helper returns per-update hunting rows, auction entries, and an incomplete-history flag.'
        )
        const untouched = { ...original, id: 'untouched', help: oldHelp }
        // ============================================================================
        // ACT
        // ============================================================================
        const migrated = initialSharedModules([original, edited, untouched])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated[0].source).not.toContain('inventorySessionChanges(')
        expect(migrated[0].source).toContain('function sessionChanges(')
        expect(migrated[0].help).toBe('My help')
        expect(migrated[1]).toEqual(edited)
        expect(migrated[2].help).not.toContain('inventoryUpdateComparisons')
    })

    it('migrates the unchanged output-object default and preserves edited source', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = { ...initialSharedModules()[0], source: LEGACY_INVENTORY_FORMULA }
        const edited = { ...original, id: 'edited', source: LEGACY_INVENTORY_FORMULA + '\n// custom edit' }
        // ============================================================================
        // ACT
        // ============================================================================
        const migrated = initialSharedModules([original, edited])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated[0].source).toContain('var huntingDiff = __inventoryResult.huntingDiff;')
        expect(migrated[0].source).not.toContain('var output = sessionChanges(')
        expect(migrated[1]).toEqual(edited)
    })

})
