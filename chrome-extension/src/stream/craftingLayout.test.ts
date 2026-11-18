import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { createInitialStreamState } from './defaultLayouts'
import { renderHtmlTemplate } from './template'

describe('Crafting layout', () => {
    it('places the full-width blueprint name above the reset row in both states', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']

        // ============================================================================
        // ACT
        // ============================================================================
        const states = [true, false].map(craftingValid => renderHtmlTemplate(layout.htmlTemplate!, { craftingValid, craftingHasSelection: true, craftingName: 'Blueprint', craftingDelta: '1.00', craftingError: 'Unavailable' }))

        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const html of states) {
            expect(html).toMatch(/<div class="blueprint-name">Blueprint<\/div>\s*<div class="delta-row">/)
            expect(html).toMatch(/<div class="delta-row">[\s\S]*?<button(?=[^>]*class="reset")/)
        }
        expect(layout.cssTemplate).toMatch(/\.blueprint-name\s*\{[^}]*padding:\s*0;/)
        expect(layout.cssTemplate).toMatch(/\.delta\s*\{[^}]*padding:\s*8px;/)
    })
    it('renders an accessible crafting reset icon in both layout states', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']

        // ============================================================================
        // ACT
        // ============================================================================
        const available = renderHtmlTemplate(layout.htmlTemplate!, { craftingValid: true })
        const unavailable = renderHtmlTemplate(layout.htmlTemplate!, { craftingValid: false })

        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const html of [available, unavailable]) {
            expect(html).toMatch(/<button(?=[^>]*class="reset")(?=[^>]*data-click="flowSetLast")(?=[^>]*aria-label="Reset session")[^>]*>\s*<svg(?=[^>]*class="reset-icon")/)
            expect(html).toContain('fill="currentColor"')
            expect(html).not.toContain('↻')
        }
    })
    it('switches historical costs and loot between TT and markup valuations', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget Blueprint', currentCostTT: 1, currentCostMarkup: 2, clicks: [{ id: '20', costTT: 1, costMarkup: 2, loot: 1.5, lootMarkupParts: [3], outcome: 'success', product: 'Widget' }] }, currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0, deltaWithMarkup: 0 }, inventorySessionSettings: {}, accountStatus: {} }
        // ============================================================================
        // ACT
        // ============================================================================
        const calculate = (craftingValuation: string) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...context, craftingValuation }).map(entry => [entry.name, entry.value]))
        const tt = calculate('tt'), markup = calculate('markup')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(tt).toMatchObject({ craftingCost: '1.00 PED/click', craftingDelta: '0.50', craftingReturn: '150.00%' })
        expect(markup).toMatchObject({ craftingCost: '2.00 PED/click', craftingDelta: '1.00', craftingReturn: '150.00%' })
        expect(renderHtmlTemplate(layout.htmlTemplate!, { ...markup, logoUrl: 'logo-light' })).toContain('logo-light')
    })
    it('shows return loot and cycle totals for each valuation', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget Blueprint', clicks: [{ id: '20', costTT: 1, costMarkup: 2, loot: 1.5, lootMarkupParts: [3], outcome: 'success' }] }, currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0, deltaWithMarkup: 0 } }
        const calculate = (craftingValuation: string, input: any = context) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...input, craftingValuation }).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const tt = calculate('tt'), markup = calculate('markup')
        const missing = calculate('tt', { ...context, craftingSession: { ...context.craftingSession, incomplete: true } })
        const html = renderHtmlTemplate(layout.htmlTemplate!, tt)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(tt.craftingReturnTip).toBe('Loot: 1.50 PED / Cycle: 1.00 PED')
        expect(markup.craftingReturnTip).toBe('Loot: 3.00 PED / Cycle: 2.00 PED')
        expect(missing.craftingReturnTip).toBe('Loot: Unavailable / Cycle: Unavailable')
        expect(html).toContain('title="Loot: 1.50 PED / Cycle: 1.00 PED"')
        expect(html).toContain('tabindex="0"')
        expect(html).toContain('return-hint')
        expect(layout.htmlTemplate).not.toContain('<div class="message" data-crafting-detection>')
    })
    it('keeps the construction status indicator out of the control layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        // ============================================================================
        // ACT
        // ============================================================================
        const css = layout.cssTemplate!
        const html = renderHtmlTemplate(layout.htmlTemplate!, {})
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).toMatch(/class="blueprint-control"[^>]*>[\s\S]*data-crafting-detection/)
        expect(css).toMatch(/\.blueprint-control\s*\{[^}]*position:\s*relative/)
        expect(css).toMatch(/\.blueprint-control\s*\[data-crafting-detection\]\s*\{[^}]*position:\s*absolute/)
        expect(css).toMatch(/\.crafting-detection-icon\s*\{[^}]*font-size:\s*10px/)
    })
    it('does not invent valuations for older click records', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget', clicks: [{ id: '1', cost: 1, loot: 2 }] }, currentInventory: { snapshotTime: 1 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0 }, inventorySessionSettings: {}, accountStatus: {} }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.craftingValid).toBe(false)
        expect(values.craftingError).toContain('Recorded values are unavailable')
    })
    it('shows action errors in a tooltip without displaying diagnostic locations', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { streamActionError: 'Scan failed. Diagnostic saved at /diagnostics/crafting-scan' }).map(entry => [entry.name, entry.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, { craftingScreenReading: { diagnostic: '/diagnostics/crafting-scan' }, ...values })
        const success = renderHtmlTemplate(layout.htmlTemplate!, { craftingScreenReading: { diagnostic: '/diagnostics/crafting-scan' } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).not.toContain('/diagnostics/crafting-scan')
        expect(html).toContain('title="Scan failed."')
        expect(html).toContain('aria-label="Crafting error"')
        expect(success).not.toContain('aria-label="Crafting error"')
    })
    it('shows estimated delta, return and classified successes with a Blueprint control', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget Blueprint', clicks: [{ id: '10', cost: 1, costTT: 1, costMarkup: 2, loot: 1.5, lootMarkupParts: [3], outcome: 'success' }, { id: '20', cost: 2, costTT: 2, costMarkup: 3, loot: 1, lootMarkupParts: [2], outcome: 'success' }] }, currentInventory: { snapshotTime: 15 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0.5, deltaWithMarkup: 0.5 }, inventorySessionSettings: { showMarkup: false }, accountStatus: { statusMessage: 'updates in 00:30' }, gameLogStats: {}, gameLogSummary: {} }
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
