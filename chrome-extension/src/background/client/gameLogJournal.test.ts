import { GameLogJournal, PAGE_SIZE } from './gameLogJournal'
import { emptyGameLogData } from './gameLogData'
import type IStorageArea from '../../chrome/IStorageArea'

function memoryArea() {
    const values = new Map<string, any>()
    const area: IStorageArea = {
        get: async key => values.get(key), set: async (key, value) => { values.set(key, JSON.parse(JSON.stringify(value))) },
        remove: async key => { values.delete(key) }, clear: async () => { values.clear() },
    }
    return { area, values }
}
const event = (serial: number) => ({ serial, time: serial, channel: 'System', player: '', message: 'event', data: {} })

it('preserves undefined and unusual numeric values through JSON storage', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area } = memoryArea()
    const journal = new GameLogJournal(area, () => 'page')
    const checkpoint: any = emptyGameLogData()
    checkpoint.custom = { missing: undefined, __entropia_journal_value__: 'user data' }
    const item: any = { ...event(1), extra: { missing: undefined, nan: NaN, negativeZero: -0, infinity: Infinity } }
    // ============================================================================
    // ACT
    // ============================================================================
    await journal.start(checkpoint)
    await journal.append([item], checkpoint)
    const restored = await new GameLogJournal(area).load()
    const extra: any = (restored!.events[0] as any).extra
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(Object.prototype.hasOwnProperty.call((restored!.checkpoint as any).custom, 'missing')).toBe(true)
    expect((restored!.checkpoint as any).custom.__entropia_journal_value__).toBe('user data')
    expect(Object.prototype.hasOwnProperty.call(extra, 'missing')).toBe(true)
    expect(Number.isNaN(extra.nan)).toBe(true)
    expect(Object.is(extra.negativeZero, -0)).toBe(true)
    expect(extra.infinity).toBe(Infinity)
})

it('reads legacy pages and upgrades the head without losing earlier events', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area, values } = memoryArea()
    const checkpoint = emptyGameLogData()
    await area.set('game-log-source-page-old', [event(1)])
    await area.set('game-log-source-head-v1', { version: 1, checkpoint, current: checkpoint, pages: ['game-log-source-page-old'] })
    const journal = new GameLogJournal(area, () => 'new')
    // ============================================================================
    // ACT
    // ============================================================================
    const before = await journal.load()
    await journal.append([event(2)], checkpoint)
    const after = await new GameLogJournal(area).load()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(before!.events).toEqual([event(1)])
    expect(after!.events).toEqual([event(1), event(2)])
    expect(values.get('game-log-source-head-v1').version).toBe(2)
})

it('leaves the committed journal unchanged when a record cannot be encoded', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area } = memoryArea()
    let id = 0
    const journal = new GameLogJournal(area, () => String(++id))
    await journal.start(emptyGameLogData())
    await journal.append([event(1)], emptyGameLogData())
    const cyclic: any = { ...event(2) }
    cyclic.extra = cyclic
    // ============================================================================
    // ACT
    // ============================================================================
    const append = journal.append([cyclic], emptyGameLogData())
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(append).rejects.toThrow()
    expect((await new GameLogJournal(area).load())!.events).toEqual([event(1)])
})

it('retains checkpoint and immutable event pages across restarts and new sessions', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area } = memoryArea()
    let id = 0
    const journal = new GameLogJournal(area, () => String(++id))
    const checkpoint = emptyGameLogData()
    const events = Array.from({ length: PAGE_SIZE + 1 }, (_, index) => event(index))
    // ============================================================================
    // ACT
    // ============================================================================
    await journal.start(checkpoint)
    await journal.append(events, checkpoint)
    events[0].message = 'changed after append'
    const reopened = new GameLogJournal(area, () => String(++id))
    const saved = await reopened.load()
    await reopened.start(emptyGameLogData())
    const reset = await new GameLogJournal(area).load()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved?.events).toHaveLength(PAGE_SIZE + 1)
    expect(saved?.events[0].message).toBe('event')
    expect(saved?.checkpoint).toEqual(checkpoint)
    expect(reset?.events).toEqual([])
})

it('does not publish a partial batch when the head write fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area, values } = memoryArea()
    let id = 0
    const journal = new GameLogJournal(area, () => String(++id))
    await journal.start(emptyGameLogData())
    await journal.append([event(1)], emptyGameLogData())
    const originalSet = area.set
    area.set = async (key, value) => { if (key === 'game-log-source-head-v1') throw new Error('write failed'); await originalSet(key, value) }
    // ============================================================================
    // ACT
    // ============================================================================
    await expect(journal.append(Array.from({ length: PAGE_SIZE + 1 }, (_, index) => event(index + 2)), emptyGameLogData())).rejects.toThrow('write failed')
    area.set = originalSet
    const saved = await new GameLogJournal(area).load()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved?.events).toEqual([event(1)])
    expect([...values.keys()].filter(key => key.startsWith('game-log-source-page-'))).toHaveLength(1)
})

it('commits the source events and matching aggregate together and restores a prior session', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area } = memoryArea()
    let id = 0
    const journal = new GameLogJournal(area, () => String(++id))
    const checkpoint = emptyGameLogData()
    const current = { ...emptyGameLogData(), loot: [{ name: 'Ore', quantity: 3, value: 4 }] }
    await journal.start(checkpoint)
    // ============================================================================
    // ACT
    // ============================================================================
    await journal.append([event(1)], current)
    const prior = await journal.load()
    await journal.start(emptyGameLogData())
    await journal.append([event(2)], emptyGameLogData())
    await journal.restore(prior!.checkpoint, prior!.events, prior!.current)
    const restored = await new GameLogJournal(area).load()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(restored?.events).toEqual([event(1)])
    expect(restored?.current).toEqual(current)
    expect(restored?.checkpoint).toEqual(checkpoint)
})

it('keeps the previous session when restoring a snapshot fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area } = memoryArea()
    let id = 0
    const journal = new GameLogJournal(area, () => String(++id))
    await journal.start(emptyGameLogData())
    await journal.append([event(1)], emptyGameLogData())
    const originalSet = area.set
    area.set = async (key, value) => { if (key === 'game-log-source-head-v1') throw new Error('write failed'); await originalSet(key, value) }
    // ============================================================================
    // ACT
    // ============================================================================
    await expect(journal.restore(emptyGameLogData(), [event(2)], emptyGameLogData())).rejects.toThrow('write failed')
    area.set = originalSet
    const restored = await new GameLogJournal(area).load()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(restored?.events).toEqual([event(1)])
})

it('replaces a persisted journal without requiring a prior load', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area, values } = memoryArea()
    const first = new GameLogJournal(area, () => 'old')
    await first.start(emptyGameLogData())
    await first.append([event(1)], emptyGameLogData())
    const fresh = new GameLogJournal(area, () => 'new')
    // ============================================================================
    // ACT
    // ============================================================================
    await fresh.start(emptyGameLogData())
    await fresh.append([event(2)], emptyGameLogData())
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect((await new GameLogJournal(area).load())?.events).toEqual([event(2)])
    expect(values.has('game-log-source-page-old')).toBe(false)
})

it('reports a missing committed source page without replacing the journal', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area, values } = memoryArea()
    const journal = new GameLogJournal(area, () => 'missing')
    await journal.start(emptyGameLogData())
    await journal.append([event(1)], emptyGameLogData())
    values.delete('game-log-source-page-missing')
    // ============================================================================
    // ACT / ASSERT
    // ============================================================================
    await expect(new GameLogJournal(area).load()).rejects.toThrow('missing or invalid')
    expect(values.has('game-log-source-head-v1')).toBe(true)
})

it('recognizes a committed head even when its write reports an error', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area } = memoryArea()
    const journal = new GameLogJournal(area, () => 'committed')
    await journal.start(emptyGameLogData())
    const set = area.set
    area.set = async (key, value) => { await set(key, value); if (key === 'game-log-source-head-v1') throw new Error('late failure') }
    const item = { ...event(1), optional: undefined }
    // ============================================================================
    // ACT
    // ============================================================================
    await journal.append([item], emptyGameLogData())
    area.set = set
    const saved = await new GameLogJournal(area).load()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved?.events).toEqual([item])
    expect(Object.prototype.hasOwnProperty.call(saved!.events[0], 'optional')).toBe(true)
})

it('retains pages when a head write outcome cannot be read', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area, values } = memoryArea()
    const journal = new GameLogJournal(area, () => 'uncertain')
    await journal.start(emptyGameLogData())
    const set = area.set, get = area.get
    let unreadable = false
    area.set = async (key, value) => { await set(key, value); if (key === 'game-log-source-head-v1') { unreadable = true; throw new Error('late failure') } }
    area.get = async key => { if (unreadable && key === 'game-log-source-head-v1') throw new Error('read failed'); return get(key) }
    // ============================================================================
    // ACT
    // ============================================================================
    await expect(journal.append([event(1)], emptyGameLogData())).rejects.toThrow('outcome is unknown')
    area.set = set; area.get = get
    const saved = await new GameLogJournal(area).load()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(values.has('game-log-source-page-uncertain')).toBe(true)
    expect(saved?.events).toEqual([event(1)])
})

it('retains restart boundaries across append, restore and reload', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { area } = memoryArea()
    let id = 0
    const journal = new GameLogJournal(area, () => String(++id))
    await journal.start(emptyGameLogData())
    await journal.append([event(1)], emptyGameLogData())
    // ============================================================================
    // ACT
    // ============================================================================
    await journal.markRestart()
    await journal.markRestart()
    await journal.append([event(2)], emptyGameLogData())
    const saved = await journal.load()
    await journal.restore(saved!.checkpoint, saved!.events, saved!.current, saved!.resetPositions)
    const restored = await new GameLogJournal(area).load()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(restored?.resetPositions).toEqual([1])
    expect(restored?.events).toEqual([event(1), event(2)])
})
