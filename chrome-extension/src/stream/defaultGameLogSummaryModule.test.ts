import { DEFAULT_GAME_LOG_SUMMARY_MODULE } from './defaultGameLogSummaryModule'
import { evaluateSharedModules, evaluateSharedModulesAsync } from '../background/client/sharedFormulaModules'
import GameLogHistory from '../background/client/gameLogHistory'
import { GameLogJournal } from '../background/client/gameLogJournal'
import { emptyGameLogData } from '../background/client/gameLogData'
import type IStorageArea from '../chrome/IStorageArea'

it('replays loot, kill, team, tier and skill summaries across a restart', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { serialize, deserialize } = require('v8')
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const values = new Map<string, any>()
    const area: IStorageArea = { get: async key => values.get(key), set: async (key, value) => { values.set(key, JSON.parse(JSON.stringify(value))) }, remove: async key => { values.delete(key) }, clear: async () => {} }
    let id = 0
    const first = new GameLogHistory()
    const line = (serial: number, time: number, data: any) => ({ serial, time, channel: '', player: '', message: '', data })
    try {
        await first.attachJournal(new GameLogJournal(area, () => String(++id)), emptyGameLogData())
        await first.onLines([
            line(1, 1000, { loot: { name: 'Ore', quantity: 1, value: 2 }, team: { player: 'Zoe', name: 'Ore', quantity: 1 }, tier: { name: 'Tool', tier: 1 }, skill: { name: 'Aim', value: 2 } }),
            line(2, 1500, { loot: { name: 'Ore', quantity: 2, value: 3 }, team: { player: 'Amy', name: 'Ore', quantity: 2 }, tier: { name: 'Tool', tier: 2 }, skill: { name: 'Aim', value: 3 } }),
            line(3, 1600, { enhancerBroken: { name: 'Enhancer' } }),
            line(4, 3000, { loot: { name: 'Common Dung', quantity: 1, value: 1 } }),
        ])
        const history = new GameLogHistory()
        await history.attachJournal(new GameLogJournal(area, () => String(++id)))
        await history.onLines([line(5, 3500, { loot: { name: 'Ore', quantity: 1, value: 1 } })])
        const source = JSON.parse(JSON.stringify(history.getSourceSnapshot()))
        const stages: string[] = []
        // ============================================================================
        // ACT
        // ============================================================================
        const interpreted = evaluateSharedModules([DEFAULT_GAME_LOG_SUMMARY_MODULE], { gameLogSource: source } as any)
        const native = await evaluateSharedModulesAsync([DEFAULT_GAME_LOG_SUMMARY_MODULE], { gameLogSource: source } as any, undefined, undefined, { timing: stage => stages.push(stage) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        const actual: any = interpreted.outputs.gameLogSummary
        expect(interpreted.errors).toEqual({})
        expect(actual.lootTotals).toEqual(history.getGameLog().loot)
        expect(actual.killGroups).toEqual(history.getGameLog().kills)
        expect(actual.tierLevels).toEqual(history.getGameLog().tier)
        expect(actual.skillGains).toEqual(history.getGameLog().skill)
        expect(actual.teamSummary).toEqual({ players: ['Amy', 'Zoe'], loot: [{ name: 'Ore', quantity: [2, 1] }] })
        expect(native).toEqual(interpreted)
        expect(stages).toContain('module.game-log-summary.native')
    } finally { if (!original) delete (globalThis as any).structuredClone }
}, 30000)

it('matches the accumulator through a long session with mixed events and capped kill groups', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { calculateBundledGameLogSummary } = require('./defaultGameLogSummaryModule')
    const history = new GameLogHistory()
    const events = Array.from({ length: 1300 }, (_, i) => ({
        serial: i + 1, time: (i + 1) * 2000, channel: '', player: '', message: '',
        data: {
            loot: { name: i % 5 ? 'Ore' : 'Common Dung', quantity: 1, value: 1 },
            ...(i % 9 === 0 ? { team: { player: i % 2 ? 'Zoe' : 'Amy', name: 'Ore', quantity: 1 } } : {}),
            ...(i % 13 === 0 ? { tier: { name: 'Tool', tier: i } } : {}),
            ...(i % 7 === 0 ? { skill: { name: 'Aim', value: 1, count: 1 } } : {}),
            ...(i % 17 === 0 ? { enhancerBroken: { name: 'Enhancer' } } : {}),
        },
    }))
    const original = JSON.parse(JSON.stringify(events))
    jest.useFakeTimers()
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await history.onLines(events as any)
        const result = calculateBundledGameLogSummary({ checkpoint: emptyGameLogData(), events: original, resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.lootTotals).toEqual(history.getGameLog().loot)
        expect(result.killGroups).toEqual(history.getGameLog().kills)
        expect(result.killGroups).toHaveLength(1000)
        expect(result.tierLevels).toEqual(history.getGameLog().tier)
        expect(result.skillGains).toEqual(history.getGameLog().skill)
        const team = history.getGameLog().team
        const players = [...new Set(team.map(row => row.player))].sort()
        expect(result.teamSummary).toEqual({ players, loot: [{ name: 'Ore', quantity: players.map(player => team.filter(row => row.player === player).reduce((total, row) => total + row.quantity, 0)) }] })
    } finally { jest.useRealTimers() }
})
