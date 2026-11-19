import { describe, expect, beforeEach, test } from "@jest/globals"
import MemoryStorageArea from "../chrome/memoryStorageArea"
import MockActionManager from "../chrome/mockActionManager"
import MockAlarmManager from "../chrome/mockAlarmManager"
import MockApiStorage from "../chrome/mockApiStorage"
import MockMessagesHub from "../chrome/mockMessages"
import MockPortManager, { MockPort } from "../chrome/mockPort"
import MockStorageArea from "../chrome/mockStorageArea"
import MockTabManager from "../chrome/mockTab"
import {
    MSG_NAME_ACTION_VIEW,
    MSG_NAME_RETRY_WEB_SOCKET,
    MSG_NAME_NEW_INVENTORY,
    MSG_NAME_REFRESH_VIEW,
    MSG_NAME_REGISTER_CONTENT,
    MSG_NAME_REGISTER_VIEW,
    MSG_NAME_REQUEST_NEW,
    MSG_NAME_REQUEST_SET_LAST,
    MSG_NAME_TRADER_FAVORITE,
    MSG_NAME_TRADER_ACTION,
    MSG_NAME_RESTORE_GAME_LOG,
    MSG_NAME_STREAM_ACTION_RESULT,
    PORT_NAME_BACK_CONTENT,
    PORT_NAME_BACK_VIEW,
    STORAGE_ALARM
} from "../common/const"
import { Inventory, setMockDate } from "../common/state"
import { traceOff } from "../common/trace"
import { emptyGameLogData } from "./client/gameLogData"
import { WebSocketStateCode } from "./client/webSocketInterface"
import MockWebSocketClient from "./client/webSocketMock"
import ContentTabManager from "./content/contentTab"
import RefreshManager from "./content/refreshManager"
import InventoryManager from './inventory/inventory'
import InventoryStorage from './inventory/inventoryStorage'
import {
    DATE_CONST,
    STATE_LOADING_PAGE_MONITORING_OFF,
    STATE_NO_DATA_MONITORING_OFF,
    STATE_NO_DATA_MONITORING_ON,
    STATE_PLEASE_LOG_IN_MONITORING_ON,
    STATE_UPDATES_NOW,
} from "./stateConst"
import ViewStateManager from "./view/viewState"
import wiring from "./wiring"

traceOff()

describe('full', () => {
    let messages: MockMessagesHub
    let ajaxAlarm: MockAlarmManager
    let frozenAlarm: MockAlarmManager
    let sleepAlarm: MockAlarmManager
    let deadAlarm: MockAlarmManager
    let tickAlarm: MockAlarmManager
    let tabs: MockTabManager
    let actions: MockActionManager
    let portManagerFactory: jest.Mock<any, any>
    let contentPortManager: MockPortManager
    let webSocketClient: MockWebSocketClient
    let viewPortManager: MockPortManager
    let contentPort: MockPort
    let viewPort: MockPort
    let inventoryStorage: MockStorageArea
    let gameLogStorage: MemoryStorageArea
    let tabStorage: MockStorageArea
    let settingsStorage: MockStorageArea
    let apiStorage: MockApiStorage

    async function doWiring() {
        actions = new MockActionManager()
        contentPortManager = new MockPortManager()
        viewPortManager = new MockPortManager()
        webSocketClient = new MockWebSocketClient()
        portManagerFactory = jest.fn()
            .mockImplementationOnce(() => contentPortManager)
            .mockImplementationOnce(() => viewPortManager)

        contentPort = new MockPort()
        contentPortManager.allMock.mockReturnValue([contentPort])
        contentPortManager.firstMock.mockReturnValue(contentPort)
        contentPortManager.isEmptyMock.mockReturnValue(false)

        viewPort = new MockPort()
        viewPortManager.allMock.mockReturnValue([viewPort])
        viewPortManager.firstMock.mockReturnValue(viewPort)
        viewPortManager.isEmptyMock.mockReturnValue(false)
        await wiring(messages, undefined!, ajaxAlarm, frozenAlarm, sleepAlarm, deadAlarm, tickAlarm, tabs,
            actions, webSocketClient, portManagerFactory, inventoryStorage, gameLogStorage,
            tabStorage, settingsStorage, apiStorage, () => Promise.resolve(false), (d: boolean) => `logo ${d ? "white" : "black"}`, false);

        expect(viewPort.sendMock.mock.calls.length).toBe(1)
        viewPort.sendMock = jest.fn() // clear RefreshManager.SetContentTab in wiring
    }

    beforeEach(async () => {
        setMockDate(DATE_CONST)
        messages = new MockMessagesHub()
        ajaxAlarm = new MockAlarmManager()
        frozenAlarm = new MockAlarmManager()
        sleepAlarm = new MockAlarmManager()
        deadAlarm = new MockAlarmManager()
        tickAlarm = new MockAlarmManager()
        tabs = new MockTabManager()
        inventoryStorage = new MockStorageArea()
        gameLogStorage = new MemoryStorageArea()
        tabStorage = new MockStorageArea()
        settingsStorage = new MockStorageArea()
        apiStorage = new MockApiStorage()
    })

    test('confirms Trader actions and reports failed saves to the preview', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        await doWiring()
        const save = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Save failed'))
        ;(apiStorage as any).saveTraderAction = save
        const handler = viewPortManager.handlers[MSG_NAME_TRADER_ACTION]
        const action = { type: 'trader-option', name: 'reserve', value: 'true' }
        // ============================================================================
        // ACT
        // ============================================================================
        const success = await handler({ action, requestId: 1 })
        const failure = await handler({ action, requestId: 2 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(save).toHaveBeenCalledWith(action)
        expect(success).toEqual({ name: MSG_NAME_STREAM_ACTION_RESULT, requestId: 1 })
        expect(failure).toEqual({ name: MSG_NAME_STREAM_ACTION_RESULT, requestId: 2, error: 'Save failed' })
    })

    test('selects a historical session baseline from preview and client actions', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history = jest.spyOn(InventoryManager.prototype, 'getList').mockResolvedValue([{ meta: { date: 10, total: '0' }, itemlist: [] }, { meta: { date: 20, total: '0' }, itemlist: [] }] as any)
        const reload = jest.spyOn(ViewStateManager.prototype, 'reload')
        try {
            await doWiring()
            const handler = viewPortManager.handlers[MSG_NAME_TRADER_ACTION]
            const requestId = '12345678-1234-1234-1234-123456789abc'
            // ============================================================================
            // ACT
            // ============================================================================
            const success = await handler({ action: { type: 'inventory-session-start', value: '10' }, requestId: 1 })
            const invalid = await handler({ action: { type: 'inventory-session-start', value: '30' }, requestId: 2 })
            await webSocketClient.onMessage({ type: 'hunter-item-action', data: { requestId, action: { type: 'inventory-session-start', value: '20' } } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(success).toEqual({ name: MSG_NAME_STREAM_ACTION_RESULT, requestId: 1 })
            expect(invalid.error).toMatch(/unavailable/i)
            expect(settingsStorage.setMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ last: 10 }))
            expect(settingsStorage.setMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ last: 20 }))
            expect(settingsStorage.setMock).not.toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ last: 30 }))
            expect(reload).toHaveBeenCalledTimes(2)
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('hunter-item-action-result', { requestId })
        } finally { history.mockRestore(); reload.mockRestore() }
    })

    test('returns the saved recipe to a Crafter view', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        await doWiring()
        const recipe = { data: { value: { name: 'A', materials: [{ name: 'Ore', quantity: 1 }] } } }
        ;(apiStorage as any).saveCrafterAction = jest.fn().mockResolvedValue(undefined)
        ;(apiStorage as any).loadCrafterState = jest.fn().mockResolvedValue({ catalog: [], favorites: [], blueprints: { A: { web: { blueprint: recipe } } } })
        const handler = viewPortManager.handlers[MSG_NAME_TRADER_ACTION]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await handler({ action: { type: 'crafter-recipe-load', name: 'A' }, requestId: 27 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ name: MSG_NAME_STREAM_ACTION_RESULT, requestId: 27, recipe })
    })

    test('returns the saved name criterion after a Trader refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        await doWiring()
        ;(apiStorage as any).saveTraderAction = jest.fn().mockResolvedValue(undefined)
        ;(apiStorage as any).loadTraderState = jest.fn().mockResolvedValue({ favorites: [], options: {}, hidden: { name: ['Ore'] } })
        const handler = viewPortManager.handlers[MSG_NAME_TRADER_ACTION]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await handler({ action: { type: 'trader-refresh', name: 'Ore' }, requestId: 5 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ name: MSG_NAME_STREAM_ACTION_RESULT, requestId: 5, hidden: true })
    })

    test('confirms favorite persistence and reports storage errors to the preview', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        await doWiring()
        const save = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Storage failed'))
        ;(apiStorage as any).saveTraderFavorite = save
        const handler = viewPortManager.handlers[MSG_NAME_TRADER_FAVORITE]
        // ============================================================================
        // ACT
        // ============================================================================
        const success = await handler({ name: 'Ore', favorite: true, requestId: 1 })
        const failure = await handler({ name: 'Ore', favorite: false, requestId: 2 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(save).toHaveBeenNthCalledWith(1, 'Ore', true)
        expect(save).toHaveBeenNthCalledWith(2, 'Ore', false)
        expect(success).toEqual({ name: MSG_NAME_STREAM_ACTION_RESULT, requestId: 1 })
        expect(failure).toEqual({ name: MSG_NAME_STREAM_ACTION_RESULT, requestId: 2, error: 'Storage failed' })
    })

    test('registers the extension action before asynchronous startup', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        // The service worker must register listeners during its initial turn.

        // ============================================================================
        // ACT
        // ============================================================================
        const startup = doWiring()
        const registrations = actions.clickListenMock.mock.calls.length
        const messageRegistrations = messages.listenMock.mock.calls.length
        const earlyConnection = messages.listenMock.mock.calls[0]?.[0]?.[MSG_NAME_REGISTER_VIEW]?.handle(42, 'View')
        expect(viewPortManager.handleMock).not.toHaveBeenCalled()
        viewPortManager.isEmptyMock.mockReturnValue(true)
        actions.clickListenMock.mock.calls[0]?.[0]({} as chrome.tabs.Tab)
        await startup
        await earlyConnection
        await Promise.resolve()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(registrations).toBe(1)
        expect(messageRegistrations).toBe(1)
        expect(viewPortManager.handleMock).toHaveBeenCalledWith(42)
        expect(tabs.createMock).toHaveBeenCalledWith('view.html')
    })

    test('init', async () => {
        await doWiring()

        // alarm listen
        expect(ajaxAlarm.listenMock.mock.calls.length).toBe(1)
        expect(ajaxAlarm.listenMock.mock.calls[0].length).toBe(1)

        // listen to new connections
        expect(messages.listenMock.mock.calls.length).toBe(1)
        expect(messages.listenMock.mock.calls[0].length).toBe(1)
        expect(Object.keys(messages.listenMock.mock.calls[0][0])).toEqual([MSG_NAME_REGISTER_CONTENT, MSG_NAME_REGISTER_VIEW])

        // port manager factory calls
        expect(portManagerFactory.mock.calls.length).toBe(2)
        expect(portManagerFactory.mock.calls[0].length).toBe(4)
        expect(portManagerFactory.mock.calls[0][3]).toBe(PORT_NAME_BACK_CONTENT)
        expect(portManagerFactory.mock.calls[1].length).toBe(4)
        expect(portManagerFactory.mock.calls[1][3]).toBe(PORT_NAME_BACK_VIEW)
    })

    describe('when view started', () => {
        test.skip('without monitoring expect monitor off message', async () => {
            settingsStorage.getMock.mockReturnValue({ isMonitoring: false, last: null })
            await doWiring()

            await viewPortManager.onConnect(viewPort)

            expect(viewPort.sendMock.mock.calls.length).toBe(1)
            expect(viewPort.sendMock.mock.calls[0].length).toBe(2)
            expect(viewPort.sendMock.mock.calls[0][0]).toBe(MSG_NAME_REFRESH_VIEW)
            expect(viewPort.sendMock.mock.calls[0][1]).toEqual(STATE_NO_DATA_MONITORING_OFF)
        })

        test.skip('with monitoring no time expect please log in', async () => {
            settingsStorage.getMock.mockReturnValue({ isMonitoring: true, last: null })
            await doWiring()

            await viewPortManager.onConnect(viewPort)

            expect(viewPort.sendMock.mock.calls.length).toBe(1)
            expect(viewPort.sendMock.mock.calls[0].length).toBe(2)
            expect(viewPort.sendMock.mock.calls[0][0]).toBe(MSG_NAME_REFRESH_VIEW)
            expect(viewPort.sendMock.mock.calls[0][1]).toEqual(STATE_NO_DATA_MONITORING_ON)
        })
    })

    describe('request items', () => {
        test('when time and no content expect please log in', async () => {
            await doWiring()
            contentPortManager.firstMock.mockReturnValue(undefined)

            await viewPortManager.handlers[MSG_NAME_REQUEST_NEW]({ tag: undefined })

            expect(viewPort.sendMock.mock.calls.length).toBe(1)
            expect(viewPort.sendMock.mock.calls[0].length).toBe(2)
            expect(viewPort.sendMock.mock.calls[0][0]).toBe(MSG_NAME_REFRESH_VIEW)
            expect(viewPort.sendMock.mock.calls[0][1]).toEqual(STATE_PLEASE_LOG_IN_MONITORING_ON)
        })

        test('when content connects expect loading message', async () => {
            settingsStorage.getMock.mockReturnValue({ isMonitoring: false })
            await doWiring()

            await contentPortManager.onConnect(contentPort)

            expect(viewPort.sendMock.mock.calls.length).toBe(1)
            expect(viewPort.sendMock.mock.calls[0].length).toBe(2)
            expect(viewPort.sendMock.mock.calls[0][0]).toBe(MSG_NAME_REFRESH_VIEW)
            expect(viewPort.sendMock.mock.calls[0][1]).toEqual(STATE_LOADING_PAGE_MONITORING_OFF)
        })
    })

    describe('refresh items', () => {
        test.skip('on new inventory, send it to view', async() => {
            await doWiring()
            const inv: Inventory = {
                meta: { date: 111 }
            }
            await contentPortManager.handlers[MSG_NAME_NEW_INVENTORY]({ inventory: inv })

            expect(viewPort.sendMock.mock.calls.length).toBe(1)
            expect(viewPort.sendMock.mock.calls[0].length).toBe(2)
            expect(viewPort.sendMock.mock.calls[0][0]).toBe(MSG_NAME_REFRESH_VIEW)
            expect(viewPort.sendMock.mock.calls[0][1]).toEqual({ last: null, list: [inv], ...STATE_UPDATES_NOW })
        })
    })

    test('retry uses the visible URL instead of stale background settings', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        await doWiring()
        webSocketClient.startMock.mockClear()
        // ============================================================================
        // ACT
        // ============================================================================
        await viewPortManager.handlers[MSG_NAME_RETRY_WEB_SOCKET]({ url: '  ws://10.211.55.4:6522 ' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(webSocketClient.startMock).toHaveBeenCalledWith('ws://10.211.55.4:6522')
    })

    describe('alarm', () => {
        // TODO: fix test case
        test.skip('when tick, send view request', async () => {
            await doWiring()
            const alarmTick: () => Promise<void> = ajaxAlarm.listenMock.mock.calls[0][0]
            await alarmTick()
            expect(viewPort.sendMock.mock.calls.length).toBe(1)
        })
    })

    describe('montoring', () => {
        // TODO: fix test case
        test.skip('when is off on alarm tick, dont send request for items', async () => {
            settingsStorage.getMock.mockReturnValue({ isMonitoring: false })
            await doWiring()

            const alarmTick: () => Promise<void> = ajaxAlarm.listenMock.mock.calls[0][0]
            await alarmTick()

            expect(contentPort.sendMock.mock.calls.length).toBe(0)
        })

        test('when websocket state changes, send it to content', async () => {
            await doWiring()

            const state = { code: WebSocketStateCode.connected, message: 'test' }
            await webSocketClient.onStateChanged(state)

            expect(viewPort.sendMock.mock.calls.length).toBe(1)
            expect(viewPort.sendMock.mock.calls[0].length).toBe(2)
            expect(viewPort.sendMock.mock.calls[0][0]).toBe(MSG_NAME_REFRESH_VIEW)
            expect(viewPort.sendMock.mock.calls[0][1]).toEqual({ clientState: state, webSocketUrl: '' })
        })
    })

    describe('storage', () => {
        // TODO: fix test case
        test.skip('when log is read expect the value on next run', async () => {
            await doWiring()
            await webSocketClient.onMessage({ type: 'log', data: '2024-12-23 17:08:58 [System] [] test' })
            await doWiring()
            await viewPortManager.onConnect(viewPort)

            const objData = { serial: 1, time: '2024-12-23 17:08:58', channel: 'System', player: '', message: 'test', data: {} }
            expect(viewPort.sendMock.mock.calls.length).toBe(1)
            expect(viewPort.sendMock.mock.calls[0].length).toBe(2)
            expect(viewPort.sendMock.mock.calls[0][0]).toBe(MSG_NAME_REFRESH_VIEW)
            expect(viewPort.sendMock.mock.calls[0][1]).toEqual({ ...STATE_NO_DATA_MONITORING_ON, gameLog: { ...emptyGameLogData(), raw: [ objData ] } })
        })
    })

    describe('client', () => {
        test('accepts a matching mining result after a connected backend restart', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            let mining: any = { boundary: 1, inventoryBaseline: 10, attempts: [{ id: 'drop', startedAt: 2, outcome: 'pending' }] }
            ;(apiStorage as any).loadMiningSession = async () => mining
            ;(apiStorage as any).saveMiningSession = async (state: any) => { mining = state }
            await doWiring()
            const requestId = '12345678-1234-1234-1234-123456789abc'
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'mining-attempt', data: { requestId, attempt: { id: 'drop', startedAt: 2, outcome: 'found' } } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(mining.attempts).toEqual([{ id: 'drop', startedAt: 2, outcome: 'found' }])
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('mining-attempt-result', { requestId })
        })

        test('restores the connected baseline when layout reset cannot save Mining', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const tag = jest.spyOn(InventoryStorage.prototype, 'tag')
            settingsStorage.getMock.mockResolvedValue({ last: 10 })
            ;(apiStorage as any).loadMiningSession = async () => ({ boundary: 1, inventoryBaseline: 10, attempts: [] })
            ;(apiStorage as any).saveMiningSession = async () => { throw new Error('mining storage failed') }
            try {
                await doWiring()
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await viewPortManager.handlers[MSG_NAME_REQUEST_SET_LAST]({ tag: { last: true }, last: 20, requestId: 1 })
            // ============================================================================
            // ASSERT
            // ============================================================================
            const saves = settingsStorage.setMock.mock.calls.filter(call => call[1] && typeof call[1].last === 'number')
            expect(saves[saves.length - 1][1].last).toBe(10)
            expect(result).toMatchObject({ requestId: 1, error: expect.stringContaining('mining storage failed') })
            expect(tag).not.toHaveBeenCalled()
            } finally { tag.mockRestore() }
        })

        test('invalidates Mining if tagging fails after its reset', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const tag = jest.spyOn(InventoryStorage.prototype, 'tag').mockRejectedValueOnce(new Error('tag failed'))
            settingsStorage.getMock.mockResolvedValue({ last: 10 })
            let mining: any = { boundary: 1, inventoryBaseline: 10, attempts: [] }
            ;(apiStorage as any).loadMiningSession = async () => mining
            ;(apiStorage as any).saveMiningSession = async (state: any) => { mining = state }
            try {
                await doWiring()
                // ============================================================================
                // ACT
                // ============================================================================
                const result = await viewPortManager.handlers[MSG_NAME_REQUEST_SET_LAST]({ tag: { last: true }, last: 20, requestId: 1 })
                // ============================================================================
                // ASSERT
                // ============================================================================
                const saves = settingsStorage.setMock.mock.calls.filter(call => call[1] && typeof call[1].last === 'number')
                expect(saves[saves.length - 1][1].last).toBe(10)
                expect(mining.incomplete).toBe(true)
                expect(result).toMatchObject({ requestId: 1, error: expect.stringContaining('tag failed') })
            } finally { tag.mockRestore() }
        })

        test('marks mining counts incomplete when a prior game log is restored', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            let mining: any = { boundary: 1, inventoryBaseline: 10, attempts: [{ id: 'old', startedAt: 2, outcome: 'found' }] }
            ;(apiStorage as any).loadMiningSession = async () => mining
            ;(apiStorage as any).saveMiningSession = async (state: any) => { mining = state }
            await doWiring()
            // ============================================================================
            // ACT
            // ============================================================================
            await viewPortManager.handlers[MSG_NAME_RESTORE_GAME_LOG]({ gameLog: emptyGameLogData(), requestId: 1 })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(mining.incomplete).toBe(true)
        })

        test('restores the connected Hunter session when mining reset fails', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const history = jest.spyOn(InventoryManager.prototype, 'getList').mockResolvedValue([{ meta: { date: 20, total: '0' }, itemlist: [] }] as any)
            settingsStorage.getMock.mockResolvedValue({ last: 10 })
            ;(apiStorage as any).loadMiningSession = async () => ({ boundary: 1, inventoryBaseline: 10, attempts: [] })
            ;(apiStorage as any).saveMiningSession = async () => { throw new Error('mining storage failed') }
            ;(apiStorage as any).saveHunterSessionLast = async () => {}
            apiStorage.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], notificationsDone: [], c: {} })
            try {
                await doWiring()
                const requestId = '12345678-1234-1234-1234-123456789abc'
                // ============================================================================
                // ACT
                // ============================================================================
                await webSocketClient.onMessage({ type: 'hunter-item-action', data: { requestId, action: { type: 'session-reset', name: 'hunter' } } })
                // ============================================================================
                // ASSERT
                // ============================================================================
                const saves = settingsStorage.setMock.mock.calls.filter(call => call[1] && typeof call[1].last === 'number')
                expect(saves[saves.length - 1][1].last).toBe(10)
                expect(webSocketClient.sendMock).toHaveBeenCalledWith('hunter-item-action-result', { requestId, error: expect.stringContaining('mining storage failed') })
            } finally { history.mockRestore() }
        })

        test('resets mining counts with the connected Hunter session', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const history = jest.spyOn(InventoryManager.prototype, 'getList').mockResolvedValue([{ meta: { date: 20, total: '0' }, itemlist: [] }] as any)
            let mining: any = { boundary: 1, inventoryBaseline: 10, attempts: [{ id: 'old', startedAt: 2, outcome: 'found' }] }
            ;(apiStorage as any).loadMiningSession = async () => mining
            ;(apiStorage as any).saveMiningSession = async (state: any) => { mining = state }
            ;(apiStorage as any).saveHunterSessionLast = async () => {}
            apiStorage.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [], notificationsDone: [], c: {} })
            try {
                await doWiring()
                const requestId = '12345678-1234-1234-1234-123456789abc'
                // ============================================================================
                // ACT
                // ============================================================================
                await webSocketClient.onMessage({ type: 'hunter-item-action', data: { requestId, action: { type: 'session-reset', name: 'hunter' } } })
                // ============================================================================
                // ASSERT
                // ============================================================================
                expect(mining).toMatchObject({ inventoryBaseline: 20, attempts: [] })
                expect(webSocketClient.sendMock).toHaveBeenCalledWith('hunter-item-action-result', { requestId })
            } finally { history.mockRestore() }
        })

        test('acknowledges a mining attempt only after storage completes', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            let release!: () => void, started!: () => void
            const gate = new Promise<void>(resolve => { release = resolve })
            const entered = new Promise<void>(resolve => { started = resolve })
            ;(apiStorage as any).loadMiningSession = async () => ({ boundary: 0, attempts: [] })
            ;(apiStorage as any).saveMiningSession = async () => { started(); await gate }
            await doWiring()
            const requestId = '12345678-1234-1234-1234-123456789abc'
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = webSocketClient.onMessage({ type: 'mining-attempt', data: { requestId, attempt: { id: 'one', startedAt: 1, outcome: 'pending' } } })
            await entered
            const acknowledgedBeforeSave = webSocketClient.sendMock.mock.calls.some(call => call[0] === 'mining-attempt-result')
            release()
            await pending
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(acknowledgedBeforeSave).toBe(false)
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('mining-attempt-result', { requestId })
        })

        test('reports mining storage failures without confirming persistence', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            ;(apiStorage as any).loadMiningSession = async () => ({ boundary: 0, attempts: [] })
            ;(apiStorage as any).saveMiningSession = async () => { throw new Error('storage failed') }
            await doWiring()
            const requestId = '12345678-1234-1234-1234-123456789abc'
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'mining-attempt', data: { requestId, attempt: { id: 'one', startedAt: 1, outcome: 'pending' } } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('mining-attempt-result', { requestId, error: 'storage failed' })
        })

        test('persists finder observations sent by the client', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            let mining: any = { boundary: 0, attempts: [] }
            ;(apiStorage as any).loadMiningSession = async () => mining
            ;(apiStorage as any).saveMiningSession = async (state: any) => { mining = state }
            await doWiring()
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'mining-attempt', data: { requestId: '12345678-1234-1234-1234-123456789abc', attempt: { id: 'one', startedAt: 1, outcome: 'pending' } } })
            await webSocketClient.onMessage({ type: 'mining-attempt', data: { requestId: '12345678-1234-1234-1234-123456789abc', attempt: { id: 'one', startedAt: 1, outcome: 'found' } } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(mining.attempts).toEqual([{ id: 'one', startedAt: 1, outcome: 'found' }])
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('mining-attempt-result', { requestId: '12345678-1234-1234-1234-123456789abc' })
        })

        test('acknowledges a correlated overlay update only after persistence completes', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const requestId = '12345678-1234-1234-1234-123456789abc'
            const overlay = { definitionId: 'one', state: {}, backgroundType: 0 }
            apiStorage.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One', author: '', lastModified: 0 } }, view: [], trashLayouts: {} })
            ;(apiStorage as any).loadOverlay = jest.fn().mockResolvedValue(overlay)
            let release!: () => void, started!: () => void
            const gate = new Promise<void>(resolve => { release = resolve })
            const entered = new Promise<void>(resolve => { started = resolve })
            ;(apiStorage as any).saveOverlay = jest.fn(async () => { started(); await gate })
            await doWiring()
            await webSocketClient.onMessage({ type: 'used-layouts', data: ['one'] })
            // ============================================================================
            // ACT
            // ============================================================================
            const update = webSocketClient.onMessage({ type: 'change-state', data: { directRequestId: requestId, layoutId: 'one', overlayId: 'first', key: 'mode', value: 'mine' } })
            await entered
            const earlyAck = webSocketClient.sendMock.mock.calls.some(call => call[0] === 'overlay-state-result')
            release()
            await update
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(earlyAck).toBe(false)
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('overlay-state-result', { requestId })
            const calls = webSocketClient.sendMock.mock.calls
            const marker = calls.findIndex(call => call[0] === 'stream' && call[1]?.__overlayStatePublication?.requestId === requestId)
            const result = calls.findIndex(call => call[0] === 'overlay-state-result' && call[1]?.requestId === requestId)
            expect(marker).toBeGreaterThanOrEqual(0)
            expect(result).toBeGreaterThan(marker)
        })

        test('advertises state acknowledgement capability when the client identifies itself', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            await doWiring()
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'version', data: 'test' })
            await webSocketClient.onStateChanged({ code: WebSocketStateCode.connected, message: 'connected' })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('overlay-state-capabilities', { capabilities: ['overlay-state-ack-v1'] })
            expect(webSocketClient.sendMock.mock.calls.filter(call => call[0] === 'overlay-state-capabilities')).toHaveLength(2)
        })

        test('does not confirm a state update across a relay connection change', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const requestId = '12345678-1234-1234-1234-123456789abc'
            apiStorage.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One', author: '', lastModified: 0 } }, view: [], trashLayouts: {} })
            ;(apiStorage as any).loadOverlay = jest.fn().mockResolvedValue({ definitionId: 'one', state: {}, backgroundType: 0 })
            let release!: () => void, started!: () => void
            const gate = new Promise<void>(resolve => { release = resolve })
            const entered = new Promise<void>(resolve => { started = resolve })
            ;(apiStorage as any).saveOverlay = jest.fn(async () => { started(); await gate })
            await doWiring()
            await webSocketClient.onMessage({ type: 'used-layouts', data: ['one'] })
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = webSocketClient.onMessage({ type: 'change-state', data: { directRequestId: requestId, layoutId: 'one', overlayId: 'first', key: 'mode', value: 'mine' } })
            await entered
            await webSocketClient.onStateChanged({ code: WebSocketStateCode.disconnected, message: 'disconnected' })
            release()
            await pending
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(webSocketClient.sendMock).not.toHaveBeenCalledWith('overlay-state-result', { requestId })
            expect(webSocketClient.sendMock).not.toHaveBeenCalledWith('stream', { __overlayStatePublication: { requestId } })
        })

        test('emits a marker before acknowledgement even for an unchanged edit state', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const first = '12345678-1234-1234-1234-123456789abc', second = '87654321-4321-4321-4321-cba987654321'
            apiStorage.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One', author: '', lastModified: 0 } }, view: [], trashLayouts: {} })
            ;(apiStorage as any).loadOverlay = jest.fn().mockResolvedValue({ definitionId: 'one', state: {}, backgroundType: 0 })
            ;(apiStorage as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
            await doWiring()
            await webSocketClient.onMessage({ type: 'used-layouts', data: ['one'] })
            const action = { layoutId: 'one', overlayId: 'first', key: 'mode', value: 'mine' }
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'change-state', data: { ...action, directRequestId: first } })
            await webSocketClient.onMessage({ type: 'change-state', data: { ...action, directRequestId: second } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            const calls = webSocketClient.sendMock.mock.calls
            const marker = calls.findIndex(call => call[0] === 'stream' && call[1]?.__overlayStatePublication?.requestId === second)
            const ack = calls.findIndex(call => call[0] === 'overlay-state-result' && call[1]?.requestId === second)
            expect(marker).toBeGreaterThanOrEqual(0)
            expect(ack).toBeGreaterThan(marker)
        })

        test('returns correlated persistence errors without sending a legacy error', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const requestId = '12345678-1234-1234-1234-123456789abc'
            apiStorage.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One', author: '', lastModified: 0 } }, view: [], trashLayouts: {} })
            ;(apiStorage as any).loadOverlay = jest.fn().mockResolvedValue({ definitionId: 'one', state: {}, backgroundType: 0 })
            ;(apiStorage as any).saveOverlay = jest.fn().mockRejectedValue(new Error('storage unavailable'))
            await doWiring()
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'change-state', data: { directRequestId: requestId, layoutId: 'one', overlayId: 'first', key: 'mode', value: 'mine' } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('overlay-state-result', { requestId, error: 'storage unavailable' })
            expect(webSocketClient.sendMock).not.toHaveBeenCalledWith('layout-action-error', expect.anything())
        })

        test('does not acknowledge a state whose overlay was not published', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const requestId = '12345678-1234-1234-1234-123456789abc'
            apiStorage.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One', author: '', lastModified: 0 } }, view: [], trashLayouts: {} })
            ;(apiStorage as any).loadOverlay = jest.fn().mockResolvedValue({ definitionId: 'one', state: {}, backgroundType: 0 })
            ;(apiStorage as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
            await doWiring()
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'change-state', data: { directRequestId: requestId, layoutId: 'one', overlayId: 'first', key: 'mode', value: 'mine' } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(webSocketClient.sendMock).not.toHaveBeenCalledWith('overlay-state-result', { requestId })
            expect(webSocketClient.sendMock).not.toHaveBeenCalledWith('stream', { __overlayStatePublication: { requestId } })
        })

        test('does not acknowledge a correlated state request without an overlay', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const requestId = '12345678-1234-1234-1234-123456789abc'
            await doWiring()
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'change-state', data: { directRequestId: requestId, layoutId: 'one', key: 'mode', value: 'mine' } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('overlay-state-result', { requestId, error: 'Overlay state is unavailable' })
        })

        test('preserves legacy handling when a correlation ID is invalid', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            apiStorage.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One', author: '', lastModified: 0 } }, view: [], trashLayouts: {} })
            ;(apiStorage as any).loadOverlay = jest.fn().mockResolvedValue({ definitionId: 'one', state: {}, backgroundType: 0 })
            ;(apiStorage as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
            await doWiring()
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'change-state', data: { directRequestId: 'invalid', layoutId: 'one', overlayId: 'first', key: 'mode', value: 'mine' } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(webSocketClient.sendMock).not.toHaveBeenCalledWith('overlay-state-result', expect.anything())
            expect((apiStorage as any).saveOverlay).toHaveBeenCalled()
        })
        test('finishes a state update before remembering the overlay when messages overlap', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const requestId = '12345678-1234-1234-1234-123456789abc'
            const originalClone = globalThis.structuredClone
            globalThis.structuredClone = ((value: any) => JSON.parse(JSON.stringify(value))) as typeof structuredClone
            const overlays: Record<string, any> = {}
            apiStorage.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One', author: '', lastModified: 0 } }, view: [], trashLayouts: {} })
            ;(apiStorage as any).loadOverlay = jest.fn(async (id: string) => overlays[id])
            ;(apiStorage as any).saveOverlay = jest.fn(async (id: string, overlay: any) => { overlays[id] = structuredClone(overlay) })
            await doWiring()
            await webSocketClient.onMessage({ type: 'register-overlay', data: { layoutId: 'one', overlayId: 'first' } })
            // ============================================================================
            // ACT
            // ============================================================================
            const update = webSocketClient.onMessage({ type: 'change-state', data: { layoutId: 'one', overlayId: 'first', key: 'mode', value: 'mine' } })
            const remember = webSocketClient.onMessage({ type: 'remember-overlay', data: { requestId, layoutId: 'one', overlayId: 'first', snapshotId: requestId } })
            await Promise.all([update, remember])
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(overlays[`remembered:one:${requestId}`].state).toEqual({ mode: 'mine' })
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('overlay-instance-result', { requestId })
            globalThis.structuredClone = originalClone
        })
        test('acknowledges overlay initialization failures', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const requestId = '12345678-1234-1234-1234-123456789abc'
            apiStorage.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One', author: '', lastModified: 0 } }, view: [], trashLayouts: {} })
            ;(apiStorage as any).loadOverlay = jest.fn().mockResolvedValue(undefined)
            ;(apiStorage as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
            await doWiring()
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'initialize-overlay', data: { requestId, layoutId: 'one', overlayId: 'new', sourceOverlayId: 'missing' } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('overlay-instance-result', { requestId, error: 'Source overlay is unavailable' })
        })
        test('reports an overlay persistence failure to the client', async () => {
            // ARRANGE
            apiStorage.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One', author: '', lastModified: 0 } }, view: [], trashLayouts: {} })
            ;(apiStorage as any).saveOverlay = jest.fn().mockRejectedValue(new Error('storage unavailable'))
            await doWiring()
            // ACT
            await webSocketClient.onMessage({ type: 'change-state', data: { layoutId: 'one', overlayId: 'first', key: 'mode', value: 'mine' } })
            // ASSERT
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('layout-action-error', { error: 'storage unavailable' })
        })
        test('routes extension-connected overlay state separately for the same definition', async () => {
            // ARRANGE
            const stream: any = { layouts: { one: { name: 'One', author: '', lastModified: 0, backgroundType: 0 } }, overlayInstances: {}, view: [], trashLayouts: {} }
            apiStorage.loadStreamMock.mockResolvedValue(stream)
            const save = jest.fn(async (id: string, overlay: any) => { stream.overlayInstances[id] = overlay })
            ;(apiStorage as any).saveOverlay = save
            await doWiring()
            // ACT
            await webSocketClient.onMessage({ type: 'register-overlay', data: { layoutId: 'one', overlayId: 'first' } })
            await webSocketClient.onMessage({ type: 'register-overlay', data: { layoutId: 'one', overlayId: 'second' } })
            await webSocketClient.onMessage({ type: 'change-state', data: { layoutId: 'one', overlayId: 'first', key: 'mode', value: 'mine' } })
            // ASSERT
            expect(stream.overlayInstances.first.state).toEqual({ mode: 'mine' })
            expect(stream.overlayInstances.second.state).toEqual({})
        })

        test('routes an overlay state update only to its requested layout', async () => {
            // ARRANGE
            const layouts = {
                one: { name: 'One', author: '', lastModified: 0, backgroundType: 0, state: { mode: 'one' } },
                two: { name: 'Two', author: '', lastModified: 0, backgroundType: 0, state: { mode: 'two' } },
            }
            apiStorage.loadStreamMock.mockResolvedValue({ layouts, view: [], trashLayouts: {} })
            const save = jest.spyOn(apiStorage, 'saveLayoutState').mockResolvedValue()
            await doWiring()
            // ACT
            await webSocketClient.onMessage({ type: 'change-state', data: { layoutId: 'one', key: 'mode', value: 'updated' } })
            // ASSERT
            expect(save).not.toHaveBeenCalled()
            expect(layouts.one.state.mode).toBe('updated')
            expect(layouts.two.state.mode).toBe('two')
        })

        test('acknowledges Hunter item actions and reports storage failures', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const save = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('storage unavailable'))
            ;(apiStorage as any).saveHunterInclusion = save
            await doWiring()
            const requestId = '12345678-1234-1234-1234-123456789abc'
            const action = { type: 'exclude', name: 'Loot' }
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'hunter-item-action', data: { requestId, action } })
            await webSocketClient.onMessage({ type: 'hunter-item-action', data: { requestId, action } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(save).toHaveBeenCalledWith('Loot', false)
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('hunter-item-action-result', { requestId })
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('hunter-item-action-result', { requestId, error: 'storage unavailable' })
            expect(viewPort.sendMock).toHaveBeenCalledWith(MSG_NAME_ACTION_VIEW, { action: `hunter-item-action:${JSON.stringify(action)}` })
        })

        test('validates and saves Crafter markup through shared item state', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const save = jest.fn().mockResolvedValue(undefined)
            ;(apiStorage as any).saveHunterMarkup = save
            await doWiring()
            const requestId = '12345678-1234-1234-1234-123456789abc'
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'hunter-item-action', data: { requestId, action: { type: 'crafter-markup', name: 'Ore', value: ' 125 ', unit: '%' } } })
            await webSocketClient.onMessage({ type: 'hunter-item-action', data: { requestId, action: { type: 'crafter-markup', name: 'Ore', value: '-1', unit: '%' } } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(save).toHaveBeenCalledTimes(1)
            expect(save).toHaveBeenCalledWith('Ore', '125', '%')
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('hunter-item-action-result', { requestId, error: 'Enter a non-negative markup.' })
        })

        test('acknowledges a persisted refined markup and notifies open views', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const save = jest.fn().mockResolvedValue(undefined)
            ;(apiStorage as any).saveRefinedMarkup = save
            await doWiring()
            const requestId = '12345678-1234-1234-1234-123456789abc'
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'refined-markup', data: { requestId, name: 'Force Nexus', value: '120', unit: '%' } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(save).toHaveBeenCalledWith('Force Nexus', '120', '%')
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('refined-markup-result', { requestId })
            expect(viewPort.sendMock).toHaveBeenCalledWith(MSG_NAME_ACTION_VIEW, { action: 'refined-markup:{"name":"Force Nexus","value":"120","unit":"%"}' })
        })

        test('acknowledges a refined markup backend failure to the Windows client', async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const save = jest.fn().mockRejectedValue(new Error('storage unavailable'))
            ;(apiStorage as any).saveRefinedMarkup = save
            await doWiring()
            const requestId = '12345678-1234-1234-1234-123456789abc'
            // ============================================================================
            // ACT
            // ============================================================================
            await webSocketClient.onMessage({ type: 'refined-markup', data: { requestId, name: 'Force Nexus', value: '120', unit: '%' } })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(save).toHaveBeenCalledWith('Force Nexus', '120', '%')
            expect(webSocketClient.sendMock).toHaveBeenCalledWith('refined-markup-result', { requestId, error: 'storage unavailable' })
        })

        test('when dispatch is received it is dispatched', async () => {
            await doWiring()
            await webSocketClient.onMessage({ type: 'dispatch', data: 'test' })

            expect(viewPort.sendMock.mock.calls.length).toBe(1)
            expect(viewPort.sendMock.mock.calls[0].length).toBe(2)
            expect(viewPort.sendMock.mock.calls[0][0]).toBe(MSG_NAME_ACTION_VIEW)
            expect(viewPort.sendMock.mock.calls[0][1]).toEqual({ action: 'test' })
        })
    })
})

describe('partial', () => {
    test('when request items expect on change', async () => {
        const onChange = jest.fn()
        const viewState = new ViewStateManager(undefined!, undefined!, undefined!, undefined!, undefined!, undefined!)
        viewState.onChange = onChange

        const contentTabManager = new ContentTabManager(new MockPortManager(), () => Promise.resolve(false))
        const refreshManager = new RefreshManager(undefined!, undefined!, undefined!, undefined!, undefined!, undefined!)
        await refreshManager.setContentTab(contentTabManager)
        refreshManager.subscribeOnChanged((status) => viewState.setStatus(status))
        await refreshManager.manualRefresh()

        expect(onChange.mock.calls.length).toBe(1)
    })
})
