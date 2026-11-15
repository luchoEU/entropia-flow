import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { createInitialStreamState } from './defaultLayouts'
import { renderHtmlTemplate } from './template'

describe('Crafting layout', () => {
    it('shows the scan diagnostic location and actionable errors', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        // ============================================================================
        // ACT
        // ============================================================================
        const html = renderHtmlTemplate(layout.htmlTemplate!, { craftingScreenReading: { diagnostic: '/diagnostics/crafting-scan' }, streamActionError: 'Scan failed' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).toContain('/diagnostics/crafting-scan')
        expect(html).toContain('Scan failed')
    })
    it('shows estimated delta, return and classified successes with a Blueprint control', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget Blueprint', clicks: [{ id: '10', cost: 1, loot: 1.5, outcome: 'success' }, { id: '20', cost: 2, loot: 1, outcome: 'success' }] }, currentInventory: { snapshotTime: 15 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0.5, deltaWithMarkup: 0.5 }, inventorySessionSettings: { showMarkup: false }, accountStatus: { statusMessage: 'updates in 00:30' }, gameLogStats: {}, gameLogSummary: {} }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, { ...context, ...values })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values).toMatchObject({ craftingDelta: '-0.50', craftingReturn: '83.33%', craftingCount: 2, craftingSuccess: '100.00%', craftingName: 'Widget Blueprint' })
        expect(html).toContain('data-action-name="entropiaflow.crafter"')
        expect(html).toContain('updates in 00:30')
    })
    it('keeps Blueprint navigation available without a selected blueprint', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: '', clicks: [] }, currentInventory: {}, inventoryChanges: {}, inventorySessionSettings: {}, accountStatus: {}, gameLogStats: {}, gameLogSummary: {} }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, { ...context, ...values })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.craftingError).toBe('Select a blueprint to track crafting.')
        expect(html).toContain('data-action-name="entropiaflow.crafter"')
    })
    it('requires a reset when tracking began after earlier loot groups', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget Blueprint', clicks: [], incomplete: true }, currentInventory: { snapshotTime: 1 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 4 }, inventorySessionSettings: {}, accountStatus: {} }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, values)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.craftingValid).toBe(false)
        expect(values.craftingError).toContain('Reset the session')
        expect(html).toContain('data-click="flowSetLast"')
    })
})
