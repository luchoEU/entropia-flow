import { InventoryVariablesBuilder } from './inventoryVariablesBuilder'
import InventoryManager from './inventory'
import InventoryStorage from './inventoryStorage'
import ViewSettings from '../settings/viewSettings'

it('exposes recorded inventory history and the selected session boundary', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const list = [
        { meta: { date: 100 }, tag: 'baseline', waitSeconds: 30, itemlist: [{ id: '1', n: 'Ore', q: '1', v: '0.10', c: 'AUCTION' }] },
        { meta: { date: 100 }, log: { class: 'info', message: 'update' } },
        { meta: { date: 100 }, itemlist: [{ id: '1', n: 'Ore', q: '2', v: '0.20', c: 'CARRIED' }] },
        { meta: { date: 101 }, itemlist: null },
    ]
    const manager = { getList: async () => list } as unknown as InventoryManager
    const settings = { getLast: async () => 100 } as unknown as ViewSettings
    const builder = new InventoryVariablesBuilder(manager, settings)
    await builder.prepare()
    const getList = jest.spyOn(manager, 'getList')
    const getLast = jest.spyOn(settings, 'getLast')

    // ============================================================================
    // ACT
    // ============================================================================
    const variables = await builder.getVariables({ last: { blacklist: ['Ore'], permanentBlacklist: [], peds: [], showMarkup: true } as any, items: { map: { Ore: { markup: { value: '120', unit: '%' } } } } })

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(variables.find(v => v.name === 'inventoryHistory')?.value).toEqual(list)
    expect(getList).not.toHaveBeenCalled()
    expect(getLast).not.toHaveBeenCalled()
    expect(variables.find(v => v.name === 'inventorySessionBoundary')?.value).toBe(100)
    expect(variables.find(v => v.name === 'inventorySessionSettings')?.value).toEqual({ blacklist: ['Ore'], permanentBlacklist: [], peds: [], showMarkup: true })
    expect(variables.map(v => v.name)).not.toEqual(expect.arrayContaining(['inventoryMarkups', 'inventoryTime', 'inventoryAvatarName', 'items']))
})

it('uses the latest prepared inventory and boundary without reading storage while calculating', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let value = 1
    const manager = { getList: jest.fn(async () => [{ meta: { date: value }, itemlist: [] }]) } as unknown as InventoryManager
    const settings = { getLast: jest.fn(async () => value) } as unknown as ViewSettings
    const builder = new InventoryVariablesBuilder(manager, settings)
    await builder.prepare()
    value = 2
    await builder.prepare()
    jest.mocked(manager.getList).mockClear()
    jest.mocked(settings.getLast).mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    const variables = await builder.getVariables({})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(variables.find(item => item.name === 'inventoryHistory')?.value).toEqual([{ meta: { date: 2 }, itemlist: [] }])
    expect(variables.find(item => item.name === 'inventorySessionBoundary')?.value).toBe(2)
    expect(manager.getList).not.toHaveBeenCalled()
    expect(settings.getLast).not.toHaveBeenCalled()
})

it('keeps the prepared inventory version stable during an in-place history update', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const history = [{ meta: { date: 1, lastDate: 1 }, tag: { nested: { value: 'old' } }, itemlist: [] as any[] }]
    let inventoryRevision = 1
    let release!: () => void, entered!: () => void, block = false
    const gate = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { entered = resolve })
    const verifyPreparedHistory = jest.fn(async () => {})
    const manager = { getList: async () => history, getRevision: () => inventoryRevision, verifyPreparedHistory } as unknown as InventoryManager
    const settings = { getLast: async () => { if (block) { entered(); await gate }; return 1 } } as unknown as ViewSettings
    const builder = new InventoryVariablesBuilder(manager, settings)
    await builder.prepare()
    history[0].meta.lastDate = 2
    history[0].tag.nested.value = 'new'
    history.push({ meta: { date: 2, lastDate: 2 }, tag: { nested: { value: 'second' } }, itemlist: [] })
    inventoryRevision++
    block = true
    const refreshing = builder.prepare()
    await started
    // ============================================================================
    // ACT
    // ============================================================================
    const previous = await builder.getVariables({})
    const previousIsCurrent = builder.isSnapshotCurrent()
    const verificationsWhileStale = verifyPreparedHistory.mock.calls.length
    release()
    await refreshing
    const next = await builder.getVariables({})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(previous.find(item => item.name === 'inventoryHistory')?.value).toEqual([{ meta: { date: 1, lastDate: 1 }, tag: { nested: { value: 'old' } }, itemlist: [] }])
    expect(previousIsCurrent).toBe(false)
    expect(verificationsWhileStale).toBe(0)
    expect(next.find(item => item.name === 'inventoryHistory')?.value).toEqual(history)
    expect(builder.isSnapshotCurrent()).toBe(true)
})

it('does not treat an empty-history placeholder as current after the first inventory arrives', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
    const manager = new InventoryManager(new InventoryStorage(area), true)
    const settings = new ViewSettings(area)
    const builder = new InventoryVariablesBuilder(manager, settings)
    await builder.prepare()
    await manager.onNew({ meta: { date: 1 }, itemlist: [{ id: '1', n: 'Ore', q: '1', v: '1.00', c: 'CARRIED' }] }, 0)
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.getVariables({})
    const oldIsCurrent = builder.isSnapshotCurrent()
    await builder.prepare()
    const latest = await builder.getVariables({})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(oldIsCurrent).toBe(false)
    expect(builder.isSnapshotCurrent()).toBe(true)
    expect((latest.find(item => item.name === 'inventoryHistory')?.value as any[])[0].itemlist[0].n).toBe('Ore')
})
