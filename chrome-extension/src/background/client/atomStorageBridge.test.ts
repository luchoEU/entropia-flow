jest.mock('../../chrome/chromeStorageArea', () => ({
    LOCAL_STORAGE: { get: jest.fn(), set: jest.fn() },
    SYNC_STORAGE: { get: jest.fn(), set: jest.fn() },
}))

import { LOCAL_STORAGE, SYNC_STORAGE } from '../../chrome/chromeStorageArea'
import storage from './atomStorageBridge'
import { createInitialStreamState } from '../../stream/defaultLayouts'
import { compress } from '../../view/application/atoms/compressionUtils'
import { StreamDataBuilder } from './streamDataBuilder'
import { LEGACY_TRADER_FORMULA_SOURCE } from '../../stream/defaultTraderInventoryModule'

it('persists the one-time Trader module upgrade', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    delete state.traderModuleInitialized
    state.modules = state.modules!.filter(module => module.id !== 'traderInventory')
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    ;(LOCAL_STORAGE.set as jest.Mock).mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.modules!.some(module => module.id === 'traderInventory')).toBe(true)
    expect(loaded.traderModuleInitialized).toBe(true)
    expect(LOCAL_STORAGE.set).toHaveBeenCalledWith('stream', expect.objectContaining({ traderModuleInitialized: true }))
})

it('uses the current Hunter Items template for a saved read-only definition', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    const original = state.layouts['entropiaflow.hunter-items']
    state.layouts['entropiaflow.hunter-items'] = { ...original, htmlTemplate: '<span hidden>old</span>', stared: true }
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.layouts['entropiaflow.hunter-items'].htmlTemplate).toBe(original.htmlTemplate)
    expect(loaded.layouts['entropiaflow.hunter-items'].stared).toBe(true)
})

it('preserves an editable layout at the Hunter Items identifier', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    state.layouts['entropiaflow.hunter-items'] = { ...state.layouts['entropiaflow.hunter-items'], readonly: false, htmlTemplate: 'custom' }
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.layouts['entropiaflow.hunter-items'].htmlTemplate).toBe('custom')
})

it('loads synced item settings together with local web metadata', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const web = { item: { data: { value: { type: 'Material', value: 1 } } }, usage: { data: { value: { refinings: [] } } } }
    ;(SYNC_STORAGE.get as jest.Mock).mockResolvedValue(compress({ map: { Ore: { reserveAmount: '2', notes: 'keep' } } }))
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue({ map: { Ore: { web, reserveAmount: 'stale', notes: 'stale', markup: { value: '99', unit: '%' } } } })
    // ============================================================================
    // ACT
    // ============================================================================
    const items = await storage.loadItems()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(items.map.Ore).toMatchObject({ reserveAmount: '2', notes: 'keep', web })
    expect(items.map.Ore.markup).toBeUndefined()
})

it('upgrades the unedited saved Trader formula through the extension builder load path', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    state.modules!.find(module => module.id === 'traderInventory')!.source = LEGACY_TRADER_FORMULA_SOURCE
    ;(SYNC_STORAGE.get as jest.Mock).mockResolvedValue(undefined)
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async (key: string) => key === 'stream' ? state : key === 'jotai-v1-inventory-availableCriteria' ? { name: [] } : undefined)
    const builder = new StreamDataBuilder(storage)
    builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [{ n: 'Ore', q: '1', v: '1', c: 'CARRIED' }] }] as any }] })
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.updateState('stream')
    const result = await builder.getVariablesAndData()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect((result.renderData.commonData.traderInventory as any).owned[0].hidden).toEqual({ name: false, container: false, value: false, any: false })
    expect(state.modules!.find(module => module.id === 'traderInventory')!.source).toBe(LEGACY_TRADER_FORMULA_SOURCE)
})

it('orders a Trader refresh after an earlier preference save', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let release!: () => void
    let started!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const entered = new Promise<void>(resolve => { started = resolve })
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(undefined)
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementationOnce(async () => { started(); await blocked })
    // ============================================================================
    // ACT
    // ============================================================================
    const save = storage.saveTraderAction({ type: 'trader-hide-name', name: 'Ore', value: 'true' })
    await entered
    let refreshed = false
    const refresh = storage.saveTraderAction({ type: 'trader-refresh', name: 'Ore' }).then(() => { refreshed = true })
    await Promise.resolve()
    const beforeSave = refreshed
    release()
    await Promise.all([save, refresh])
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeSave).toBe(false)
    expect(refreshed).toBe(true)
    expect(LOCAL_STORAGE.set).toHaveBeenCalledWith('jotai-v1-inventory-hideCriteria', expect.objectContaining({ name: ['Ore'] }))
})
