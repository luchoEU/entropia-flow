import { MiningSessionTracker } from '../stream/miningSession'
import { HunterSessionReset, selectInventorySessionStart } from '../stream/hunterSessionReset'
import { CraftingTracker } from '../stream/craftingTracker'
import { markItemActionTiming, type ItemActionTiming } from '../stream/itemActionTiming'
import { itemActionError } from '../stream/traderFavorites'
import { OverlayCommandQueue } from '../stream/overlayCommandQueue'
import IActionManager from '../chrome/IActionManager'
import IAlarmManager from '../chrome/IAlarmManager'
import IMessagesHub from '../chrome/IMessagesHub'
import { PortManagerFactory } from '../chrome/IPort'
import IStorageArea from '../chrome/IStorageArea'
import ITabManager from '../chrome/ITab'
import {
    MSG_NAME_NEW_INVENTORY,
    MSG_NAME_OPEN_VIEW,
    MSG_NAME_REGISTER_CONTENT,
    MSG_NAME_REGISTER_VIEW,
    MSG_NAME_REQUEST_NEW,
    MSG_NAME_REQUEST_BLUEPRINT_LIST,
    MSG_NAME_REQUEST_SET_LAST,
    PORT_NAME_BACK_CONTENT,
    PORT_NAME_BACK_VIEW,
    STORAGE_TAB_CONTENTS,
    STORAGE_TAB_VIEWS,
    STORAGE_VIEW_ITEMS,
    STORAGE_VIEW_LAST,
    MSG_NAME_SET_WEB_SOCKET_URL,
    MSG_NAME_LOADING,
    MSG_NAME_REMAINING_SECONDS,
    MSG_NAME_STORAGE_CHANGED,
    MSG_NAME_SET_SHOWING_LAYOUT_ID,
    MSG_NAME_SET_SHOWING_MODULE_ID,
    MSG_NAME_MONITORING_CHANGED,
    MSG_NAME_REQUEST_CHANGE_MONITORING,
    MSG_NAME_RETRY_WEB_SOCKET,
    MSG_NAME_CHANGE_LAYOUT_STATE,
    MSG_NAME_RESTORE_GAME_LOG,
    MSG_NAME_STREAM_ACTION_RESULT,
    MSG_NAME_TRADER_FAVORITE,
    MSG_NAME_TRADER_ACTION,
    HTML_VIEW,
} from '../common/const'
import ContentTabManager from './content/contentTab'
import InventoryManager from './inventory/inventory'
import InventoryStorage from './inventory/inventoryStorage'
import TabStorage from './tabStorage'
import ViewTabManager from './view/viewTab'
import ViewStateManager from './view/viewState'
import AlarmSettings from './settings/alarmSettings'
import ViewSettings from './settings/viewSettings'
import { getBackgroundSettings } from './settings/featureSettings'
import IWebSocketClient, { WebSocketStateCode } from './client/webSocketInterface'
import RefreshManager from './content/refreshManager'
import GameLogHistory from './client/gameLogHistory'
import GameLogParser from './client/gameLogParser'
import GameLogStorage from './client/gameLogStorage'
import INotificationManager from '../chrome/INotificationManager'
import { decodeHTML } from '../common/html'
import { IApiStorage, StreamDataBuilder } from './client/streamDataBuilder'
import { Role, ROLES } from '../view/application/state/role'
import { LastDeltaVariablesBuilder } from './inventory/lastDeltaVariablesBuilder'
import { InventoryVariablesBuilder } from './inventory/inventoryVariablesBuilder'
import { StatusVariablesBuilder } from './content/statusVariablesBuilder'
import { BackgroundVariablesBuilder } from '../stream/backgroundVariablesBuilder'
import { LayoutVariablesBuilder } from './client/layoutVariablesBuilder'
import { GameLogVariablesBuilder } from './client/gameLogVariablesBuilder'

async function wiring(
    messages: IMessagesHub,
    notifications: INotificationManager,
    refreshItemAjaxAlarm: IAlarmManager,
    refreshItemFrozenAlarm: IAlarmManager,
    refreshItemSleepAlarm: IAlarmManager,
    refreshItemDeadAlarm: IAlarmManager,
    refreshItemTickAlarm: IAlarmManager,
    tabs: ITabManager,
    actions: IActionManager,
    webSocketClient: IWebSocketClient,
    portManagerFactory: PortManagerFactory,
    inventoryStorageArea: IStorageArea,
    gameLogStorageArea: IStorageArea,
    tabStorageArea: IStorageArea,
    settingsStorageArea: IStorageArea,
    apiStorage: IApiStorage,
    isUnfreezeTabEnabled: () => Promise<boolean>,
    getLogoUrl: (darkBackground: boolean) => string,
    loadBlueprintListAtStart: boolean,
    definitionReset: Promise<void> = Promise.resolve()) {

    // MV3 service workers must register event listeners before the first await.
    // Hold an early click until the view manager and its port handlers are ready.
    let resolveViewReady: (manager: ViewTabManager) => void
    const viewReady = new Promise<ViewTabManager>(resolve => { resolveViewReady = resolve })
    actions.clickListen(() => {
        void Promise.race([viewReady, definitionReset.then(() => new Promise<ViewTabManager>(() => {}), () => undefined)])
            .then(manager => manager ? manager.createOrOpenView() : tabs.create(HTML_VIEW))
    })

    // storage
    const inventoryStorage = new InventoryStorage(inventoryStorageArea)
    const gameLogStorage = new GameLogStorage(gameLogStorageArea)
    const contentListStorage = new TabStorage(tabStorageArea, STORAGE_TAB_CONTENTS)
    const viewListStorage = new TabStorage(tabStorageArea, STORAGE_TAB_VIEWS)

    // settings
    const alarmSettings = new AlarmSettings(settingsStorageArea)
    const viewSettings = new ViewSettings(settingsStorageArea)

    // port manager
    const contentPortManager = portManagerFactory(contentListStorage, messages, tabs, PORT_NAME_BACK_CONTENT)
    const viewPortManager = portManagerFactory(viewListStorage, messages, tabs, PORT_NAME_BACK_VIEW)
    messages.listen({
        [MSG_NAME_REGISTER_CONTENT]: { handle: async (tabId, title) => { await viewReady; await contentPortManager.handle(tabId, title) } },
        [MSG_NAME_REGISTER_VIEW]: { handle: async (tabId, title) => { await viewReady; await viewPortManager.handle(tabId, title) } }
    })

    await definitionReset

    // game log
    const gameLogParser = new GameLogParser()
    const gameLogHistory = new GameLogHistory()
    const craftingTracker = apiStorage.loadCraftingSession && apiStorage.saveCraftingSession && apiStorage.loadCrafterState ? new CraftingTracker({
        loadCraftingSession: () => apiStorage.loadCraftingSession!(), saveCraftingSession: state => apiStorage.saveCraftingSession!(state),
        loadCrafterState: () => apiStorage.loadCrafterState!(), loadItems: () => apiStorage.loadItems(), loadLast: () => apiStorage.loadLast(),
    }) : undefined

    const miningTracker = apiStorage.loadMiningSession && apiStorage.saveMiningSession ? new MiningSessionTracker(() => apiStorage.loadMiningSession!(), state => apiStorage.saveMiningSession!(state)) : undefined

    // stream
    const streamDataBuilder = new StreamDataBuilder(apiStorage)
    // The Hunter dashboard consumes this layout even without an overlay.
    streamDataBuilder.setAdditionalLayouts(['entropiaflow.hunt'])
    streamDataBuilder.setIncludePreviewLayouts(true)

    // roles & favorites for client menu
    streamDataBuilder.setRoles(ROLES.filter(r => r !== Role.ADVANCED))
    await streamDataBuilder.loadFavorites()

    // state
    const refreshManager = new RefreshManager(refreshItemAjaxAlarm, refreshItemFrozenAlarm, refreshItemSleepAlarm, refreshItemDeadAlarm, refreshItemTickAlarm, alarmSettings)
    const inventoryManager = new InventoryManager(inventoryStorage)
    const viewStateManager = new ViewStateManager(refreshManager, viewSettings, inventoryManager, gameLogHistory, webSocketClient, streamDataBuilder)
    const hunterSession = new HunterSessionReset({
        latest: async () => ([...await inventoryManager.getList()].reverse().find(entry => entry.log === undefined && Array.isArray(entry.itemlist))?.meta.date ?? 0),
        baseline: () => viewSettings.getLast(), setBaseline: value => viewSettings.setLast(value),
        log: () => gameLogHistory.getGameLog(), setLog: value => gameLogHistory.setGameLog(value), clearLog: () => gameLogHistory.clearSession(),
        last: () => apiStorage.loadLast(), setLast: value => { if (!apiStorage.saveHunterSessionLast) throw new Error('Session storage is unavailable'); return apiStorage.saveHunterSessionLast(value) },
        refresh: async () => { await streamDataBuilder.updateState(STORAGE_VIEW_LAST) },
    })
    const selectSessionStart = (value: unknown) => selectInventorySessionStart(value, () => inventoryManager.getList(), timestamp => viewSettings.setLast(timestamp), async () => { await streamDataBuilder.updateState(STORAGE_VIEW_LAST); await viewStateManager.reload() })

    // stream
    const lastDeltaBuilder = new LastDeltaVariablesBuilder(viewSettings, inventoryManager)
    const inventoryBuilder = new InventoryVariablesBuilder(inventoryManager, viewSettings)
    const statusBuilder = new StatusVariablesBuilder(refreshManager, inventoryManager)
    const backgroundBuilder = new BackgroundVariablesBuilder(getLogoUrl, true)
    const layoutBuilder = new LayoutVariablesBuilder()
    const gameLogBuilder = new GameLogVariablesBuilder(gameLogHistory)

    // tabs
    const contentTabManager = new ContentTabManager(contentPortManager, isUnfreezeTabEnabled)
    const viewTabManager = new ViewTabManager(viewPortManager, viewStateManager, tabs, loadBlueprintListAtStart)

    // links
    contentPortManager.onConnect = (port) => contentTabManager.onConnect(port)
    contentPortManager.onDisconnect = (port) => contentTabManager.onDisconnect(port)
    viewPortManager.onConnect = (port) => viewTabManager.onConnect(port)
    viewPortManager.onDisconnect = (port) => viewTabManager.onDisconnect(port)
    refreshManager.subscribeOnChanged((status) => viewStateManager.setStatus(status))
    refreshManager.onInventory = async (inventory) => {
        const keepDate = await viewSettings.getLast()
        const list = await inventoryManager.onNew(inventory, keepDate)
        await viewSettings.setLastIfEqual(list)
        await viewStateManager.setList(list)
    }
    await refreshManager.setContentTab(contentTabManager)
    const overlayCommandQueue = new OverlayCommandQueue()
    let relayGeneration = 0
    const advertiseOverlayStateCapability = () => webSocketClient.send('overlay-state-capabilities', { capabilities: ['overlay-state-ack-v1'] })
    const handleClientMessage = async (msg: any) => {
        switch (msg.type) {
            case "desktop-paths":
                backgroundBuilder.setDesktopPaths(msg.data)
                break;
            case "client-layout-platform":
                streamDataBuilder.setClientLayoutPlatform(msg.data)
                break;
            case "version":
                viewStateManager.setClientVersion(msg.data)
                await advertiseOverlayStateCapability()
                break;
            case "log":
                const dataUnescaped = decodeHTML(msg.data) // it is saved escaped in log, i.e &apos;
                await gameLogParser.onMessage(dataUnescaped)
                await refreshManager.onLogMessageReceived()
                break;
            case "hunter-item-action": {
                const { requestId, action } = msg.data ?? {}
                if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break
                try {
                    if (typeof action?.type === 'string' && (action.type === 'markup' || action.type.startsWith('crafter-'))) try { await craftingTracker?.observe(gameLogHistory.getGameLog().kills) } catch { /* The tracking error is visible in Crafting. */ }
                    markItemActionTiming(action?.timing, 'queue-start')
                    if (action?.type === 'inventory-session-start') { await selectSessionStart(action.value)
                    } else if (action?.type === 'session-reset') {
                        const owner = String(action.name ?? '')
                        await hunterSession.reset(owner)
                        try { await miningTracker?.reset(Date.now(), await viewSettings.getLast()) }
                        catch (error) {
                            try { await hunterSession.undo(owner) }
                            catch (rollback) { throw new Error(`Mining session reset failed: ${String(error)}; restoring the shared session failed: ${String(rollback)}`) }
                            throw error
                        }
                    } else if (action?.type === 'session-undo') { await hunterSession.undo(String(action.name ?? '')); await miningTracker?.invalidate()
                    } else if (action?.type === 'markup') {
                        if (!apiStorage.saveHunterMarkup) throw new Error('Markup saving is unavailable')
                        await apiStorage.saveHunterMarkup(action.name, action.value, action.unit)
                        await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS)
                    } else if (action?.type === 'include' || action?.type === 'exclude') {
                        if (!apiStorage.saveHunterInclusion) throw new Error('Inclusion is unavailable')
                        await apiStorage.saveHunterInclusion(action.name, action.type === 'include')
                        await streamDataBuilder.updateState(STORAGE_VIEW_LAST)
                    } else if (action?.type === 'favorite' || action?.type === 'unfavorite') {
                        if (!apiStorage.saveTraderFavorite) throw new Error('Item favorites are unavailable')
                        await apiStorage.saveTraderFavorite(action.name, action.type === 'favorite')
                        await streamDataBuilder.updateState('jotai-v1-inventory-availableCriteria')
                    } else if (action?.type === 'crafter-markup') {
                        if (!apiStorage.saveHunterMarkup) throw new Error('Markup saving is unavailable')
                        if (typeof action.value !== 'string' || (action.value.trim() && (!Number.isFinite(Number(action.value)) || Number(action.value) < 0))) throw new Error('Enter a non-negative markup.')
                        await apiStorage.saveHunterMarkup(action.name, action.value.trim(), action.unit)
                        await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS)
                    } else if (action?.type === 'crafter-material-load') {
                        if (!apiStorage.loadCrafterMaterial || (action.unit !== 'item' && action.unit !== 'rawMaterials' && action.unit !== 'usage')) throw new Error('Material loading is unavailable')
                        try { await apiStorage.loadCrafterMaterial(action.name, action.unit) } finally { await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS) }
                    } else if (action?.type === 'crafter-item-override' || action?.type === 'crafter-item-reset') {
                        if (!apiStorage.saveCrafterItemAction) throw new Error('Item editing is unavailable')
                        await apiStorage.saveCrafterItemAction(action)
                        await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS)
                    } else if (typeof action?.type === 'string' && action.type.startsWith('crafter-')) {
                        if (!apiStorage.saveCrafterAction) throw new Error('Crafter actions are unavailable')
                        try { await apiStorage.saveCrafterAction(action) } finally {
                            await streamDataBuilder.updateState(action.type === 'crafter-catalog-refresh' ? 'craft-webData' : action.type.startsWith('crafter-recipe-') || action.type === 'crafter-queue-set' ? 'craft-blueprints' : 'craft-stared')
                            if (action.type === 'crafter-recipe-load') await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS)
                        }
                    } else if (typeof action?.type === 'string' && action.type.startsWith('trader-')) {
                        if (!apiStorage.saveTraderAction) throw new Error('Trader actions are unavailable')
                        await apiStorage.saveTraderAction(action)
                        markItemActionTiming(action.timing, 'refresh-start')
                        await streamDataBuilder.updateState(action.type === 'trader-reserve' || action.type === 'trader-notes' ? STORAGE_VIEW_ITEMS : 'jotai-v1-inventory-filterOptions')
                    } else throw new Error('Invalid Hunter item action')
                    const published = await streamDataBuilder.tick()
                    if (published) markItemActionTiming(action?.timing, 'publication')
                    if (action.type !== 'crafter-queue-set') await viewTabManager.sendDispatch(`hunter-item-action:${JSON.stringify(action)}`)
                    const hidden = action?.type === 'trader-refresh' && typeof action.name === 'string' && apiStorage.loadTraderState ? (await apiStorage.loadTraderState())?.hidden?.name?.includes(action.name) : undefined
                    await webSocketClient.send('hunter-item-action-result', { requestId, ...(typeof hidden === 'boolean' ? { hidden } : {}) })
                } catch (error) {
                    markItemActionTiming(action?.timing, 'failed')
                    if (typeof action?.type === 'string' && action.type.startsWith('crafter-')) { await streamDataBuilder.tick(); if (action.type === 'crafter-material-load') await viewTabManager.sendDispatch(`hunter-item-action:${JSON.stringify(action)}`) }
                    await webSocketClient.send('hunter-item-action-result', { requestId, error: itemActionError(error) })
                }
                break
            }
            case "refined-markup": {
                const { requestId, name, value, unit } = msg.data ?? {}
                if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break
                try {
                    if (!apiStorage.saveRefinedMarkup) throw new Error('Markup saving is unavailable')
                    await apiStorage.saveRefinedMarkup(name, value, unit)
                    await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS)
                    await streamDataBuilder.tick()
                    await viewTabManager.sendDispatch(`refined-markup:${JSON.stringify({ name, value, unit })}`)
                    await webSocketClient.send('refined-markup-result', { requestId })
                } catch (error) {
                    await webSocketClient.send('refined-markup-result', { requestId, error: error instanceof Error ? error.message : String(error) })
                }
                break
            }
            case "dispatch":
                await viewTabManager.sendDispatch(msg.data)
                break;
            case "change-state": {
                const directRequestId = msg.data?.directRequestId
                const correlated = typeof directRequestId === 'string' && /^[a-f0-9-]{36}$/i.test(directRequestId)
                const requestGeneration = relayGeneration
                let failure: string | undefined
                let failed = false
                try {
                    const { key, value, layoutId, overlayId, localOnly } = msg.data
                    if (correlated && (typeof overlayId !== 'string' || !overlayId || typeof layoutId !== 'string' || !layoutId)) throw new Error('Overlay state is unavailable')
                    if (typeof overlayId === 'string' && typeof layoutId === 'string') {
                        await streamDataBuilder.registerOverlay(overlayId, layoutId)
                        await streamDataBuilder.changeOverlayState(overlayId, key, value, undefined, false, localOnly === true)
                    } else await streamDataBuilder.changeState(key, value, layoutId)
                    const selected = typeof key === 'string' ? key === 'crafterSelected' ? value : undefined : key?.crafterSelected
                    if (layoutId === 'entropiaflow.crafter' && typeof selected === 'string' && selected) try { await craftingTracker?.select(selected, gameLogHistory.getGameLog().kills) } catch { /* Blueprint navigation remains available. */ }
                    const screen = typeof key === 'string' ? key === 'craftingScreenReading' ? value : undefined : key?.craftingScreenReading
                    if (layoutId === 'entropiaflow.crafting' && screen && typeof screen === 'object' && craftingTracker) {
                        const name = await craftingTracker.acceptScreen(screen, gameLogHistory.getGameLog().kills)
                        await streamDataBuilder.selectDetectedBlueprint(name)
                    }
                } catch (error) {
                    failed = true
                    failure = (error instanceof Error ? error.message : String(error)) || 'Overlay state update failed'
                }
                if (correlated && !failed && msg.data?.localOnly !== true) {
                    try {
                        await streamDataBuilder.publishThroughCurrentRevision()
                        if (relayGeneration !== requestGeneration) return
                        if (!streamDataBuilder.hasPublishedOverlay(msg.data.overlayId, msg.data.layoutId)) return
                        await webSocketClient.send('stream', { __overlayStatePublication: { requestId: directRequestId } })
                        if (relayGeneration !== requestGeneration) return
                    } catch {
                        // Persistence may have succeeded. Let the caller report an unknown outcome.
                        return
                    }
                }
                if (correlated && relayGeneration === requestGeneration) await webSocketClient.send('overlay-state-result', { requestId: directRequestId, ...(failed ? { error: failure } : {}) })
                else if (failed) await webSocketClient.send('layout-action-error', { error: failure })
                break;
            }
            case "register-overlay":
                if (typeof msg.data?.overlayId === 'string' && typeof msg.data?.layoutId === 'string') await streamDataBuilder.registerOverlay(msg.data.overlayId, msg.data.layoutId)
                break;
            case "initialize-overlay":
            case "remember-overlay": {
                const { requestId, overlayId, layoutId, sourceOverlayId, snapshotId } = msg.data ?? {}
                if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break
                try {
                    if (typeof overlayId !== 'string' || typeof layoutId !== 'string' || (sourceOverlayId !== undefined && typeof sourceOverlayId !== 'string') || (snapshotId !== undefined && (typeof snapshotId !== 'string' || !/^[a-f0-9-]{36}$/.test(snapshotId))) || (msg.type === 'remember-overlay' && !snapshotId)) throw new Error('Invalid overlay request')
                    if (msg.type === 'initialize-overlay') await streamDataBuilder.initializeOverlay(overlayId, layoutId, sourceOverlayId, snapshotId)
                    else await streamDataBuilder.rememberOverlay(overlayId, layoutId, snapshotId)
                    await webSocketClient.send('overlay-instance-result', { requestId })
                } catch (error) {
                    await webSocketClient.send('overlay-instance-result', { requestId, error: error instanceof Error ? error.message : String(error) })
                }
                break
            }
            case "unregister-overlay":
                if (typeof msg.data?.overlayId === 'string') streamDataBuilder.unregisterOverlay(msg.data.overlayId)
                break;
            case "mining-attempt": {
                const { requestId, attempt } = msg.data ?? {}
                if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) break
                try {
                    if (!miningTracker) throw new Error('Mining tracking is unavailable')
                    await miningTracker.record(attempt)
                } catch (error) {
                    await webSocketClient.send('mining-attempt-result', { requestId, error: error instanceof Error ? error.message : String(error) })
                    break
                }
                await webSocketClient.send('mining-attempt-result', { requestId })
                streamDataBuilder.requestRefresh()
                await streamDataBuilder.tick()
                break
            }
            case "used-layouts":
                streamDataBuilder.setUsedLayouts(msg.data)
                break;
            case "toggle-favorite": {
                const { role, layoutId } = msg.data
                await streamDataBuilder.toggleFavorite(role, layoutId)
                break;
            }
            case "next-background": {
                const { layoutId } = msg.data
                await streamDataBuilder.nextBackground(layoutId, await getBackgroundSettings())
                await viewStateManager.reload()
                break;
            }
            case "set-background": {
                try {
                    const { layoutId, overlayId, backgroundType } = msg.data
                    if (typeof overlayId === 'string') {
                        await streamDataBuilder.registerOverlay(overlayId, layoutId)
                        await streamDataBuilder.setOverlayBackground(overlayId, backgroundType, await getBackgroundSettings())
                    } else await streamDataBuilder.setBackground(layoutId, backgroundType, await getBackgroundSettings())
                    await viewStateManager.reload()
                } catch (error) {
                    await webSocketClient.send('layout-action-error', { error: error instanceof Error ? error.message : String(error) })
                }
                break;
            }
        }
    }
    webSocketClient.onMessage = msg => overlayCommandQueue.run(msg.type, () => handleClientMessage(msg))
    webSocketClient.onStateChanged = async (state) => {
        relayGeneration++
        if (state.code !== WebSocketStateCode.connected) {
            backgroundBuilder.setDesktopPaths(null)
            streamDataBuilder.setClientLayoutPlatform(undefined)
        }
        await viewStateManager.setClientState(state)
        await refreshManager.onWebSocketStateChanged(state.code === WebSocketStateCode.connected)
        await streamDataBuilder.clearClientData(state.code)
        if (state.code === WebSocketStateCode.connected) await advertiseOverlayStateCapability()
    }
    streamDataBuilder.sendClientData = async (data) => {
        await webSocketClient.send('stream', data)
    }
    streamDataBuilder.addBuilder(lastDeltaBuilder)
    streamDataBuilder.addBuilder(inventoryBuilder)
    streamDataBuilder.addBuilder(statusBuilder)
    streamDataBuilder.addBuilder(backgroundBuilder)
    streamDataBuilder.addBuilder(layoutBuilder)
    streamDataBuilder.addBuilder(gameLogBuilder)
    if (craftingTracker) streamDataBuilder.addBuilder(craftingTracker)
    if (miningTracker) streamDataBuilder.addBuilder(miningTracker)
    streamDataBuilder.addTemporalBuilder(gameLogBuilder)
    await streamDataBuilder.updateState(undefined!)
    streamDataBuilder.trustedPlainContext = true
    streamDataBuilder.onDataChanged = async (variables, renderData) => {
        await viewStateManager.setStreamVariablesAndData(variables, renderData)
    }
    let crafterQueueDirty = false, crafterQueuePending = false
    const refreshCrafterQueue = () => {
        crafterQueueDirty = true
        if (crafterQueuePending) return
        crafterQueuePending = true
        void Promise.resolve().then(async () => {
            while (crafterQueueDirty) {
                crafterQueueDirty = false
                await streamDataBuilder.updateState('craft-blueprints')
                await streamDataBuilder.publishThroughCurrentRevision()
            }
        }).catch(error => { crafterQueueDirty = false; console.error('Could not refresh recipe queue', error) }).finally(() => {
            crafterQueuePending = false
            if (crafterQueueDirty) refreshCrafterQueue()
        })
    }
    apiStorage.setCrafterQueueChanged?.(refreshCrafterQueue)
    gameLogParser.onLines = async lines => {
        await gameLogHistory.onLines(lines)
        try { await craftingTracker?.observe(gameLogHistory.getGameLog().kills) } catch { /* Tracking errors are shown by the layout. */ }
    }
    const gameLog = await gameLogStorage.get()
    await gameLogHistory.attachJournal(gameLogStorage.createJournal(), gameLog)
    await craftingTracker?.initialize(gameLogHistory.getGameLog().kills)
    gameLogHistory.subscribeOnChanged(async (gameLog) => {
        try { await craftingTracker?.observe(gameLog.kills) } catch { /* Tracking errors are shown by the layout. */ }
        await gameLogStorage.set(gameLog)
        await viewStateManager.setGameLog(gameLog)
    })
    // start web socket client
    const webSocketUrl = await viewSettings.getWebSocketUrl()
    webSocketClient.start(webSocketUrl)
    
    // notifications
    if (notifications) {
        notifications.onClick = async (notificationId, buttonIndex) => {
            await viewTabManager.createOrOpenView();
            await viewTabManager.sendNotificationClicked(notificationId, buttonIndex);
        }
    }

    // port handlers
    contentPortManager.handlers = {
        [MSG_NAME_NEW_INVENTORY]: async (m) => {
            await refreshManager.handleNewInventory(m.inventory)
        },
        [MSG_NAME_REMAINING_SECONDS]: (m) => refreshManager.handleRemainingSeconds(m.remainingSeconds),
        [MSG_NAME_LOADING]: async (m) => {
            await refreshManager.handleLoading(m.loading)
        },
        [MSG_NAME_MONITORING_CHANGED]: async (m) => {
            await refreshManager.handleMonitoringChanged(m.isMonitoring)
        },
        [MSG_NAME_OPEN_VIEW]: () => viewTabManager.createOrOpenView(),
    }
    viewPortManager.handlers = {
        [MSG_NAME_REQUEST_BLUEPRINT_LIST]: async (_m, sender) => {
            if (sender) await viewTabManager.refreshBlueprintList(sender)
        },
        [MSG_NAME_REQUEST_NEW]: async (m: { tag: any, forced: boolean }) => {
            await refreshManager.manualRefresh(m.tag, m.forced) // manual request by user
        },
        [MSG_NAME_REQUEST_SET_LAST]: async (m: { tag: any, last: number, requestId?: number }) => {
            let previous: { baseline: number, log: any } | undefined
            let miningReset = false
            try {
                if (m.tag?.last) previous = { baseline: await viewSettings.getLast(), log: JSON.parse(JSON.stringify(gameLogHistory.getGameLog())) }
                await viewSettings.setLast(m.last)
                if (m.tag?.last) {
                    await gameLogHistory.clearSession()
                    await miningTracker?.reset(Date.now(), m.last)
                    miningReset = true
                }
                if (m.tag) await inventoryStorage.tag(m.last, m.tag)
                if (m.tag?.last) try { await craftingTracker?.reset([]) } catch { /* A tracking failure must not prevent the shared reset. */ }
                await viewStateManager.reload()
                return m.requestId === undefined ? undefined : { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId }
            } catch (error) {
                if (previous) {
                    try {
                        await viewSettings.setLast(previous.baseline)
                        await gameLogHistory.setGameLog(previous.log)
                        if (miningReset) await miningTracker?.invalidate()
                        await viewStateManager.reload()
                    } catch (rollback) {
                        error = new Error(`Session reset failed: ${String(error)}; restoring the previous session failed: ${String(rollback)}`)
                    }
                }
                if (m.requestId === undefined) throw error
                return { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId, error: error instanceof Error ? error.message : String(error) }
            }
        },
        [MSG_NAME_REQUEST_CHANGE_MONITORING]: async (m: { isMonitoring: boolean }) => {
            await refreshManager.setMonitoring(m.isMonitoring)
        },
        [MSG_NAME_SET_SHOWING_LAYOUT_ID]: async (m: { layoutId: string }) => streamDataBuilder.updateShowingLayoutId(m.layoutId),
        [MSG_NAME_SET_SHOWING_MODULE_ID]: async (m: { moduleId: string }) => streamDataBuilder.updateShowingModuleId(m.moduleId),
        [MSG_NAME_STORAGE_CHANGED]: async (m: { store: string }) => streamDataBuilder.updateState(m.store),
        [MSG_NAME_SET_WEB_SOCKET_URL]: async (m: { url: string}) => {
            // Update the stored WebSocket URL in background settings
            await viewSettings.setWebSocketUrl(m.url)
            // Attempt to reconnect with the new URL
            await webSocketClient.start(m.url)
        },
        [MSG_NAME_RETRY_WEB_SOCKET]: async (m: { url?: string }) => {
            const url = (m.url ?? await viewSettings.getWebSocketUrl()).trim()
            if (m.url !== undefined) await viewSettings.setWebSocketUrl(url)
            await webSocketClient.start(url)
        },
        [MSG_NAME_CHANGE_LAYOUT_STATE]: async (m: { key: string, value: any, layoutId?: string, localOnly?: boolean }) => {
            await streamDataBuilder.changeState(m.key, m.value, m.layoutId, m.localOnly === true)
            if (m.layoutId === 'entropiaflow.crafter' && m.key === 'crafterSelected' && typeof m.value === 'string' && m.value) try { await craftingTracker?.select(m.value, gameLogHistory.getGameLog().kills) } catch { /* Blueprint navigation remains available. */ }
        },
        [MSG_NAME_TRADER_ACTION]: async (m: { action: { type: string, name?: string, value?: string, unit?: string, timing?: ItemActionTiming }, requestId: number }) => {
            try {
                if (m.action.type === 'inventory-session-start') {
                    await selectSessionStart(m.action.value)
                    await streamDataBuilder.tick()
                    return { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId }
                }
                if (m.action.type.startsWith('crafter-')) {
                    try { await craftingTracker?.observe(gameLogHistory.getGameLog().kills) } catch { /* The tracking error is visible in Crafting. */ }
                    const action = m.action
                    const name = action.name ?? ''
                    if (action.type === 'crafter-markup') {
                        if (!apiStorage.saveHunterMarkup) throw new Error('Markup saving is unavailable')
                        if (typeof action.value !== 'string' || (action.value.trim() && (!Number.isFinite(Number(action.value)) || Number(action.value) < 0))) throw new Error('Enter a non-negative markup.')
                        await apiStorage.saveHunterMarkup(name, action.value.trim(), action.unit ?? '')
                        await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS)
                    } else if (action.type === 'crafter-item-override' || action.type === 'crafter-item-reset') {
                        if (!apiStorage.saveCrafterItemAction) throw new Error('Item editing is unavailable')
                        await apiStorage.saveCrafterItemAction({ ...action, name })
                        await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS)
                    } else if (action.type === 'crafter-material-load') {
                        if (!apiStorage.loadCrafterMaterial || (action.unit !== 'item' && action.unit !== 'rawMaterials' && action.unit !== 'usage')) throw new Error('Material loading is unavailable')
                        try { await apiStorage.loadCrafterMaterial(name, action.unit) } finally { await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS) }
                    } else {
                        if (!apiStorage.saveCrafterAction) throw new Error('Crafter actions are unavailable')
                        try { await apiStorage.saveCrafterAction({ ...action, name }) } finally { await streamDataBuilder.updateState(action.type === 'crafter-catalog-refresh' ? 'craft-webData' : action.type.startsWith('crafter-recipe-') || action.type === 'crafter-queue-set' ? 'craft-blueprints' : 'craft-stared'); if (action.type === 'crafter-recipe-load') await streamDataBuilder.updateState(STORAGE_VIEW_ITEMS) }
                    }
                    await streamDataBuilder.tick()
                    if (action.type !== 'crafter-queue-set') await viewTabManager.sendDispatch(`hunter-item-action:${JSON.stringify(action)}`)
                    const recipe = (action.type === 'crafter-recipe-load' || action.type === 'crafter-recipe-ensure') ? (await apiStorage.loadCrafterState?.())?.blueprints?.[name]?.web?.blueprint : undefined
                    return { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId, ...(recipe ? { recipe } : {}) }
                }
                if (!apiStorage.saveTraderAction) throw new Error('Trader actions are unavailable')
                markItemActionTiming(m.action.timing, 'delivery')
                markItemActionTiming(m.action.timing, 'queue-start')
                await apiStorage.saveTraderAction(m.action)
                markItemActionTiming(m.action.timing, 'refresh-start')
                await streamDataBuilder.updateState(m.action.type === 'trader-reserve' || m.action.type === 'trader-notes' ? STORAGE_VIEW_ITEMS : 'jotai-v1-inventory-filterOptions')
                const published = await streamDataBuilder.tick()
                if (published) markItemActionTiming(m.action.timing, 'publication')
                await viewTabManager.sendDispatch(`hunter-item-action:${JSON.stringify(m.action)}`)
                const hidden = m.action.type === 'trader-refresh' && typeof m.action.name === 'string' && apiStorage.loadTraderState ? (await apiStorage.loadTraderState())?.hidden?.name?.includes(m.action.name) : undefined
                return { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId, ...(typeof hidden === 'boolean' ? { hidden } : {}) }
            } catch (error) {
                markItemActionTiming(m.action.timing, 'failed')
                if (m.action.type.startsWith('crafter-')) {
                    try { await streamDataBuilder.tick(); if (m.action.type === 'crafter-material-load') await viewTabManager.sendDispatch(`hunter-item-action:${JSON.stringify(m.action)}`) } catch { /* Preserve the action error. */ }
                }
                return { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId, error: itemActionError(error) }
            }
        },
        [MSG_NAME_TRADER_FAVORITE]: async (m: { name: string, favorite: boolean, requestId: number }) => {
            try {
                if (!apiStorage.saveTraderFavorite) throw new Error('Item favorites are unavailable')
                if (typeof m.favorite !== 'boolean') throw new Error('Invalid favorite action')
                await apiStorage.saveTraderFavorite(m.name, m.favorite)
                await streamDataBuilder.updateState('jotai-v1-inventory-availableCriteria')
                await streamDataBuilder.tick()
                return { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId }
            } catch (error) {
                return { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId, error: error instanceof Error ? error.message : String(error) }
            }
        },
        [MSG_NAME_RESTORE_GAME_LOG]: async (m: { gameLog: any, requestId?: number }) => {
            try {
                await gameLogHistory.setGameLog(m.gameLog)
                await miningTracker?.invalidate()
                streamDataBuilder.requestRefresh()
                return m.requestId === undefined ? undefined : { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId }
            } catch (error) {
                if (m.requestId === undefined) throw error
                return { name: MSG_NAME_STREAM_ACTION_RESULT, requestId: m.requestId, error: error instanceof Error ? error.message : String(error) }
            }
        }
    }

    resolveViewReady!(viewTabManager)
    streamDataBuilder.loop()
}

export default wiring
