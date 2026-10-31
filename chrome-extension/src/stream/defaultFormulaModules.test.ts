import { initialSharedModules } from './defaultFormulaModules'

describe('default shared modules', () => {
    it('initializes an older installation but preserves edits and explicit deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const edited = initialSharedModules().map(module => ({ ...module, source: 'var output = {custom: true};', enabled: false }))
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
})
