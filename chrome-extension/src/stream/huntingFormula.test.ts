import { readFileSync } from 'fs'
import { join } from 'path'
import { executeLayoutJavaScript as executeRawLayoutJavaScript } from '../background/client/formulaJavaScript'
import huntingLayout from '../view/application/helpers/layout/hunt.entropiaflow.layout.json'
import { renderHtmlTemplate } from './template'
import { bindLayoutClick } from './layoutClick'

// Existing calculation cases represent an overlay that has already observed a snapshot.
const executeLayoutJavaScript = (source: string, context: any) => executeRawLayoutJavaScript(source, { huntingSessionDPPSnapshot: 'previous', ...context })

describe('hunting history aggregation', () => {
    it('estimates costs since the last kill strictly before the snapshot', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { huntingFixedDPP: '2', currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -10, huntingDeltaWithMarkup: -10 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [], killGroups: [] }, gameLogStats: { statistics: { damageInflicted: { total: 700, history: [{ time: 11, value: 200 }, { time: 10, value: 300 }, { time: 6, value: 100 }, { time: 4, value: 100 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: empty, killsStats: { history: [{ time: 10 }, { time: 5 }] } } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.deltaNow).toBe('-13.00')
    })
    it('calculates DPP through the inventory snapshot and updates it on refresh', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 15, quantity: 15 }], killGroups: [] }, gameLogStats: { statistics: { damageInflicted: { total: 5600, history: [{ time: 20, value: 2800 }, { time: 5, value: 2800 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 20, value: 5 }, { time: 5, value: 10 }] }, killsStats: { history: [{ time: 20, value: 1 }, { time: 5, value: 1 }] } } } }
        const calculate = (input: any) => Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, input).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const before = calculate(context)
        const after = calculate({ ...context, currentInventory: { snapshotTime: 30 } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before.dpp).toBe('1.87')
        expect(before.afterDecay).toBeCloseTo(2800 / (1.87 * 100))
        expect(after.dpp).toBe('2.80')
    })
    it('calculates DPP from total damage through the last kill included in the snapshot', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [], killGroups: [] }, gameLogStats: { statistics: { damageInflicted: { total: 3000, history: [{ time: 8, value: 2000 }, { time: 4, value: 1000 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: empty, killsStats: { history: [{ time: 12, value: 1 }, { time: 5, value: 1 }] } } } }
        const calculate = (input: any) => Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, input).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const atSnapshot = calculate(context)
        const noKill = calculate({ ...context, gameLogStats: { statistics: { ...context.gameLogStats.statistics, killsStats: empty } } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(atSnapshot.snapshotDPP).toBe('2.00')
        expect(atSnapshot.dpp).toBe('2.80')
        expect(noKill.dpp).toBe('2.80')
    })
    it('saves and cancels the rendered fixed-DPP editor with its keyboard controls', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = document.createElement('div')
        root.innerHTML = renderHtmlTemplate(huntingLayout.htmlTemplate, { editingDPP: true, dppDraft: '2.5' })
        const dispatch = jest.fn()
        bindLayoutClick(root, dispatch)
        const input = root.querySelector<HTMLInputElement>('[aria-label="Fixed DPP"]')!
        // ============================================================================
        // ACT
        // ============================================================================
        input.value = '3.25'
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(dispatch).toHaveBeenCalledWith('set-state:' + JSON.stringify({ huntingFixedDPP: '3.25', huntingDPPDraft: null, huntingDPPEditing: null }))
        expect(dispatch).toHaveBeenCalledWith('set-state:' + JSON.stringify({ huntingDPPDraft: null, huntingDPPEditing: '' }))
        expect(huntingLayout.cssTemplate).toMatch(/\.dpp-input\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent/)
    })
    it('estimates MU damage cost using the observed MU-to-TT cycle ratio', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -6 }, inventorySessionSettings: { showMarkup: true }, inventorySettings: { markupSettings: { Oil: { value: 120, unit: '%' } } }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 15, quantity: 15 }], killGroups: [{ time: 20, items: [{ name: 'Oil', value: 5, quantity: 5 }] }] }, gameLogStats: { statistics: { damageInflicted: { total: 5628, history: [{ time: 5, value: 5600 }, { time: 20, value: 28 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 5, value: 10 }, { time: 20, value: 5 }] }, killsStats: { history: [{ time: 5, value: 1 }] } } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toMatchObject({ loot_: '18.00', deltaNow: '-0.09', decay_: '18.09', dpp: '3.73' })
    })
    it('keeps MU totals unavailable when their damage-cost ratio is unknown', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0 }, inventorySessionSettings: { showMarkup: true }, gameLogSummary: { lootTotals: [], killGroups: [] }, gameLogStats: { statistics: { damageInflicted: { total: 28, history: [{ time: 20, value: 28 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: empty, killsStats: empty } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.huntingAvailable).toBe(false)
        expect(result.huntingError).toContain('Refresh inventory')
        expect(result.dpp).toBe('2.80')
    })
    it('rejects malformed post-snapshot loot groups even if other groups match the log', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: true }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 5, quantity: 5 }], killGroups: [{ time: 20, items: [{ name: 'Oil', value: 5, quantity: 5 }] }, { time: 21 }] }, gameLogStats: { statistics: { damageInflicted: empty, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 20, value: 5 }] }, killsStats: empty } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, context).map(entry => [entry.name, entry.value]))
        const invalidTime = { ...context, gameLogSummary: { ...context.gameLogSummary, killGroups: [context.gameLogSummary.killGroups[0], { time: NaN, items: [] }] } }
        const invalidTimeResult = Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, invalidTime).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.huntingAvailable).toBe(false)
        expect(invalidTimeResult.huntingAvailable).toBe(false)
    })
    it('values loot and cycle consistently and calculates DPP from TT cycle in MU mode', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = {
            currentInventory: { snapshotTime: 10 },
            inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -2 },
            inventorySessionSettings: { showMarkup: true }, inventorySettings: { markupSettings: { Oil: { value: '120', unit: '%' } } },
            gameLogSummary: { lootTotals: [{ name: 'Oil', value: 15, quantity: 15 }], killGroups: [{ time: 5, items: [{ name: 'Oil', value: 10, quantity: 10 }] }, { time: 20, items: [{ name: 'Oil', value: 5, quantity: 5 }] }] },
            gameLogStats: { statistics: { damageInflicted: { history: [{ time: 5, value: 5600 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 5, value: 10 }, { time: 20, value: 5 }] }, killsStats: { history: [{ time: 5, value: 1 }] } } },
        }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.loot_).toBe('18.00')
        expect(result.deltaNow).toBe('4.00')
        expect(result.decay_).toBe('14.00')
        expect(result.return_).toBe('128.57%')
        expect(result.dpp).toBe('3.73')
    })
    it('keeps TT DPP available when markup history is incomplete and supports a fixed override', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = {
            currentInventory: { snapshotTime: 10 },
            inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 },
            inventorySessionSettings: { showMarkup: true }, inventorySettings: { markupSettings: { Oil: { value: '1', unit: '+' } } },
            gameLogSummary: { lootTotals: [{ name: 'Oil', value: 15, quantity: 15 }], killGroups: [] },
            gameLogStats: { statistics: { damageInflicted: { history: [{ time: 5, value: 5600 }, { time: 20, value: 28 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 5, value: 10 }, { time: 20, value: 5 }] }, killsStats: { history: [{ time: 5, value: 1 }] } } },
        }
        const calculate = (extra: object = {}) => Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, { ...context, ...extra }).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const calculated = calculate()
        const fixed = calculate({ huntingFixedDPP: '4', huntingDPPEditing: '1', huntingDPPDraft: '4' })
        const html = renderHtmlTemplate(huntingLayout.htmlTemplate, fixed)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calculated.huntingAvailable).toBe(false)
        expect(calculated.dpp).toBe('3.73')
        expect(fixed.dpp).toBe('4.00')
        expect(fixed.fixedDPP_).toBe(4)
        expect(html).toContain('data-enter-control="save-hunting-dpp"')
        expect(html).toContain('data-escape-control="cancel-hunting-dpp"')
    })
    it('uses full session damage rather than the bounded damage history', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 15, quantity: 15 }], killGroups: [] }, gameLogStats: { statistics: { damageInflicted: { total: 5600, history: [{ time: 5, value: 28 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 5, value: 15 }] }, killsStats: empty } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.dpp).toBe('2.80')
    })
    it('uses fixed DPP for the damage cost estimate and restores calculated DPP when empty', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 15, quantity: 15 }], killGroups: [] }, gameLogStats: { statistics: { damageInflicted: { total: 5628, history: [{ time: 5, value: 5600 }, { time: 20, value: 28 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 5, value: 10 }, { time: 20, value: 5 }] }, killsStats: { history: [{ time: 5, value: 1 }] } } } }
        const calculate = (huntingFixedDPP: string) => Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, { ...context, huntingFixedDPP }).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const fixed = calculate('4')
        const calculated = calculate('')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fixed).toMatchObject({ dpp: '4.00', deltaNow: '-0.07', decay_: '15.07', return_: '99.54%', huntingEstimated: true })
        expect(calculated).toMatchObject({ dpp: '3.73', deltaNow: '-0.08', decay_: '15.08', return_: '99.50%' })
    })
    it('does not estimate costs from a truncated post-snapshot history', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [], killGroups: [] }, gameLogStats: { statistics: { damageInflicted: { total: 1001, history: Array.from({ length: 1000 }, () => ({ time: 20, value: 1 })) }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: empty, killsStats: empty } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.huntingAvailable).toBe(false)
        expect(result.huntingError).toContain('Refresh inventory')
        expect(result.dpp).toBe('2.80')
    })
    it('values post-snapshot loot per thousand and recalculates after inventory refresh', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -2 }, inventorySessionSettings: { showMarkup: true }, inventorySettings: { markupSettings: { Oil: { value: '1200', unit: '/k' } } }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 15, quantity: 15 }], killGroups: [{ time: 20, items: [{ name: 'Oil', value: 5, quantity: 5 }] }] }, gameLogStats: { statistics: { damageInflicted: { total: 5600, history: [{ time: 5, value: 5600 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 5, value: 10 }, { time: 20, value: 5 }] }, killsStats: { history: [{ time: 5, value: 1 }] } } } }
        const calculate = (input: any) => Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, input).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const before = calculate(context)
        const after = calculate({ ...context, currentInventory: { snapshotTime: 30 }, inventoryChanges: { ...context.inventoryChanges, huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 4 } })
        const plus = calculate({ ...context, inventorySettings: { markupSettings: { Oil: { value: '1', unit: '+' } } } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toMatchObject({ loot_: '18.00', deltaNow: '4.00', decay_: '14.00', return_: '128.57%', dpp: '3.73' })
        expect(after).toMatchObject({ loot_: '18.00', deltaNow: '4.00', decay_: '14.00', return_: '128.57%', dpp: '3.73' })
        expect(plus).toMatchObject({ loot_: '30.00', deltaNow: '8.00', decay_: '22.00', return_: '136.36%', dpp: '3.73' })
    })
    it('values zero-TT loot with per-item markup and rejects a missing item history', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: true }, inventorySettings: { markupSettings: { Oil: { value: '2', unit: '+' } } }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 0, quantity: 1 }], killGroups: [{ time: 20, items: [{ name: 'Oil', value: 0, quantity: 1 }] }] }, gameLogStats: { statistics: { damageInflicted: empty, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 20, value: 0 }] }, killsStats: empty } } }
        const calculate = (input: any) => Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, input).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const complete = calculate(context)
        const missing = calculate({ ...context, gameLogSummary: { ...context.gameLogSummary, killGroups: [] } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(complete).toMatchObject({ loot_: '2.00', deltaNow: '-3.00', decay_: '5.00' })
        expect(missing.huntingAvailable).toBe(false)
    })
    it('excludes loot that the hunting inventory settings exclude', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const context = { currentInventory: { snapshotTime: 10 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: false, blacklist: ['Excluded'] }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 10, quantity: 1 }, { name: 'Excluded', value: 5, quantity: 1 }], killGroups: [{ time: 20, items: [{ name: 'Excluded', value: 5, quantity: 1 }] }] }, gameLogStats: { statistics: { damageInflicted: { total: 2800, history: [{ time: 5, value: 2800 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 5, value: 10 }, { time: 20, value: 5 }] }, killsStats: { history: [{ time: 5, value: 1 }] } } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, context).map(entry => [entry.name, entry.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toMatchObject({ loot_: '10.00', deltaNow: '-5.00', decay_: '15.00', return_: '66.67%', dpp: '1.87' })
    })
    it('preserves damage and attack aggregation across history and timestamp boundaries', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = readFileSync(join(__dirname, 'fixtures/huntingFormula.reference.txt'), 'utf8')
        const time = 1700000000000
        jest.useFakeTimers().setSystemTime(time)
        const history = (times: number[], values: number[]) => ({ history: times.map((offset, i) => ({ time: time + offset, value: values[i % values.length] })) })
        const base = {
            inventoryTime: time - 5000,
            inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: 12.34, huntingDeltaWithMarkup: 15.67 },
            inventorySessionSettings: { showMarkup: false },
            damageInflicted: history([-100, -1000, -2100, -5000, -5001, -9000, -21000], [10, 3.5, 0, 7]),
            targetDodgedAttack: history([-250, -5000, -9000], [1]),
            targetEvadedAttack: history([-1000, -5001], [1]),
            lootStats: history([-500, -5000, -6000, -19000], [0.25, 1.33]),
            killsStats: history([-9000, -19000], [1]),
            loot: [{ value: 2.5 }, { value: 1.2 }],
        }
        const empty = { history: [] }
        const cases = [
            base,
            { ...base, inventorySessionSettings: { showMarkup: true }, killsStats: empty },
            { ...base, inventoryTime: undefined },
            { ...base, inventoryTime: NaN },
            { ...base, killsStats: history([-1000], [1]), damageInflicted: history([-50, -500, -1000, -1001, -8000], [2, 3]) },
            { ...base, damageInflicted: empty, lootStats: empty, targetDodgedAttack: empty, targetEvadedAttack: empty, loot: [] },
            { ...base, inventoryChanges: { ...base.inventoryChanges, available: false } },
            { ...base, damageInflicted: history(Array.from({ length: 1000 }, (_, i) => -i * 31), [0.1, 0.2, 5]) },
        ]

        // ============================================================================
        // ACT
        // ============================================================================
        let comparisons: { old: unknown, updated: unknown }[]
        try {
            comparisons = cases.map(context => ({
                old: executeLayoutJavaScript(original, context),
                updated: executeLayoutJavaScript(huntingLayout.formulaJavaScript, {
                    inventoryChanges: context.inventoryChanges, inventorySessionSettings: context.inventorySessionSettings,
                    currentInventory: { snapshotTime: context.inventoryTime }, gameLogSummary: { lootTotals: context.loot },
                    gameLogStats: { statistics: { damageInflicted: context.damageInflicted, targetDodgedAttack: context.targetDodgedAttack, targetEvadedAttack: context.targetEvadedAttack, lootStats: context.lootStats, killsStats: context.killsStats } },
                }),
            }))
        } finally { jest.useRealTimers() }

        // ============================================================================
        // ASSERT
        // ============================================================================
        const preserved = ['hasInventoryTime', 'beforeDmg', 'beforeMiss', 'beforeAttacks', 'afterMiss', 'afterDmg', 'lastDmg', 'dps', 'lastKillTime', 'currKillMiss', 'currKillDmg', 'isKilling']
        for (const comparison of comparisons) {
            const oldValues = Object.fromEntries((comparison.old as any[]).map(entry => [entry.name, entry.value]))
            const newValues = Object.fromEntries((comparison.updated as any[]).map(entry => [entry.name, entry.value]))
            for (const key of preserved) expect(newValues[key]).toEqual(oldValues[key])
        }
    })
})

it('retains automatic DPP through an ongoing kill and updates on a later safe refresh', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const empty = { history: [] }
    const context: any = { huntingSessionAutomaticDPP: '2.71', huntingSessionDPPSnapshot: '10', currentInventory: { snapshotTime: 20 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 10, quantity: 10 }], killGroups: [] }, gameLogStats: { statistics: { damageInflicted: { total: 4100, history: [{ time: 15, value: 100 }, { time: 5, value: 4000 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 5, value: 10 }] }, killsStats: { history: [{ time: 5 }] } } } }
    const calculate = (data: any) => Object.fromEntries(executeLayoutJavaScript(huntingLayout.formulaJavaScript, data).map(entry => [entry.name, entry.value])) as any
    // ============================================================================
    // ACT
    // ============================================================================
    const ongoing = calculate(context)
    const copy = Object.fromEntries(executeLayoutJavaScript('// Editable Hunting copy\n' + huntingLayout.formulaJavaScript, context).map(entry => [entry.name, entry.value])) as any
    const missOnly = calculate({ ...context, gameLogStats: { statistics: { ...context.gameLogStats.statistics, damageInflicted: { total: 4000, history: [{ time: 5, value: 4000 }] }, targetDodgedAttack: { history: [{ time: 15, value: 1 }] } } } })
    const afterKill = calculate({ ...context, ...ongoing.__sessionStateUpdates, gameLogStats: { statistics: { ...context.gameLogStats.statistics, killsStats: { history: [{ time: 18 }, { time: 5 }] } } } })
    const refreshed = calculate({ ...context, ...ongoing.__sessionStateUpdates, currentInventory: { snapshotTime: 30 }, gameLogStats: { statistics: { ...context.gameLogStats.statistics, killsStats: { history: [{ time: 18 }, { time: 5 }] } } } })
    const reset = calculate({ ...context, ...refreshed.__sessionStateUpdates, currentInventory: { snapshotTime: 40 }, gameLogStats: { statistics: { damageInflicted: empty, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: empty, killsStats: empty } } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(ongoing.dpp).toBe('2.71')
    expect(ongoing.__sessionStateUpdates).toMatchObject({ huntingSessionDPPSnapshot: '20', huntingSessionAutomaticDPP: '2.71' })
    expect(copy.__sessionStateUpdates).toEqual(ongoing.__sessionStateUpdates)
    expect(missOnly.dpp).toBe('2.71')
    expect(afterKill.dpp).toBe('2.71')
    expect(refreshed.dpp).toBe('2.73')
    expect(reset.dpp).toBe('2.73')
})


it('starts at the default DPP despite a previously persisted automatic value', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const empty = { history: [] }
    const context: any = { huntingAutomaticDPP: '4.2', huntingDPPSnapshot: '10', currentInventory: { snapshotTime: 20 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: -5, huntingDeltaWithMarkup: -5 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [{ name: 'Oil', value: 10, quantity: 10 }], killGroups: [] }, gameLogStats: { statistics: { damageInflicted: { total: 4000, history: [{ time: 5, value: 4000 }] }, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: { history: [{ time: 5, value: 10 }] }, killsStats: { history: [{ time: 5 }] } } } }
    const calculate = (input: any) => Object.fromEntries(executeRawLayoutJavaScript(huntingLayout.formulaJavaScript, input).map(entry => [entry.name, entry.value])) as any
    // ============================================================================
    // ACT
    // ============================================================================
    const automatic = calculate(context)
    const fixed = calculate({ ...context, huntingFixedDPP: '3.50' })
    const refreshed = calculate({ ...context, ...automatic.__sessionStateUpdates, currentInventory: { snapshotTime: 30 } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(automatic.dpp).toBe('2.80')
    expect(automatic.__sessionStateUpdates).toMatchObject({ huntingSessionAutomaticDPP: '2.8', huntingSessionDPPSnapshot: '20' })
    expect(fixed.dpp).toBe('3.50')
    expect(refreshed.dpp).toBe('2.67')
})
