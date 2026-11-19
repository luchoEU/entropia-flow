import { HunterSessionReset, HuntingReturnLatch, selectInventorySessionStart } from './hunterSessionReset'

it('holds each hunting return until a kill and clears it on reset', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const latch = new HuntingReturnLatch()
    const first = { return_: '75.00%', loot_: '15.00', decay_: '20.00' }
    const changed = { return_: '90.00%', loot_: '18.00', decay_: '20.00' }
    // ============================================================================
    // ACT
    // ============================================================================
    const initial = latch.update('one', 1, 10, first)
    const refresh = latch.update('one', 1, 10, changed)
    const next = latch.update('one', 2, 20, changed)
    const reset = latch.update('one', 0, 0, first)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(initial).toEqual(first)
    expect(refresh).toEqual(first)
    expect(next).toEqual(changed)
    expect(reset).toEqual({ return_: '', loot_: '', decay_: '' })
})

it('holds calculated hunting DPP until refresh while fixed overrides take effect immediately', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const latch = new HuntingReturnLatch()
    // ============================================================================
    // ACT
    // ============================================================================
    const initial = latch.dpp('one', 10, '2.00', 0)
    const sameSnapshot = latch.dpp('one', 10, '3.00', 0)
    const fixed = latch.dpp('one', 10, '3.00', 4)
    const cleared = latch.dpp('one', 10, '3.00', 0)
    const refreshed = latch.dpp('one', 20, '3.00', 0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect([initial, sameSnapshot, fixed, cleared, refreshed]).toEqual(['2.00', '2.00', '4.00', '2.00', '3.00'])
})

it('starts automatic DPP at 2.80 and retains the last positive snapshot value', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const latch = new HuntingReturnLatch()
    // ============================================================================
    // ACT
    // ============================================================================
    const initial = latch.dpp('one', 10, '0.00', 0)
    const updated = latch.dpp('one', 20, '3.20', 0)
    const invalid = latch.dpp('one', 30, '—', 0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect([initial, updated, invalid]).toEqual(['2.80', '3.20', '3.20'])
})

it('retains automatic DPP when a hunting session resets', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const latch = new HuntingReturnLatch()
    latch.dpp('one', 10, '3.20', 0)
    latch.update('one', 1, 5, { return_: '90%', loot_: '9', decay_: '10' })
    // ============================================================================
    // ACT
    // ============================================================================
    latch.update('one', 0, 0, { return_: '', loot_: '', decay_: '' })
    const value = latch.dpp('one', 20, '—', 0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(value).toBe('3.20')
})

it('selects only a valid recorded inventory snapshot without resetting the log', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const history = async () => [{ meta: { date: 10 }, itemlist: [] }, { meta: { date: 20 }, log: {} }, { meta: { date: 30 } }]
    const setBaseline = jest.fn(async (_value: number) => {})
    const refresh = jest.fn(async () => {})

    // ============================================================================
    // ACT
    // ============================================================================
    await selectInventorySessionStart('10', history, setBaseline, refresh)
    for (const invalid of ['20', '30', '', '10x', '-1']) await expect(selectInventorySessionStart(invalid, history, setBaseline, refresh)).rejects.toThrow()

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(setBaseline).toHaveBeenCalledTimes(1)
    expect(setBaseline).toHaveBeenCalledWith(10)
    expect(refresh).toHaveBeenCalledTimes(1)
})

it('reports a failed baseline write without refreshing', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const history = async () => [{ meta: { date: 10 }, itemlist: [] }]
    const setBaseline = jest.fn(async (_value: number) => { throw new Error('Storage unavailable') })
    const refresh = jest.fn(async () => {})
    // ============================================================================
    // ACT
    // ============================================================================
    const result = selectInventorySessionStart('10', history, setBaseline, refresh)
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('Storage unavailable')
    expect(refresh).not.toHaveBeenCalled()
})

it('resets and restores the prior session during the undo window', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let now = 100, baseline = 3, log = { kills: 4 }, last: any = { blacklist: ['a'], peds: [12], notificationsDone: [1] }
    const reset = new HunterSessionReset({ latest: async () => 9, baseline: async () => baseline, setBaseline: async value => { baseline = value }, log: () => log, setLog: async value => { log = value }, clearLog: async () => { log = { kills: 0 } }, last: async () => last, setLast: async value => { last = value }, refresh: async () => {} }, () => now)
    // ============================================================================
    // ACT
    // ============================================================================
    await reset.reset()
    const changed = { baseline, log: { ...log }, last: { ...last } }
    now += 4000
    await reset.undo()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(changed.baseline).toBe(9); expect(changed.log.kills).toBe(0); expect(changed.last.peds).toEqual([])
    expect(baseline).toBe(3); expect(log.kills).toBe(4); expect(last.peds).toEqual([12])
})

it('rejects an expired undo', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let now = 0
    const reset = new HunterSessionReset({ latest: async () => 9, baseline: async () => 3, setBaseline: async () => {}, log: () => ({}), setLog: async () => {}, clearLog: async () => {}, last: async () => ({}), setLast: async () => {}, refresh: async () => {} }, () => now)
    // ============================================================================
    // ACT
    // ============================================================================
    await reset.reset(); now = 5000
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(reset.undo()).rejects.toThrow('no longer available')
})

it('does not let a different overlay undo a session', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let baseline = 3
    const reset = new HunterSessionReset({ latest: async () => 9, baseline: async () => baseline, setBaseline: async value => { baseline = value }, log: () => ({}), setLog: async () => {}, clearLog: async () => {}, last: async () => ({}), setLast: async () => {}, refresh: async () => {} }, () => 1)
    // ============================================================================
    // ACT
    // ============================================================================
    await reset.reset('first')
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(reset.undo('second')).rejects.toThrow('no longer available')
    await expect(reset.undo('first')).resolves.toBeUndefined()
})

it('rolls back a failed reset', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let baseline = 3, log = { kills: 2 }, attempts = 0
    const reset = new HunterSessionReset({ latest: async () => 9, baseline: async () => baseline, setBaseline: async value => { baseline = value }, log: () => log, setLog: async value => { log = value }, clearLog: async () => { log = { kills: 0 } }, last: async () => ({}), setLast: async () => { if (++attempts === 1) throw new Error('save failed') }, refresh: async () => {} })
    // ============================================================================
    // ACT
    // ============================================================================
    const result = reset.reset()
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('save failed'); expect(baseline).toBe(3); expect(log.kills).toBe(2)
})
