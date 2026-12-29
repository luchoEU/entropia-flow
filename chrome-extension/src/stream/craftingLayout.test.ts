import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { createInitialStreamState } from './defaultLayouts'
import { renderHtmlTemplate } from './template'

describe('Crafting layout', () => {
    it('does not guess whether a click with an invalid timestamp is in the snapshot', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget', clicks: [{ id: 'not-a-time', costTT: 1, loot: 2, outcome: 'near' }] }, currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0 } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        const malformed = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...context, craftingSession: { ...context.craftingSession, clicks: [null] } }).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.craftingValid).toBe(false)
        expect(malformed.craftingValid).toBe(false)
    })
    it('shows a screen-only failure while keeping financial totals unavailable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget', clicks: [{ id: '1', product: 'Widget', costTT: 1, loot: 1.41, outcome: 'success' }, { id: 'screen:16', screenNumber: 16, screenObservedAt: 20, product: 'Widget', costTT: null, loot: 0, outcome: 'failed' }] }, currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0 } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        const refreshed = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...context, currentInventory: { snapshotTime: 21 } }).map(entry => [entry.name, entry.value]))
        const unclassified = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...context, craftingSession: { ...context.craftingSession, clicks: [...context.craftingSession.clicks, { id: '3', outcome: 'unknown', loot: 1 }] } }).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toMatchObject({ craftingCount: 2, craftingFailedCount: 1, craftingValid: false, craftingReturnTip: 'Loot: 1.41 PED / Cycle: Unavailable' })
        expect(refreshed).toMatchObject({ craftingCount: 2, craftingFailedCount: 1, craftingValid: true })
        expect(unclassified).toMatchObject({ craftingSuccessCount: 1, craftingNearCount: 0, craftingFailedCount: 1, craftingUnclassifiedCount: 1, craftingSuccess: '—' })
    })
    it('does not calculate a success rate for an unknown outcome with a known product', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget', clicks: [{ id: '1', product: 'Widget', outcome: 'success', loot: 1 }, { id: '2', product: 'Widget', outcome: 'unknown', loot: 1 }] }, currentInventory: { snapshotTime: 3 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0 } }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values).toMatchObject({ craftingSuccess: '—', craftingSuccessCount: 1, craftingNearCount: 0, craftingUnclassifiedCount: 1 })
    })
    it('preserves total loot when a click cost or inventory data is unavailable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget', clicks: [{ id: '1', costTT: null, loot: 1.5, outcome: 'near' }, { id: '2', costTT: 1, loot: 2, outcome: 'near' }] }, currentInventory: { snapshotTime: 0 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0 } }
        const calculate = (input: any) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, input).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const missingCost = calculate(context)
        const missingInventory = calculate({ ...context, inventoryChanges: { available: false } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(missingCost.craftingReturnTip).toBe('Loot: 3.50 PED / Cycle: Unavailable')
        expect(missingInventory.craftingReturnTip).toBe('Loot: 3.50 PED / Cycle: Unavailable')
    })
    it('estimates zero residue until a refresh or recorded residue value is available', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const click = { id: '20', costTT: 1, costMarkup: 1.5, loot: 2, lootMarkupParts: [3], outcome: 'success' }
        const context = { craftingSession: { selected: 'Widget', clicks: [click] }, currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0, deltaWithMarkup: 0 } }
        const calculate = (input: any, craftingValuation = 'tt') => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...input, craftingValuation }).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const missing = calculate(context)
        const missingMarkup = calculate(context, 'markup')
        const recorded = { ...context, craftingSession: { ...context.craftingSession, clicks: [{ ...click, residueCostTT: 0.25, residueCostMarkup: 0.4 }] } }
        const tt = calculate(recorded)
        const mu = calculate(recorded, 'markup')
        const refreshed = calculate({ ...context, currentInventory: { snapshotTime: 30 }, inventoryChanges: { ...context.inventoryChanges, deltaNoMarkup: 0.75 } })
        const near = calculate({ ...context, craftingSession: { ...context.craftingSession, clicks: [{ ...click, outcome: 'near' }] } })
        const unknown = calculate({ ...context, craftingSession: { ...context.craftingSession, clicks: [{ ...click, outcome: 'unknown' }] } })
        const invalid = calculate({ ...context, craftingSession: { ...context.craftingSession, clicks: [{ ...click, residueCostTT: -1 }] } })
        const nonpositive = calculate({ ...context, inventoryChanges: { ...context.inventoryChanges, deltaNoMarkup: 2 } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(missing).toMatchObject({ craftingValid: true, craftingEstimated: true, craftingDelta: '1.00', craftingReturnTip: 'Loot: 2.00 PED / Cycle: 1.00 PED' })
        expect(missingMarkup).toMatchObject({ craftingValid: true, craftingEstimated: true, craftingDelta: '1.50', craftingReturnTip: 'Loot: 3.00 PED / Cycle: 1.50 PED' })
        expect(tt).toMatchObject({ craftingValid: true, craftingDelta: '0.75', craftingReturnTip: 'Loot: 2.00 PED / Cycle: 1.25 PED' })
        expect(mu).toMatchObject({ craftingValid: true, craftingDelta: '1.10', craftingReturnTip: 'Loot: 3.00 PED / Cycle: 1.90 PED' })
        expect(refreshed).toMatchObject({ craftingValid: true, craftingDelta: '0.75', craftingReturnTip: 'Loot: 2.00 PED / Cycle: 1.25 PED' })
        expect(refreshed.craftingEstimated).toBe(false)
        expect(near).toMatchObject({ craftingValid: true, craftingDelta: '1.00' })
        expect(near.craftingEstimated).toBe(false)
        expect(unknown).toMatchObject({ craftingValid: true, craftingEstimated: true })
        expect(invalid).toMatchObject({ craftingValid: true, craftingEstimated: true })
        const html = renderHtmlTemplate(layout.htmlTemplate!, missing)
        expect(html).toContain('1.00 PED')
        expect(html).toContain('200.00%')
        expect(html).not.toContain('≈')
        expect(html.toLowerCase()).not.toContain('estimated')
        expect(renderHtmlTemplate(layout.htmlTemplate!, nonpositive)).not.toContain('≈—')
    })
    it('requires a refresh for older limited clicks that lack recorded wear', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget Blueprint (L)', currentCostTT: 0.21, clicks: [{ id: '20', blueprint: 'Widget Blueprint (L)', costTT: 0.2, loot: 0.3, outcome: 'near' }] }, currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0 } }
        const calculate = (input: any) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, input).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const before = calculate(context)
        const recorded = calculate({ ...context, craftingSession: { ...context.craftingSession, clicks: [{ ...context.craftingSession.clicks[0], costTT: 0.21, limitedWearIncluded: true }] } })
        const refreshed = calculate({ ...context, currentInventory: { snapshotTime: 30 } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before.craftingValid).toBe(false)
        expect(before.craftingError).toContain('Refresh inventory')
        expect(recorded).toMatchObject({ craftingValid: true, craftingCost: '0.21', craftingDelta: '0.09' })
        expect(refreshed.craftingValid).toBe(true)
    })
    it('derives cycle from loot and inventory delta across a refresh', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget', clicks: [{ id: '1', costTT: 10, loot: 15, outcome: 'success' }] }, currentInventory: { snapshotTime: 2 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: -5 } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.craftingReturnTip).toBe('Loot: 15.00 PED / Cycle: 20.00 PED')
        expect(result.craftingReturn).toBe('75.00%')
    })
    it('does not calculate return when derived cycle is nonpositive', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget', clicks: [{ id: '1', costTT: 10, loot: 15, outcome: 'success' }] }, currentInventory: { snapshotTime: 2 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 16 } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.craftingReturn).toBe('—')
    })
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
        const context = { craftingSession: { selected: 'Widget Blueprint', currentCostTT: 1, currentCostMarkup: 2, clicks: [{ id: '20', costTT: 1, costMarkup: 2, loot: 1.5, lootMarkupParts: [3], residueCostTT: 0, residueCostMarkup: 0, outcome: 'success', product: 'Widget' }] }, currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0, deltaWithMarkup: 0 }, inventorySessionSettings: {}, accountStatus: {} }
        // ============================================================================
        // ACT
        // ============================================================================
        const calculate = (craftingValuation: string) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...context, craftingValuation }).map(entry => [entry.name, entry.value]))
        const tt = calculate('tt'), markup = calculate('markup')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(tt).toMatchObject({ craftingCost: '1.00', craftingDelta: '0.50', craftingReturn: '150.00%' })
        expect(markup).toMatchObject({ craftingCost: '2.00', craftingDelta: '1.00', craftingReturn: '150.00%' })
        expect(renderHtmlTemplate(layout.htmlTemplate!, { ...markup, logoUrl: 'logo-light' })).toContain('logo-light')
    })
    it('shows return loot and cycle totals for each valuation', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget Blueprint', clicks: [{ id: '20', costTT: 1, costMarkup: 2, loot: 1.5, lootMarkupParts: [3], residueCostTT: 0, residueCostMarkup: 0, outcome: 'success' }] }, currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0, deltaWithMarkup: 0 } }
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
    it('reserves space beneath valuation for the construction and action indicators', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        // ============================================================================
        // ACT
        // ============================================================================
        const css = layout.cssTemplate!
        const html = renderHtmlTemplate(layout.htmlTemplate!, {})
        const markup = renderHtmlTemplate(layout.htmlTemplate!, { craftingMarkup: true, craftingActionError: 'Action failed' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        const valuation = html.indexOf('class="valuation"')
        const status = html.indexOf('class="crafting-status-slot"')
        expect(valuation).toBeGreaterThan(-1)
        expect(status).toBeGreaterThan(valuation)
        expect(html.slice(status)).toContain('data-crafting-detection')
        expect(html.slice(status)).toContain('crafting-error-slot')
        expect(markup.indexOf('class="crafting-status-slot"')).toBeGreaterThan(markup.indexOf('class="valuation"'))
        expect(markup).toContain('title="Action failed"')
        expect(css).toMatch(/\.crafting-status-slot\s*\{[^}]*height:\s*14px/)
        expect(css).toMatch(/\.crafting-status-slot\s*\{[^}]*display:\s*flex/)
        expect(css).toMatch(/\.crafting-detection-icon\s*\{[^}]*font-size:\s*10px/)
    })
    it('recovers missing historical costs when a snapshot includes the click', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const context = { craftingSession: { selected: 'Widget', clicks: [{ id: '1', cost: 1, loot: 2 }] }, currentInventory: { snapshotTime: 1 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0 }, inventorySessionSettings: {}, accountStatus: {} }
        // ============================================================================
        // ACT
        // ============================================================================
        const calculate = (input: any) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, input).map(entry => [entry.name, entry.value]))
        const values = calculate(context)
        const pending = calculate({ ...context, currentInventory: { snapshotTime: 0 } })
        const markup = calculate({ ...context, craftingValuation: 'markup', inventoryChanges: { ...context.inventoryChanges, deltaWithMarkup: 0 } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values).toMatchObject({ craftingValid: true, craftingDelta: '0.00', craftingError: '' })
        expect(pending).toMatchObject({ craftingValid: false, craftingError: expect.stringMatching(/\S/) })
        expect(markup).toMatchObject({ craftingValid: false, craftingError: expect.stringMatching(/\S/) })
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
        const context = { craftingSession: { selected: 'Widget Blueprint', clicks: [{ id: '10', cost: 1, costTT: 1, costMarkup: 2, loot: 1.5, lootMarkupParts: [3], outcome: 'success' }, { id: '20', cost: 2, costTT: 2, costMarkup: 3, loot: 1, lootMarkupParts: [2], residueCostTT: 0, residueCostMarkup: 0, outcome: 'success' }] }, currentInventory: { snapshotTime: 15 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0.5, deltaWithMarkup: 0.5 }, inventorySessionSettings: { showMarkup: false }, accountStatus: { statusMessage: 'updates in 00:30' }, gameLogStats: {}, gameLogSummary: {} }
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
    it('always says why the delta is unavailable, in white', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const inventory = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 0, deltaWithMarkup: 0 } }
        const calculate = (clicks: unknown[], extra: object = {}, craftingValuation = 'tt') => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { craftingSession: { selected: 'Widget', clicks }, ...inventory, craftingValuation, ...extra }).map(entry => [entry.name, entry.value]))
        const click = { id: '20', costTT: 1, costMarkup: 1, loot: 2, lootMarkupParts: [2], outcome: 'near' }

        // ============================================================================
        // ACT
        // ============================================================================
        const reasons = [
            calculate([click], { currentInventory: {}, inventoryChanges: { available: false } }),
            calculate([{ ...click, costTT: null }]),
            calculate([{ ...click, loot: null }]),
            calculate([{ ...click, lootMarkupParts: undefined }], {}, 'markup'),
            calculate([{ id: 'screen:1', screenNumber: 1, screenObservedAt: 30, outcome: 'failed', loot: 0 }]),
            calculate([{ ...click, id: 'not-a-time' }])
        ].map(result => result.craftingError)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(reasons).toEqual([
            'Inventory data is unavailable. Log in and refresh inventory.',
            'Some click costs are missing. Refresh inventory.',
            'Some loot values are missing. Reset the session.',
            'Some loot markup values are missing. Switch to TT or reset the session.',
            'Refresh inventory to include the latest failed click.',
            'Some clicks could not be identified. Reset the session.'
        ])
        expect(layout.cssTemplate).toContain('.delta .blueprint-name, .unavailable .blueprint-name { color: white; }')
        expect(layout.cssTemplate).toMatch(/\.unavailable \{[^}]*[ ;]color: white;/)
    })
    it('counts a screen-only failure at the current recipe cost until a snapshot includes it', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.crafting']
        const failure = { id: 'screen:1', screenNumber: 1, screenObservedAt: 30, blueprint: 'Widget', costTT: null, costMarkup: null, outcome: 'failed', loot: 0 }
        const session = { selected: 'Widget', currentCostTT: 1.5, currentCostMarkup: 2, clicks: [failure] }
        const context = { craftingSession: session, currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, deltaNoMarkup: 5, deltaWithMarkup: 7 } }
        const calculate = (input: object, craftingValuation = 'tt') => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...context, ...input, craftingValuation }).map(entry => [entry.name, entry.value]))

        // ============================================================================
        // ACT
        // ============================================================================
        const tt = calculate({})
        const markup = calculate({}, 'markup')
        const included = calculate({ currentInventory: { snapshotTime: 40 } })
        const unknownCost = calculate({ craftingSession: { ...session, currentCostTT: null } })
        const otherBlueprint = calculate({ craftingSession: { ...session, selected: 'Other' } })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([tt.craftingDelta, markup.craftingDelta, included.craftingDelta]).toEqual(['3.50', '5.00', '5.00'])
        expect([unknownCost.craftingValid, otherBlueprint.craftingValid]).toEqual([false, false])
        expect(unknownCost.craftingError).toBe('Refresh inventory to include the latest failed click.')
    })
})
