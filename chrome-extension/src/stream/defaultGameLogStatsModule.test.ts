import { DEFAULT_GAME_LOG_STATS_MODULE } from './defaultGameLogStatsModule'
import { evaluateSharedModules, evaluateSharedModulesAsync } from '../background/client/sharedFormulaModules'
import GameLogHistory from '../background/client/gameLogHistory'
import { GameLogJournal } from '../background/client/gameLogJournal'
import { emptyGameLogData, gameLogStatsKeys } from '../background/client/gameLogData'
import { emptyTemporalValue } from '../common/state'
import type IStorageArea from '../chrome/IStorageArea'

it('replays temporal statistics across enhancer corrections and restart boundaries', async () => {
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
    try {
        await first.attachJournal(new GameLogJournal(area, () => String(++id)), emptyGameLogData())
        const line = (serial: number, time: number, data: any) => ({ serial, time, channel: '', player: '', message: '', data })
        await first.onLines([
            line(1, 1000, { loot: { name: 'Ore', quantity: 1, value: 2 }, stats: { damageInflicted: 2 } }),
            line(2, 1500, { loot: { name: 'Ore', quantity: 1, value: 1 } }),
            line(3, 1600, { enhancerBroken: { name: 'Enhancer' } }),
            line(4, 3000, { loot: { name: 'Ore', quantity: 1, value: 1 } }),
        ])
        const restarted = new GameLogHistory()
        await restarted.attachJournal(new GameLogJournal(area, () => String(++id)))
        await restarted.onLines([line(5, 3500, { loot: { name: 'Ore', quantity: 1, value: 1 } })])
        const source = restarted.getSourceSnapshot()!
        const moduleSource = JSON.parse(JSON.stringify({ checkpoint: source.checkpoint, events: source.events, resetPositions: source.resetPositions, initialClocks: source.initialClocks }))
        const expected = Object.fromEntries(gameLogStatsKeys.map(key => [key, restarted.getGameLog().stats[key] ?? emptyTemporalValue()]))
        const stages: string[] = []
        // ============================================================================
        // ACT
        // ============================================================================
        const interpreted = evaluateSharedModules([DEFAULT_GAME_LOG_STATS_MODULE], { gameLogSource: moduleSource } as any)
        const native = await evaluateSharedModulesAsync([DEFAULT_GAME_LOG_STATS_MODULE], { gameLogSource: moduleSource } as any, undefined, undefined, { timing: stage => stages.push(stage) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(source.resetPositions).toEqual([4])
        expect(interpreted.errors).toEqual({})
        expect((interpreted.outputs.gameLogStats as any).statistics).toEqual(expected)
        expect(native).toEqual(interpreted)
        expect(stages).toContain('module.game-log-stats.native')
    } finally { if (!original) delete (globalThis as any).structuredClone }
}, 30000)

it('uses the live grouping clock when an external snapshot becomes a checkpoint', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const values = new Map<string, any>()
    const area: IStorageArea = { get: async key => values.get(key), set: async (key, value) => { values.set(key, JSON.parse(JSON.stringify(value))) }, remove: async key => { values.delete(key) }, clear: async () => {} }
    let id = 0
    const history = new GameLogHistory()
    const line = (serial: number, time: number) => ({ serial, time, channel: '', player: '', message: '', data: { loot: { name: 'Ore', quantity: 1, value: 1 } } })
    await history.attachJournal(new GameLogJournal(area, () => String(++id)), emptyGameLogData())
    await history.onLines([line(1, 1000)])
    const snapshot = JSON.parse(JSON.stringify(history.getGameLog()))
    snapshot.trade = [{ serial: 9, player: 'Trader', message: 'Selling' }]
    // ============================================================================
    // ACT
    // ============================================================================
    await history.setGameLog(snapshot)
    await history.onLines([line(2, 1500)])
    const source = history.getSourceSnapshot()!
    const result = evaluateSharedModules([DEFAULT_GAME_LOG_STATS_MODULE], { gameLogSource: source } as any)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(source.initialClocks.lastLootTime).toBe(1000)
    expect((result.outputs.gameLogStats as any).statistics.killsStats).toEqual(history.getGameLog().stats.killsStats)
    expect(history.getGameLog().stats.killsStats?.count).toBe(1)
})

it('preserves vehicle-hit receipt times through journal restart and both statistics evaluators', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const values = new Map<string, any>()
    const area: IStorageArea = { get: async key => values.get(key), set: async (key, value) => { values.set(key, JSON.parse(JSON.stringify(value))) }, remove: async key => { values.delete(key) }, clear: async () => {} }
    let id = 0
    const first = new GameLogHistory()
    await first.attachJournal(new GameLogJournal(area, () => String(++id)), emptyGameLogData())
    const lines = [{ serial: 1, time: 9000, receivedAt: 9200, channel: 'System', player: '', message: '', data: { stats: { vehicleDamage: 4 } } }, { serial: 2, time: 9000, receivedAt: 9700, channel: 'System', player: '', message: '', data: { stats: { vehicleDamage: 6 } } }]
    await first.onLines(lines)
    const restarted = new GameLogHistory()
    await restarted.attachJournal(new GameLogJournal(area, () => String(++id)))
    const source = restarted.getSourceSnapshot()!
    // ============================================================================
    // ACT
    // ============================================================================
    const interpreted = evaluateSharedModules([DEFAULT_GAME_LOG_STATS_MODULE], { gameLogSource: source } as any)
    const native = await evaluateSharedModulesAsync([DEFAULT_GAME_LOG_STATS_MODULE], { gameLogSource: source } as any)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(source.events.map((line: any) => line.receivedAt)).toEqual([9200, 9700])
    expect((interpreted.outputs.gameLogStats as any).statistics.vehicleDamage.history).toEqual([{ time: 9000, receivedAt: 9700, value: 6 }, { time: 9000, receivedAt: 9200, value: 4 }])
    expect(native).toEqual(interpreted)
    expect(restarted.getGameLog().stats.vehicleDamage?.history).toEqual((native.outputs.gameLogStats as any).statistics.vehicleDamage.history)
})
