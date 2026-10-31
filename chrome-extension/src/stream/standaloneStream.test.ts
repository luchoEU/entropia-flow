jest.mock('./backgroundGetLogo', () => ({ getLogoUrl: () => '/logo.svg' }))

import { StandaloneStream } from './standaloneStream'
import { createInitialStreamState } from './defaultLayouts'
import InventoryStorage from '../background/inventory/inventoryStorage'
import InventoryManager from '../background/inventory/inventory'
import ViewSettings from '../background/settings/viewSettings'
import GameLogStorage from '../background/client/gameLogStorage'
import MockApiStorage from '../chrome/mockApiStorage'
import type IStorageArea from '../chrome/IStorageArea'

describe('standalone stream publisher', () => {
    it('restores the saved game log when the publisher restarts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue({ layouts: { log: { name: 'Log', author: 'test', lastModified: 0, backgroundType: 0, htmlTemplate: '{{loot}}', cssTemplate: '' } } })
        const makeStream = (send: (delta: any) => Promise<void>) => new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '/logo.svg', send, new GameLogStorage(area))
        const first = makeStream(async () => {})
        await first.initialize()
        await first.onGameLog('2024-12-23 17:08:58 [System] [] You received Shrapnel x (23362) Value: 2.33 PED')
        await new Promise(resolve => setTimeout(resolve, 150))
        const sent: any[] = []
        const restored = makeStream(async delta => { sent.push(delta) })

        // ============================================================================
        // ACT
        // ============================================================================
        await restored.initialize()
        restored.setUsedLayouts(['log'])
        await restored.tick(0)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.some(delta => delta.commonData?.loot?.some((item: any) => item.name === 'Shrapnel'))).toBe(true)
    })

    it('publishes game-log data through the shared parser and builder', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue({ layouts: { log: {
            name: 'Log', author: 'test', lastModified: 0, backgroundType: 0,
            htmlTemplate: '{{loot}}', cssTemplate: '',
        } } })
        const sent: any[] = []
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)),
            new ViewSettings(area), () => '/logo.svg', async delta => { sent.push(delta) })
        await stream.initialize()
        stream.setUsedLayouts(['log'])
        await stream.tick(0)

        // ============================================================================
        // ACT
        // ============================================================================
        await stream.onGameLog('2024-12-23 17:08:58 [System] [] You received Shrapnel x (23362) Value: 2.33 PED')
        await new Promise(resolve => setTimeout(resolve, 150))
        await stream.tick(1000)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.some(delta => delta.commonData?.loot?.some((item: any) => item.name === 'Shrapnel'))).toBe(true)
    })

    it('publishes the existing default layouts and persists favorites', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = {
            get: async () => undefined,
            set: async () => {},
            remove: async () => {},
            clear: async () => {},
        }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        const saveFavorites = jest.spyOn(api, 'saveFavorites')
        const sent: any[] = []
        const stream = new StandaloneStream(
            api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area),
            () => '/logo.svg', async delta => { sent.push(delta) }
        )
        await stream.initialize()
        stream.setUsedLayouts(['entropiaflow.default'])

        // ============================================================================
        // ACT
        // ============================================================================
        await stream.toggleFavorite('hunter', 'entropiaflow.default')
        await stream.tick(0)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saveFavorites).toHaveBeenCalledWith({ hunter: ['entropiaflow.default'] })
        expect(sent).toHaveLength(1)
        expect(sent[0].layouts['entropiaflow.default']).toBeDefined()
        expect(sent[0].favorites.hunter).toEqual(['entropiaflow.default'])
    })
})
