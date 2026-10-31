import { createStore } from 'jotai'
import { streamActionAtom } from './streamActions'
import { lastPersistedAtom } from './last'
import { itemsMapAtom } from './items'
import { SYNC_STORAGE } from '../../../chrome/chromeStorageArea'
import { streamRenderDataAtom } from './stream'
import messages from '../../services/api/messages'

jest.mock('../../../chrome/chromeStorageArea', () => ({
    SYNC_STORAGE: { set: jest.fn(async () => {}), get: jest.fn(async () => undefined) },
    LOCAL_STORAGE: { set: jest.fn(async () => {}), get: jest.fn(async () => undefined) }
}))

jest.mock('../../services/api/messages', () => ({ __esModule: true, default: {
    requestSetLastConfirmed: jest.fn(async () => {}), restoreGameLogConfirmed: jest.fn(async () => {})
} }))

describe('stream domain actions', () => {
    beforeEach(() => jest.clearAllMocks())

    it('persists item exclusions and reports success', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await store.set(streamActionAtom, { type: 'exclude', name: 'Ore' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.ok).toBe(true)
        expect(store.get(lastPersistedAtom).blacklist).toContain('Ore')
        expect(SYNC_STORAGE.set).toHaveBeenCalled()
    })

    it('reports a storage failure without changing the exclusion state', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        ;(SYNC_STORAGE.set as jest.Mock).mockRejectedValueOnce(new Error('storage full'))
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await store.set(streamActionAtom, { type: 'exclude', name: 'Ore' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ ok: false, error: 'storage full' })
        expect(store.get(lastPersistedAtom).blacklist).not.toContain('Ore')
    })
    it('persists markup and rejects invalid values without changing it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        // ============================================================================
        // ACT
        // ============================================================================
        const success = await store.set(streamActionAtom, { type: 'markup', name: 'Ore', value: '120', unit: '%' })
        const failure = await store.set(streamActionAtom, { type: 'markup', name: 'Ore', value: 'bad', unit: '%' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(success.ok).toBe(true)
        expect(failure.ok).toBe(false)
        expect(store.get(itemsMapAtom).Ore.markup.value).toBe('120')
    })

    it('resets and undoes a session only after background confirmation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(streamRenderDataAtom, { commonData: { inventorySessionBoundary: 1,
            inventoryHistory: [{ meta: { date: 1 }, itemlist: [] }, { meta: { date: 2 }, itemlist: [] }] }, layoutData: {}, layouts: {} })
        // ============================================================================
        // ACT
        // ============================================================================
        await store.set(streamActionAtom, { type: 'markup', name: 'Ore', value: '110', unit: '%' })
        const result = await store.set(streamActionAtom, { type: 'reset' })
        if (!result.ok || !result.snapshot) throw new Error('reset failed')
        await store.set(streamActionAtom, { type: 'markup', name: 'Ore', value: '150', unit: '%' })
        const undo = await store.set(streamActionAtom, { type: 'undo', snapshot: result.snapshot })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(undo.ok).toBe(true)
        expect(store.get(itemsMapAtom).Ore.markup.value).toBe('110')
        expect(messages.requestSetLastConfirmed).toHaveBeenNthCalledWith(1, true, 2)
        expect(messages.requestSetLastConfirmed).toHaveBeenNthCalledWith(2, false, 1)
        expect(messages.restoreGameLogConfirmed).toHaveBeenCalledTimes(1)
    })

    it('reports a failed reset and attempts to restore the previous session', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(streamRenderDataAtom, { commonData: { inventorySessionBoundary: 1,
            inventoryHistory: [{ meta: { date: 2 }, itemlist: [] }] }, layoutData: {}, layouts: {} })
        ;(messages.requestSetLastConfirmed as jest.Mock).mockRejectedValueOnce(new Error('reset failed'))
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await store.set(streamActionAtom, { type: 'reset' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ ok: false, error: 'reset failed' })
        expect(messages.requestSetLastConfirmed).toHaveBeenLastCalledWith(false, 1)
        expect(messages.restoreGameLogConfirmed).toHaveBeenCalledTimes(1)
    })

})
