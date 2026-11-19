jest.mock('./backgroundGetLogo', () => ({ getLogoUrl: () => '/logo.svg' }))

import { StandaloneStream } from './standaloneStream'
import { overviewRows } from './overviewVariables'
import { createInitialStreamState } from './defaultLayouts'
import InventoryStorage from '../background/inventory/inventoryStorage'
import InventoryManager from '../background/inventory/inventory'
import ViewSettings from '../background/settings/viewSettings'
import GameLogStorage from '../background/client/gameLogStorage'
import MockApiStorage from '../chrome/mockApiStorage'
import type IStorageArea from '../chrome/IStorageArea'
import { applyDelta } from './delta'
import { renderHtmlTemplate } from './template'
import { serialize, deserialize } from 'v8'

describe('standalone stream publisher', () => {
    it('publishes persisted mining attempts in the Mining layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = { mining: { boundary: 100, inventoryBaseline: 0, attempts: [] } }
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        Object.assign(api, { loadMiningSession: async () => values.mining, saveMiningSession: async (state: any) => { values.mining = state } })
        let published: any = {}
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async delta => { published = applyDelta(published, delta) })
        await stream.initialize()
        stream.setUsedLayouts(['entropiaflow.mining'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.recordMiningAttempt({ id: 'drop', startedAt: 101, outcome: 'pending' })
        await stream.recordMiningAttempt({ id: 'drop', startedAt: 101, outcome: 'found' })
        await stream.tick()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.mining.attempts).toEqual([{ id: 'drop', startedAt: 101, outcome: 'found' }])
        expect(published.layoutData['entropiaflow.mining']).toMatchObject({ miningDrops: 1, miningClaims: 1, miningReturn: '—' })
    })

    it('restores the Hunter baseline if resetting the shared mining session fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = { mining: { boundary: 1, inventoryBaseline: 10, attempts: [] } }
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], notificationsDone: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        Object.assign(api, { loadMiningSession: async () => values.mining, saveMiningSession: async () => { throw new Error('mining storage failed') }, saveHunterSessionLast: async () => {} })
        const manager = new InventoryManager(new InventoryStorage(area))
        jest.spyOn(manager, 'getList').mockResolvedValue([{ meta: { date: 20, total: '0' }, itemlist: [] }] as any)
        const settings = new ViewSettings(area)
        await settings.setLast(10)
        const stream = new StandaloneStream(api, manager, settings, () => '', async () => {})
        await stream.initialize()
        // ============================================================================
        // ACT
        // ============================================================================
        const reset = stream.resetHunterSession('hunter')
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(reset).rejects.toThrow('mining storage failed')
        expect(await settings.getLast()).toBe(10)
    })

    it('resets mining counts when the shared Hunter session is reset', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = { mining: { boundary: 1, inventoryBaseline: 10, attempts: [{ id: 'old', startedAt: 2, outcome: 'found' }] } }
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], notificationsDone: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        Object.assign(api, { loadMiningSession: async () => values.mining, saveMiningSession: async (state: any) => { values.mining = state }, saveHunterSessionLast: async () => {} })
        const manager = new InventoryManager(new InventoryStorage(area))
        jest.spyOn(manager, 'getList').mockResolvedValue([{ meta: { date: 20, total: '0' }, itemlist: [] }] as any)
        const stream = new StandaloneStream(api, manager, new ViewSettings(area), () => '', async () => {})
        await stream.initialize()
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.resetHunterSession('hunter')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.mining).toMatchObject({ inventoryBaseline: 20, attempts: [] })
    })

    it('restores an in-flight mining attempt after a backend restart', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = { mining: { boundary: 100, inventoryBaseline: 90, attempts: [] } }
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        Object.assign(api, { loadMiningSession: async () => values.mining, saveMiningSession: async (state: any) => { values.mining = state } })
        const create = () => new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
        const original = create()
        await original.initialize()
        await original.recordMiningAttempt({ id: 'drop', startedAt: 101, outcome: 'pending' })
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = create()
        await restored.initialize()
        await restored.recordMiningAttempt({ id: 'drop', startedAt: 101, outcome: 'found' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.mining).toEqual({ boundary: 100, inventoryBaseline: 90, attempts: [{ id: 'drop', startedAt: 101, outcome: 'found' }] })
    })

    it('updates Blueprint overlays when a construction blueprint is detected', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], showMarkup: false, c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        Object.assign(api, { loadOverlay: async () => undefined, saveOverlay: async () => {}, loadCraftingSession: async () => values.crafting, saveCraftingSession: async (state: any) => { values.crafting = state }, loadCrafterState: async () => ({ catalog: ['A Blueprint', 'B Blueprint'], blueprints: {} }) })
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
        await stream.initialize()
        await stream.registerOverlay('blueprint', 'entropiaflow.crafter')
        await stream.registerOverlay('crafting', 'entropiaflow.crafting')
        await stream.changeOverlayState('blueprint', 'crafterSelected', 'A Blueprint')
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.changeOverlayState('crafting', 'craftingScreenReading', { blueprint: 'b blueprint', results: [] })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.crafting.selected).toBe('B Blueprint')
        expect((stream as any).builder.overviewOverlayState('blueprint', 'entropiaflow.crafter').crafterSelected).toBe('B Blueprint')
        await expect(stream.changeOverlayState('crafting', 'craftingScreenReading', { blueprint: 'Unknown Blueprint', results: [] })).rejects.toThrow('does not match the catalog')
        expect(values.crafting.selected).toBe('B Blueprint')
        expect((stream as any).builder.overviewOverlayState('blueprint', 'entropiaflow.crafter').crafterSelected).toBe('B Blueprint')
    })
    it('shares Blueprint selection and records loot with its original cost', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], showMarkup: false, c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        Object.assign(api, {
            loadOverlay: async () => undefined, saveOverlay: async () => {},
            loadCraftingSession: async () => values.crafting,
            saveCraftingSession: async (state: any) => { values.crafting = state },
            loadCrafterState: async () => ({ catalog: ['A'], favorites: [], blueprints: { A: { web: { blueprint: { data: { value: { item: { name: 'Product' }, materials: [{ name: 'Ore', quantity: 2, value: 0.1 }] } } } } } } }),
        })
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
        await stream.initialize()
        await stream.registerOverlay('blueprint', 'entropiaflow.crafter')
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.changeOverlayState('blueprint', 'crafterSelected', 'A')
        await stream.onGameLog('2024-12-23 17:08:58 [System] [] You received Product x (1) Value: 0.30 PED')
        const recordedBeforeSwitch = values.crafting.clicks.length
        await stream.changeOverlayState('blueprint', 'crafterSelected', 'B')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.crafting.selected).toBe('B')
        expect(recordedBeforeSwitch).toBe(1)
        expect(values.crafting.clicks).toEqual([expect.objectContaining({ blueprint: 'A', cost: 0.2, loot: 0.3, outcome: 'success' })])
    })
    it('revokes owned inventory tracking before returning mutable overview data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const storage = new InventoryStorage(area)
        ;(storage as any).list = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }] }]
        const inventory = new InventoryManager(storage, true)
        const history = await inventory.getListForStream()
        const stream = new StandaloneStream(new MockApiStorage(), inventory, new ViewSettings(area), () => '', async () => {})
        ;(stream as any).latestRenderData = { commonData: { inventoryHistory: history }, layoutData: { example: {} } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = stream.overviewData('example')!
        result.inventoryHistory[0].itemlist[0].q = '7'
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(inventory.hasExclusiveHistory()).toBe(false)
        expect((await inventory.getList())[0].itemlist![0].q).toBe('7')
    })

    it('publishes global events from the durable game-log module after restart', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = JSON.parse(JSON.stringify(value)) }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        let published: any = {}
        const makeStream = () => new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async delta => { published = applyDelta(published, delta) }, new GameLogStorage(area))
        try {
            const first = makeStream()
            await first.initialize()
            first.setUsedLayouts(['entropiaflow.globals'])
            // ============================================================================
            // ACT
            // ============================================================================
            await first.onGameLog('2025-01-11 12:38:08 [Globals] [] Lucho MUCHO Ireton killed a creature (Merry Annihilation Daikiba 08) with a value of 57 PED!')
            const restored = makeStream()
            await restored.initialize()
            restored.setUsedLayouts(['entropiaflow.globals'])
            await restored.tick()
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(published.layoutData['entropiaflow.globals'].list).toEqual(expect.arrayContaining([expect.objectContaining({ player: 'Lucho MUCHO Ireton', value: 57 })]))
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    }, 30000)
    it('prepares a Definition from the matching published overlay and rejects newer unrendered state', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const { definitionSystemLayout } = require('../../../win-client-app/src/definitionLayout')
        const definition = definitionSystemLayout()
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        ;(api as any).cacheSafeLayoutSources = [definition.formulaJavaScript]
        ;(api as any).loadOverlay = async () => undefined
        ;(api as any).saveOverlay = async () => {}
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue({ layouts: { definition, source: { name: 'Source', author: '', lastModified: 0, backgroundType: 0, formulaJavaScript: 'return { value: count };', htmlTemplate: '{{value}}' } }, modules: [] } as any)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {}, undefined, undefined, undefined, undefined, true)
        try {
            await stream.initialize()
            stream.setUsedLayouts(['source'])
            await stream.registerOverlay('origin', 'source')
            await stream.changeOverlayState('origin', 'count', 'one')
            await stream.tick(0)
            const initial = { layoutSnapshotIds: 'source', layoutSnapshotKey: 'overlay:origin', definitionFixedTarget: '1', definitionSection_variables: '1' }
            // ============================================================================
            // ACT
            // ============================================================================
            const preview = stream.definitionPreview('definition', 'source', 'origin', initial)
            await stream.changeOverlayState('origin', 'count', 'two')
            const stale = stream.definitionPreview('definition', 'source', 'origin', initial)
            const wrong = stream.definitionPreview('definition', 'source', 'other', initial)
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(preview?.targetId).toBe('source')
            expect(preview?.hasTarget).toBe(true)
            expect((preview?.sections as any[])?.find((section: any) => section.key === 'variables').variables.rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'value', value: 'one' })]))
            expect(stale).toBeUndefined()
            expect(wrong).toBeUndefined()
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    it('prepares a generic Definition preview without attaching an overlay', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const { definitionSystemLayout } = require('../../../win-client-app/src/definitionLayout')
        const definition = definitionSystemLayout()
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        ;(api as any).cacheSafeLayoutSources = [definition.formulaJavaScript]
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue({ layouts: { definition, source: { name: 'Source', author: '', lastModified: 0, backgroundType: 0, formulaJavaScript: "return { value: 'x'.repeat(100000) };", htmlTemplate: '{{value}}', images: [{ name: 'sample', value: 'https://example.com/image.png' }] } }, modules: [] } as any)
        let releasePublication!: () => void, publicationStarted!: () => void
        const publicationGate = new Promise<void>(resolve => { releasePublication = resolve })
        const publicationPending = new Promise<void>(resolve => { publicationStarted = resolve })
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => { publicationStarted(); await publicationGate }, undefined, undefined, undefined, undefined, true)
        try {
            await stream.initialize()
            const initial = { layoutSnapshotIds: 'source', definitionFixedTarget: '1' }
            const beforePublication = stream.definitionPreview('definition', 'source', undefined, initial)
            const beforeVariables = stream.definitionPreview('definition', 'source', undefined, { ...initial, definitionSection_variables: '1' })
            const beforeExpanded = stream.definitionPreview('definition', 'source', undefined, { ...initial, definitionSection_images: '1', definitionSection_html: '1' })
            stream.setUsedLayouts(['source'])
            const tick = stream.tick(0)
            await publicationPending
            const duringPublication = stream.definitionPreview('definition', 'source', undefined, initial)
            releasePublication(); await tick
            // ============================================================================
            // ACT
            // ============================================================================
            const collapsed = stream.definitionPreview('definition', 'source', undefined, initial)
            const preview = stream.definitionPreview('definition', 'source', undefined, { ...initial, definitionSection_variables: '1' })
            const expanded = stream.definitionPreview('definition', 'source', undefined, { ...initial, definitionSection_images: '1', definitionSection_html: '1' })
            const wrong = stream.definitionPreview('definition', 'other', undefined, initial)
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforePublication).toMatchObject({ targetId: 'source', hasTarget: true, __definitionPreviewSource: 'catalog' })
            expect(beforeVariables).toBeUndefined()
            expect((beforeExpanded?.sections as any[]).find(section => section.key === 'images').images.items).toEqual([expect.objectContaining({ name: 'sample' })])
            expect((beforeExpanded?.sections as any[]).find(section => section.key === 'html').source.highlighted).toContain('value')
            expect(duringPublication).toMatchObject({ targetId: 'source', hasTarget: true, __definitionPreviewSource: 'catalog' })
            expect(collapsed).toMatchObject({ targetId: 'source', hasTarget: true })
            expect(JSON.stringify(collapsed).length).toBeLessThan(20000)
            expect(preview).toMatchObject({ targetId: 'source', hasTarget: true })
            expect((preview?.sections as any[]).find(section => section.key === 'variables').variables.overlayContext).toContain('No associated overlay')
            expect((preview?.sections as any[]).find(section => section.key === 'variables').variables.rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'value', copyValue: 'x'.repeat(100000) })]))
            expect((expanded?.sections as any[]).find(section => section.key === 'images').images.items).toEqual([expect.objectContaining({ name: 'sample', value: 'https://example.com/image.png' })])
            expect((expanded?.sections as any[]).find(section => section.key === 'html').source.highlighted).toContain('value')
            expect(wrong).toBeUndefined()
            ;(stream as any).builder.getSavedLayouts().source.lastModified = -1
            expect(stream.definitionPreview('definition', 'source', undefined, { ...initial, definitionSection_variables: '1' })).toBeUndefined()
        } finally { releasePublication(); if (!originalClone) delete (globalThis as any).structuredClone }
    })
    it('tracks inventory, session, and item updates while reusing unchanged inventory results', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const manager = new InventoryManager(new InventoryStorage(area))
        const settings = new ViewSettings(area)
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        const stages: string[] = []
        const stream = new StandaloneStream(api, manager, settings, () => '', async () => {}, undefined, stage => stages.push(stage))
        await stream.initialize()
        stream.setUsedLayouts(['entropiaflow.hunt'])

        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick(0)
        stages.length = 0
        await stream.tick(1000)
        const unchanged = [...stages]
        stages.length = 0
        await manager.onNew({ meta: { date: 1, total: '1' }, itemlist: [{ id: '1', n: 'Ore', q: '1', v: '1', c: 'CARRIED' }] } as any, 0)
        await stream.tick(2000)
        const inventoryChanged = [...stages]
        stages.length = 0
        await settings.setLast(1)
        await stream.tick(3000)
        const sessionChanged = [...stages]
        stages.length = 0
        await stream.refreshItems()
        await stream.tick(4000)
        const itemsChanged = [...stages]

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(unchanged).toContain('module.cache.tracked-hit')
        expect(unchanged).not.toContain('module.cache.context-check')
        for (const events of [inventoryChanged, sessionChanged, itemsChanged]) {
            expect(events).toContain('module.cache.context-check')
            expect(events).not.toContain('module.cache.tracked-hit')
        }
        if (!originalClone) delete (globalThis as any).structuredClone
    })
    it('recalculates processed log data without waiting for the history notification debounce', async () => {
        // ARRANGE
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue({ layouts: { loot: { name: 'Loot', dependencies: ['gameLogSummary'], author: '', lastModified: 0, backgroundType: 0, htmlTemplate: '{{loot}}' } } })
        let published: any = {}
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async delta => { published = applyDelta(published, delta) }, new GameLogStorage(area))
        await stream.initialize()
        stream.setUsedLayouts(['loot'])
        await stream.tick(0)
        // ACT
        await stream.onGameLog('2024-12-23 17:08:58 [System] [] You received Shrapnel x (10) Value: 2.33 PED')
        const calculated = await stream.tick(1)
        // ASSERT
        expect(calculated).toBe(true)
        expect(published.layoutData.loot.loot).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Shrapnel', quantity: 10 })]))
        expect(published.commonData.loot).toBeUndefined()
        expect(stream.overviewVariables('loot')).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'loot', source: 'compatibility', description: expect.stringContaining('gameLogSummary.lootTotals') })]))
    })
    it('publishes live account status and clears the avatar on sign-out', async () => {
        // ARRANGE
        const now = jest.spyOn(Date, 'now').mockReturnValue(5000)
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        const initial = createInitialStreamState()
        initial.layouts['entropiaflow.default'].htmlTemplate += '<span>{{avatar}}</span><span>{{accountStatus.statusMessage}}</span>'
        api.loadStreamMock.mockResolvedValue(initial)
        let data: any = {}
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async delta => { data = applyDelta(data, delta) })
        await stream.initialize()
        stream.setUsedLayouts(['entropiaflow.default'])
        // ACT
        stream.setAccountState({ status: 'waiting', monitoring: true, avatar: 'Full Avatar', nextRefreshAt: 65000 })
        await stream.tick(5000)
        const first = data.commonData
        const firstLayout = data.layoutData['entropiaflow.default']
        const html = renderHtmlTemplate(initial.layouts['entropiaflow.default'].htmlTemplate!, first)
        now.mockReturnValue(6000)
        await stream.tick(6000)
        const next = data.commonData
        stream.setAccountState({ status: 'signed-out', monitoring: true })
        await stream.tick(6200)
        // ASSERT
        expect(firstLayout.avatar).toBe('Full Avatar')
        expect(first.avatar).toBeUndefined()
        expect(first.accountStatus.statusMessage).toBe('Next refresh in 1:00')
        expect(html).toContain('Next refresh in 1:00')
        expect(next.accountStatus.statusMessage).toBe('Next refresh in 0:59')
        expect(data.layoutData['entropiaflow.default'].avatar).toBe('')
        expect(data.commonData.avatar).toBeUndefined()
        expect(data.commonData.accountStatus.statusMessage).toContain('Sign in')
        now.mockRestore()
    })
    it('records stage durations without including game data or changing persisted results', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        const samples: Array<[string, number]> = []
        const logStorage = new GameLogStorage(area)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {}, logStorage, (stage, duration) => { samples.push([stage, duration]) })
        await stream.initialize()
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.onGameLog('2024-12-23 17:08:58 [System] [] You received Shrapnel x (23362) Value: 2.33 PED')
        await new Promise(resolve => setTimeout(resolve, 150))
        await stream.tick()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((await logStorage.get()).loot[0].quantity).toBe(23362)
        expect(samples.map(([stage]) => stage)).toEqual(expect.arrayContaining(['log.parse', 'log.process', 'log.debounce', 'log.notify', 'log.storage', 'stream.calculate', 'stream.delta']))
        expect(samples.every(([, duration]) => Number.isFinite(duration) && duration >= 0)).toBe(true)
        expect(JSON.stringify(samples)).not.toContain('Shrapnel')
    })
    it('selects a historical baseline and preserves the game log', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = JSON.parse(JSON.stringify(value)) }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        const layoutState = createInitialStreamState()
        layoutState.layouts['session-test'] = { name: 'Session test', author: '', lastModified: 0, backgroundType: 0, htmlTemplate: '{{inventorySessionBoundary}}', cssTemplate: '' }
        api.loadStreamMock.mockResolvedValue(layoutState)
        const manager = new InventoryManager(new InventoryStorage(area))
        const history = [{ meta: { date: 10, total: '0' }, itemlist: [] }, { meta: { date: 20, total: '0' }, itemlist: [] }] as any
        jest.spyOn(manager, 'getList').mockResolvedValue(history)
        jest.spyOn(manager, 'getListForStream').mockResolvedValue(history)
        jest.spyOn(manager, 'isPreparedHistoryCurrent').mockReturnValue(true)
        const settings = new ViewSettings(area)
        await settings.setLast(20)
        const logStorage = new GameLogStorage(area)
        let published: any = {}
        const stream = new StandaloneStream(api, manager, settings, () => '', async delta => { published = applyDelta(published, delta) }, logStorage)
        await stream.initialize()
        stream.setUsedLayouts(['session-test'])
        await stream.tick()
        await stream.onGameLog('2024-12-23 17:08:58 [System] [] You received Shrapnel x (23362) Value: 2.33 PED')
        await new Promise(resolve => setTimeout(resolve, 150))
        const previousLog = await logStorage.get()
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.selectInventorySessionStart('10')
        await stream.tick()
        await expect(stream.selectInventorySessionStart('30')).rejects.toThrow('unavailable')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await new ViewSettings(area).getLast()).toBe(10)
        expect(published.commonData.inventorySessionBoundary).toBe(10)
        expect(await logStorage.get()).toEqual(previousLog)
        expect(previousLog.loot).toHaveLength(1)
    })

    it('resets the baseline and persisted game log to start a new session', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = JSON.parse(JSON.stringify(value)) }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        const manager = new InventoryManager(new InventoryStorage(area))
        jest.spyOn(manager, 'getList').mockResolvedValue([{ meta: { date: 20, total: '0' }, itemlist: [] }] as any)
        jest.spyOn(manager, 'getListForStream').mockResolvedValue([{ meta: { date: 20, total: '0' }, itemlist: [] }] as any)
        const settings = new ViewSettings(area)
        await settings.setLast(10)
        values.mining = { boundary: 1, inventoryBaseline: 10, attempts: [{ id: 'old', startedAt: 2, outcome: 'found' }] }
        Object.assign(api, { loadMiningSession: async () => values.mining, saveMiningSession: async (state: any) => { values.mining = state } })
        const logStorage = new GameLogStorage(area)
        const stream = new StandaloneStream(api, manager, settings, () => '', async () => {}, logStorage)
        await stream.initialize()
        await stream.onGameLog('2024-12-23 17:08:58 [System] [] You received Shrapnel x (23362) Value: 2.33 PED')
        await new Promise(resolve => setTimeout(resolve, 150))

        // ============================================================================
        // ACT
        // ============================================================================
        await stream.resetSession()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await new ViewSettings(area).getLast()).toBe(20)
        expect((await logStorage.get())?.loot).toEqual([])
        expect(values.mining).toMatchObject({ inventoryBaseline: 20, attempts: [] })
        stream.setUsedLayouts(['entropiaflow.mining'])
        await stream.tick()
        expect((stream as any).latestRenderData.layoutData['entropiaflow.mining']).toMatchObject({ miningDrops: 0, miningClaims: 0, miningValid: true })
        await stream.onGameLog('2024-12-23 17:08:58 [System] [] You received Shrapnel x (23362) Value: 2.33 PED')
        await new Promise(resolve => setTimeout(resolve, 150))
        expect((await logStorage.get())?.kills).toHaveLength(1)
    })

    it('restores the shared session if Mining reset storage fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = { mining: { boundary: 1, inventoryBaseline: 10, attempts: [] } }
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        Object.assign(api, { loadMiningSession: async () => values.mining, saveMiningSession: async () => { throw new Error('mining storage failed') } })
        const manager = new InventoryManager(new InventoryStorage(area))
        jest.spyOn(manager, 'getList').mockResolvedValue([{ meta: { date: 20, total: '0' }, itemlist: [] }] as any)
        const settings = new ViewSettings(area)
        await settings.setLast(10)
        const stream = new StandaloneStream(api, manager, settings, () => '', async () => {})
        await stream.initialize()
        await stream.onGameLog('2024-12-23 17:08:58 [System] [] You received Ore x (1) Value: 1.00 PED')
        // ============================================================================
        // ACT
        // ============================================================================
        const reset = stream.resetSession()
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(reset).rejects.toThrow('mining storage failed')
        expect(await settings.getLast()).toBe(10)
        expect((stream as any).gameLog.getGameLog().loot).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Ore' })]))
    })

    it('rejects session reset when inventory has no valid snapshot', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})

        // ============================================================================
        // ACT
        // ============================================================================
        const result = stream.resetSession()

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('inventory')
    })

    it('restores the previous baseline when saving the cleared log fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const manager = new InventoryManager(new InventoryStorage(area))
        jest.spyOn(manager, 'getList').mockResolvedValue([{ meta: { date: 20, total: '0' }, itemlist: [] }] as any)
        const settings = new ViewSettings(area)
        await settings.setLast(10)
        const logStorage = new GameLogStorage(area)
        jest.spyOn(logStorage, 'set').mockRejectedValueOnce(new Error('save failed'))
        const stream = new StandaloneStream(new MockApiStorage(), manager, settings, () => '', async () => {}, logStorage)

        // ============================================================================
        // ACT
        // ============================================================================
        const reset = stream.resetSession()

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(reset).rejects.toThrow('save failed')
        expect(await new ViewSettings(area).getLast()).toBe(10)
    })

    it('uses only the associated overlay state and calculated values in a Definition', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        const layout = { name: 'Example', author: '', lastModified: 0, backgroundType: 0, formulaJavaScript: 'return { chosen: typeof viewMode === "undefined" ? "default" : viewMode };', htmlTemplate: '<button data-click="set:viewMode=mine">Mine</button>{{chosen}}' }
        api.loadStreamMock.mockResolvedValue({ layouts: { example: layout, other: { ...layout, name: 'Other' } } })
        ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
        await stream.initialize()
        await stream.registerOverlay('first', 'example'); await stream.registerOverlay('second', 'example')
        await stream.changeOverlayState('first', 'viewMode', 'mine'); await stream.changeOverlayState('second', 'viewMode', 'pinned')
        stream.setUsedLayouts(['example']); stream.setOverviewLayouts(['example'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick()
        const first = stream.overviewData('example', 'first')
        const second = stream.overviewData('example', 'second')
        const firstRows = overviewRows(layout, first, stream.overviewVariables('example', 'first'), stream.overviewState('example', 'first'))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first?.chosen).toBe('mine')
        expect(second?.chosen).toBe('pinned')
        expect(stream.overviewState('example', 'first')).toEqual({ viewMode: 'mine' })
        expect(stream.overviewState('other', 'first')).toBeUndefined()
        expect(stream.overviewData('other', 'first')).toBeUndefined()
        expect(stream.overviewState('example')).toBeUndefined()
        expect(firstRows).toContainEqual(expect.objectContaining({ name: 'viewMode', source: 'local', value: 'mine' }))
        await stream.changeOverlayState('first', 'viewMode', 'all')
        await stream.tick()
        expect(stream.overviewData('example', 'first')?.chosen).toBe('all')
        expect(stream.overviewState('example', 'second')).toEqual({ viewMode: 'pinned' })
    })

    it('updates only the layout that originated a state action', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue({ layouts: {
            first: { name: 'First', author: '', lastModified: 0, backgroundType: 0, state: { sort: 'old' } },
            second: { name: 'Second', author: '', lastModified: 0, backgroundType: 0, state: { sort: 'old' } },
        } })
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
        await stream.initialize()
        const saveState = jest.fn().mockResolvedValue(undefined)
        ;(api as any).saveOverlay = saveState
        await stream.registerOverlay('overlay-first', 'first')
        await stream.registerOverlay('overlay-second', 'second')

        // ============================================================================
        // ACT
        // ============================================================================
        await stream.changeOverlayState('overlay-first', { sort: 'new' }, undefined)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saveState).toHaveBeenCalledTimes(3)
        expect(saveState).toHaveBeenLastCalledWith('overlay-first', expect.objectContaining({ definitionId: 'first', state: { sort: 'new' } }))
    })
    it('restores the saved game log when the publisher restarts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values: Record<string, any> = {}
        const area: IStorageArea = { get: async key => values[key], set: async (key, value) => { values[key] = value }, remove: async key => { delete values[key] }, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue({ layouts: { log: { name: 'Log', dependencies: ['gameLogSummary'], author: 'test', lastModified: 0, backgroundType: 0, htmlTemplate: '{{loot}}', cssTemplate: '' } } })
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
        expect(sent.some(delta => delta.layoutData?.log?.loot?.some((item: any) => item.name === 'Shrapnel'))).toBe(true)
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
            name: 'Log', dependencies: ['gameLogSummary'], author: 'test', lastModified: 0, backgroundType: 0,
            htmlTemplate: '{{loot}}', cssTemplate: '',
        } } })
        const sent: any[] = []
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)),
            new ViewSettings(area), () => '/logo.svg', async delta => { sent.push(delta) }, new GameLogStorage(area))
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
        expect(sent.some(delta => delta.layoutData?.log?.loot?.some((item: any) => item.name === 'Shrapnel'))).toBe(true)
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
    it('continues publishing when a Variables overlay refreshes and expands a value', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue(createInitialStreamState())
        ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
        let latest: any
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '/logo.svg', async delta => { latest = applyDelta(latest, delta) })
        await stream.initialize()
        await stream.registerOverlay('variables-window', 'entropiaflow.variables')
        stream.setUsedLayouts(['entropiaflow.variables'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick()
        await stream.changeOverlayState('variables-window', 'variablesSearch', 'avatar')
        await stream.tick()
        await stream.changeOverlayState('variables-window', 'variablesExpanded', 'v:avatar')
        await stream.tick()
        const expanded = latest.layoutData['overlay:variables-window']
        const template = createInitialStreamState().layouts['entropiaflow.variables'].htmlTemplate!
        const expandedHtml = renderHtmlTemplate(template, expanded)
        await stream.changeOverlayState('variables-window', 'variablesExpanded', '')
        await stream.tick()
        const collapsedHtml = renderHtmlTemplate(template, latest.layoutData['overlay:variables-window'])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(latest.layoutData['overlay:variables-window'].__definitionId).toBe('entropiaflow.variables')
        expect(stream.overviewData('entropiaflow.variables', 'variables-window')).toBeDefined()
        expect(expandedHtml).toContain('>Back</button>')
        expect(collapsedHtml).toContain('Search variables')
        expect(collapsedHtml).not.toContain('>Back</button>')
    })

    it('provides live Variables rows to a cloned overview without opening its overlay', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        const state = createInitialStreamState()
        state.layouts.copy = { ...state.layouts['entropiaflow.variables'], name: 'Copy', readonly: false }
        api.loadStreamMock.mockResolvedValue(state)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '/logo.svg', async () => {})
        await stream.initialize()
        stream.setOverviewLayouts(['entropiaflow.variables', 'copy'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick()
        const source = stream.overviewData('entropiaflow.variables')
        const clone = stream.overviewData('copy')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Array.isArray(source?.variableRows)).toBe(true)
        expect(clone?.variableRows).toEqual(source?.variableRows)
        expect(clone?.variableRows.length).toBeGreaterThan(0)
        expect(source?.filteredVariableRows.map(({ name, value }: any) => ({ name, value }))).toEqual(source?.variableRows)
        expect(source?.filteredVariableRows.every((row: any) => row.source && row.schema && typeof row.description === 'string')).toBe(true)
        expect(clone?.filteredVariableRows).toEqual(source?.filteredVariableRows)
    })

    it('keeps each overview local variables separate and supplies common metadata', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        const state = createInitialStreamState()
        state.layouts.first = { name: 'First', dependencies: ['overlayAppearance'], backgroundType: 0, author: '', lastModified: 0, formulaJavaScript: 'var alpha = 7;' }
        state.layouts.second = { name: 'Second', backgroundType: 0, author: '', lastModified: 0, formulaJavaScript: 'var beta = 9;' }
        api.loadStreamMock.mockResolvedValue(state)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '/logo.svg', async () => {})
        await stream.initialize()
        stream.setOverviewLayouts(['first', 'second'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick()
        const first = stream.overviewVariables('first')!
        const second = stream.overviewVariables('second')!
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'local', name: 'alpha', value: 7 })]))
        expect(first.some(v => v.name === 'beta')).toBe(false)
        expect(second).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'local', name: 'beta', value: 9 })]))
        expect(second.some(v => v.name === 'alpha')).toBe(false)
        expect(first).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'module:overlayAppearance', name: 'overlayAppearance.backDark' })]))
    })

    it('shows referenced image namespaces as roots in an independently opened overview', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        const state = createInitialStreamState()
        const layout = { name: 'Images', author: '', lastModified: 0, backgroundType: 0, images: [{ id: 1, name: 'new', value: 'data:image/png;base64,AA==', description: 'Reset' }], htmlTemplate: '{{image.new}} {{img.new}} {{image.logoWhite}} {{image.missing}}' }
        state.layouts.example = layout
        api.loadStreamMock.mockResolvedValue(state)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), dark => dark ? 'white-logo' : 'black-logo', async () => {})
        await stream.initialize()
        stream.setOverviewLayouts(['example'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick()
        const rows = overviewRows(layout, stream.overviewData('example'), stream.overviewVariables('example'))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'image', source: 'image', value: expect.stringContaining('white-logo') }),
            expect.objectContaining({ name: 'img', source: 'image', value: expect.stringContaining('white-logo') })
        ]))
        expect(rows.some(row => row.name.startsWith('image.') || row.name.startsWith('img.'))).toBe(false)
    })

    it('shows a declared legacy alias when an undeclared module has the same name', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        const state = createInitialStreamState()
        state.modules = [
            { id: 'message', name: 'Message', dependencies: [], source: 'var value = "module";' },
            { id: 'accountStatus', name: 'Account status', dependencies: [], source: 'var statusMessage = "status";' },
        ]
        state.layouts.example = { name: 'Example', author: '', lastModified: 0, dependencies: ['accountStatus'], formulaJavaScript: 'return { result: message };' }
        api.loadStreamMock.mockResolvedValue(state)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
        await stream.initialize()
        stream.setOverviewLayouts(['example'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick()
        const variables = stream.overviewVariables('example')!
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'message', source: 'compatibility', value: 'status' })]))
        expect(variables.some(variable => variable.source === 'module:message')).toBe(false)
    })

    it('does not list an undeclared module that succeeds only in the overlay', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        const state = createInitialStreamState()
        state.modules = [
            { id: 'overlayAppearance', name: 'Appearance', dependencies: [], source: 'var backDark = overlayBackgroundType === 1;' },
            { id: 'message', name: 'Message module', dependencies: ['overlayAppearance'], source: 'if (!overlayAppearance.backDark) throw new Error("No dark background"); var value = "module";' },
            { id: 'accountStatus', name: 'Account status', dependencies: [], source: 'var statusMessage = "status";' },
        ]
        state.layouts.example = { name: 'Example', author: '', lastModified: 0, backgroundType: 1, dependencies: ['accountStatus', 'overlayAppearance'], formulaJavaScript: 'return { result: message };' }
        api.loadStreamMock.mockResolvedValue(state)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
        await stream.initialize()
        stream.setOverviewLayouts(['example'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick()
        const variables = stream.overviewVariables('example')!
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'message', source: 'compatibility', value: 'status' })]))
        expect(variables.some(variable => variable.source === 'module:message')).toBe(false)
    })

    it('shows layout-version compatibility data when a different module has the same ID', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        const state = createInitialStreamState()
        state.modules = [
            { id: 'layoutVersions', name: 'Versions', dependencies: [], source: 'var output = { targetName: "target" };' },
            { id: 'layoutVersionData', name: 'Other module', dependencies: [], source: 'var marker = "module";' },
        ]
        state.layouts.example = { name: 'Example', author: '', lastModified: 0, dependencies: ['layoutVersions'], state: { layoutDiffTarget: 'target' }, formulaJavaScript: 'return { result: layoutVersionData.targetName };' }
        state.layouts.target = { name: 'Target', author: '', lastModified: 0 }
        api.loadStreamMock.mockResolvedValue(state)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
        await stream.initialize()
        stream.setOverviewLayouts(['example'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick()
        const variables = stream.overviewVariables('example')!
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'layoutVersionData', source: 'compatibility', value: expect.objectContaining({ targetName: 'target' }) })]))
        expect(variables.some(variable => variable.source === 'module:layoutVersionData')).toBe(false)
    })

    it('labels module outputs with their originating module in the overview', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} })
        const state = createInitialStreamState()
        state.modules = [{ id: 'metrics', name: 'Metrics', dependencies: [], source: 'var total = 7;' }]
        state.layouts.example = { name: 'Example', dependencies: ['metrics'], author: '', lastModified: 0, backgroundType: 0, formulaJavaScript: 'var localValue = 2;' }
        api.loadStreamMock.mockResolvedValue(state)
        const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
        await stream.initialize(); stream.setOverviewLayouts(['example'])
        // ============================================================================
        // ACT
        // ============================================================================
        await stream.tick()
        const variables = stream.overviewVariables('example')!
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'metrics.total', source: 'module:metrics' }), expect.objectContaining({ name: 'localValue', source: 'local' })]))
    })

})

it('persists an overlay-only search without recalculating or publishing the stream', async () => {
    // ARRANGE
    const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
    const api = new MockApiStorage()
    api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { inventory: { name: 'Inventory', author: '', lastModified: 0, backgroundType: 0, htmlTemplate: '<input data-state-input="inventorySearch">' } } })
    const save = jest.fn().mockResolvedValue(undefined)
    ;(api as any).saveOverlay = save
    const send = jest.fn(async () => {})
    const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', send)
    await stream.initialize()
    await stream.registerOverlay('first', 'inventory')
    stream.setUsedLayouts(['inventory'])
    await stream.tick()
    send.mockClear(); save.mockClear()
    // ACT
    await stream.changeOverlayState('first', 'inventorySearch', 'iron', undefined, true)
    await stream.flushOverlayWrites()
    await stream.tick()
    // ASSERT
    expect(save).toHaveBeenCalledWith('first', expect.objectContaining({ state: { inventorySearch: 'iron' } }))
    expect(stream.overviewState('inventory', 'first')).toEqual({ inventorySearch: 'iron' })
    expect(send).not.toHaveBeenCalled()
})

it.each([false, true])('preserves legacy game-log references in a user module with direct evaluation %s', async direct => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const values = new Map<string, any>()
    const area: IStorageArea = { get: async key => values.get(key), set: async (key, value) => { values.set(key, value) }, remove: async key => { values.delete(key) }, clear: async () => { values.clear() } }
    const api = new MockApiStorage()
    api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
    api.loadItemsMock.mockResolvedValue({ map: {} })
    const state = createInitialStreamState()
    state.modules!.push({ id: 'customLoot', name: 'Custom loot', dependencies: [], source: 'var quantity = loot.reduce(function(total, row) { return total + row.quantity; }, 0);' })
    state.layouts.custom = { name: 'Custom', author: '', lastModified: 0, dependencies: ['customLoot'], htmlTemplate: '{{customLoot.quantity}}' }
    api.loadStreamMock.mockResolvedValue(state)
    let published: any = {}
    const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async delta => { published = applyDelta(published, delta) }, new GameLogStorage(area), undefined, undefined, undefined, direct)
    await stream.initialize()
    stream.setUsedLayouts(['custom'])
    // ============================================================================
    // ACT
    // ============================================================================
    await stream.onGameLog('2024-12-23 17:08:58 [System] [] You received Shrapnel x (10) Value: 2.33 PED')
    // A debounced log notification may supersede the first refresh.
    if (!await stream.tick(0)) await stream.tick(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published.commonData.customLoot.quantity).toBe(10)
    expect(published.commonData.loot).toBeUndefined()
})

it('identifies raw layout source records in an inspected layout', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
    const api = new MockApiStorage()
    api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { example: { name: 'Example', author: '', lastModified: 0, formulaJavaScript: 'return { title: layoutSources.definitions.example.name };', htmlTemplate: '{{title}}' } }, modules: [] } as any)
    const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
    await stream.initialize()
    stream.setUsedLayouts(['example'])
    // ============================================================================
    // ACT
    // ============================================================================
    await stream.tick(0)
    const variables = stream.overviewVariables('example')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(variables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'layoutSources', source: 'layouts' })]))
    expect(stream.overviewData('example')?.title).toBe('Example')
})

it('shows the selected overlay appearance in its Variables inspection', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
    const api = new MockApiStorage()
    api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
    api.loadItemsMock.mockResolvedValue({ map: {} })
    const state = createInitialStreamState()
    state.modules!.find(module => module.id === 'overlayAppearance')!.source = 'var output = { backDark: true, logoUrl: String(overlayBackgroundType) };'
    state.layouts.example = { name: 'Example', author: '', lastModified: 0, dependencies: ['overlayAppearance'], formulaJavaScript: 'return { logo: overlayAppearance.logoUrl };', htmlTemplate: '{{logo}}' }
    api.loadStreamMock.mockResolvedValue(state)
    ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
    const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
    await stream.initialize()
    stream.setUsedLayouts(['example'])
    await stream.registerOverlay('one', 'example')
    await stream.setOverlayBackground('one', 2)
    // ============================================================================
    // ACT
    // ============================================================================
    await stream.tick(0)
    const variables = stream.overviewVariables('example', 'one')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(variables).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'module:overlayAppearance', name: 'overlayAppearance.logoUrl', value: '2' })]))
    expect(stream.overviewData('example', 'one')?.logo).toBe('2')
})

test('dispatches new parsed trade messages after initializing the notification baseline', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area: IStorageArea = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} }
    const api = new MockApiStorage()
    api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], c: {} })
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue(createInitialStreamState())
    const initialized = jest.fn()
    let resolveNotification!: (rows: any[]) => void
    const notification = new Promise<any[]>(resolve => { resolveNotification = resolve })
    Object.assign(api, { initializeTradeNotifications: initialized, processTradeNotifications: async (rows: any[]) => resolveNotification(rows) })
    const stream = new StandaloneStream(api, new InventoryManager(new InventoryStorage(area)), new ViewSettings(area), () => '', async () => {})
    await stream.initialize()
    // ============================================================================
    // ACT
    // ============================================================================
    await stream.onGameLog('2024-12-23 17:08:58 [trade] [Alice] WTB oil')
    const rows = await notification
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(initialized).toHaveBeenCalledWith([])
    expect(rows).toEqual([expect.objectContaining({ channel: 'trade', player: 'Alice', message: 'WTB oil' })])
})
