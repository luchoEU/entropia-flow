import { readFileSync } from 'fs'
import { join } from 'path'
import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import huntingLayout from '../view/application/helpers/layout/hunt.entropiaflow.layout.json'

describe('hunting history aggregation', () => {
    it('matches the original calculation across history and timestamp boundaries', () => {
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
        for (const comparison of comparisons) expect(comparison.updated).toEqual(comparison.old)
    })
})
