jest.mock('../../chrome/chromeStorageArea', () => ({
    LOCAL_STORAGE: { get: jest.fn(), set: jest.fn() },
    SYNC_STORAGE: { get: jest.fn(), set: jest.fn() },
}))

import { LOCAL_STORAGE } from '../../chrome/chromeStorageArea'
import storage from './atomStorageBridge'
import { createInitialStreamState } from '../../stream/defaultLayouts'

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
