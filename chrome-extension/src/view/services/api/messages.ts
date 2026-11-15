import { ChromeMessagesClient } from "../../../chrome/chromeMessages"
import { LOCAL_STORAGE, SYNC_STORAGE } from "../../../chrome/chromeStorageArea"
import { PortHandler } from "../../../chrome/IPort"
import { MSG_NAME_REQUEST_BLUEPRINT_LIST, MSG_NAME_REFRESH_VIEW, MSG_NAME_REGISTER_VIEW, MSG_NAME_REQUEST_NEW, MSG_NAME_REQUEST_SET_LAST, PORT_NAME_BACK_VIEW, MSG_NAME_SET_WEB_SOCKET_URL, MSG_NAME_RETRY_WEB_SOCKET, MSG_NAME_ACTION_VIEW, MSG_NAME_NOTIFICATION_VIEW, MSG_NAME_BLUEPRINT_LIST, MSG_NAME_STORAGE_CHANGED, MSG_NAME_SET_SHOWING_LAYOUT_ID, MSG_NAME_SET_SHOWING_MODULE_ID, MSG_NAME_REQUEST_CHANGE_MONITORING, MSG_NAME_CHANGE_LAYOUT_STATE, MSG_NAME_RESTORE_GAME_LOG, MSG_NAME_STREAM_ACTION_RESULT, MSG_NAME_TRADER_FAVORITE, MSG_NAME_TRADER_ACTION } from "../../../common/const"
import { GameLogData } from "../../../background/client/gameLogData"
import { traceId } from "../../../common/trace"

let messagesClient: ChromeMessagesClient
let nextActionRequestId = 0
const pendingActions = new Map<number, (error?: string, hidden?: boolean, recipe?: unknown) => void>()

function initMessageClient(refreshViewHandler: PortHandler, dispatchHandler: PortHandler, notificationHandler: PortHandler, blueprintListHandler: PortHandler) {
    messagesClient = new ChromeMessagesClient(
        MSG_NAME_REGISTER_VIEW,
        PORT_NAME_BACK_VIEW, {
            [MSG_NAME_REFRESH_VIEW]: refreshViewHandler,
            [MSG_NAME_ACTION_VIEW]: dispatchHandler,
            [MSG_NAME_NOTIFICATION_VIEW]: notificationHandler,
            [MSG_NAME_BLUEPRINT_LIST]: blueprintListHandler,
            [MSG_NAME_STREAM_ACTION_RESULT]: async (message: any) => {
                pendingActions.get(message.requestId)?.(message.error, message.hidden, message.recipe)
            }
        }
    )
    LOCAL_STORAGE.onStorageChanged = (name: string) => {
        messagesClient.send(MSG_NAME_STORAGE_CHANGED, { store: name })
    }
    SYNC_STORAGE.onStorageChanged = (name: string) => {
        messagesClient.send(MSG_NAME_STORAGE_CHANGED, { store: name })
    }
}

function requestRefresh(forced: boolean): boolean {
    return messagesClient.send(MSG_NAME_REQUEST_NEW, { tag: { requested: true }, forced })
}

function requestSetLast(addTag: boolean, last: number): boolean {
    return messagesClient.send(MSG_NAME_REQUEST_SET_LAST, { tag: addTag ? { last: true } : undefined, last })
}

function requestTimerOn(): boolean {
    return messagesClient.send(MSG_NAME_REQUEST_CHANGE_MONITORING, { isMonitoring: true })
}

function requestTimerOff(): boolean {
    return messagesClient.send(MSG_NAME_REQUEST_CHANGE_MONITORING, { isMonitoring: false })
}

function setShowingLayoutId(layoutId: string): boolean {
    return messagesClient.send(MSG_NAME_SET_SHOWING_LAYOUT_ID, { layoutId })
}

function setShowingModuleId(moduleId: string): boolean {
    return messagesClient?.send(MSG_NAME_SET_SHOWING_MODULE_ID, { moduleId }) ?? false
}

function setWebSocketUrl(url: string): boolean {
    return messagesClient.send(MSG_NAME_SET_WEB_SOCKET_URL, { url })
}

function retryWebSocket(url?: string) {
    return messagesClient.send(MSG_NAME_RETRY_WEB_SOCKET, url === undefined ? undefined : { url: url.trim() })
}

function changeLayoutState(keyOrUpdates: string | Record<string, any>, value?: any, layoutId?: string, localOnly = false): boolean {
    return messagesClient.send(MSG_NAME_CHANGE_LAYOUT_STATE, { key: keyOrUpdates, value, ...(layoutId ? { layoutId } : {}), ...(localOnly ? { localOnly: true } : {}) })
}

function restoreGameLog(gameLog: GameLogData): boolean {
    return messagesClient.send(MSG_NAME_RESTORE_GAME_LOG, { gameLog })
}


function requestConfirmed<T = void>(name: string, data: object, timeoutMs = 10000): Promise<T> {
    return new Promise((resolve, reject) => {
        const requestId = ++nextActionRequestId
        const timer = setTimeout(() => { pendingActions.delete(requestId); reject(new Error('The background did not confirm the action')) }, timeoutMs)
        pendingActions.set(requestId, (error, hidden, recipe) => {
            clearTimeout(timer)
            pendingActions.delete(requestId)
            if (error) reject(new Error(error)); else resolve(((typeof hidden === 'boolean' || recipe !== undefined) ? { ...(typeof hidden === 'boolean' ? { hidden } : {}), ...(recipe !== undefined ? { recipe } : {}) } : undefined) as T)
        })
        if (!messagesClient?.sendConnected(name, { ...data, requestId })) {
            clearTimeout(timer)
            pendingActions.delete(requestId)
            reject(new Error('The background is not connected'))
        }
    })
}

function requestSetLastConfirmed(addTag: boolean, last: number): Promise<void> {
    return requestConfirmed(MSG_NAME_REQUEST_SET_LAST, { tag: addTag ? { last: true } : undefined, last })
}

function saveTraderFavoriteConfirmed(name: string, favorite: boolean): Promise<void> {
    return requestConfirmed(MSG_NAME_TRADER_FAVORITE, { name, favorite })
}

function saveTraderActionConfirmed(action: { type: string, name: string, value?: string, unit?: string }): Promise<{ hidden?: boolean; recipe?: unknown } | undefined> {
    const networkLoad = ['crafter-catalog-refresh', 'crafter-recipe-load', 'crafter-recipe-ensure', 'crafter-material-load'].includes(action.type)
    return requestConfirmed(MSG_NAME_TRADER_ACTION, { action }, networkLoad ? 120000 : 10000)
}

function restoreGameLogConfirmed(gameLog: GameLogData): Promise<void> {
    return requestConfirmed(MSG_NAME_RESTORE_GAME_LOG, { gameLog })
}

// Startup storage notifications may occupy the client's single pending-message slot.
// Allow that slot to drain before reporting a catalog request delivery failure.
async function requestBlueprintList(): Promise<boolean> {
    for (let attempt = 0; attempt < 5; attempt++) {
        if (messagesClient?.send(MSG_NAME_REQUEST_BLUEPRINT_LIST)) return true
        if (attempt < 4) await new Promise(resolve => setTimeout(resolve, 250))
    }
    return false
}

traceId('V')

export default {
    initMessageClient,
    requestBlueprintList,
    requestRefresh,
    requestSetLast,
    requestSetLastConfirmed,
    saveTraderFavoriteConfirmed,
    saveTraderActionConfirmed,
    restoreGameLogConfirmed,
    requestTimerOn,
    requestTimerOff,
    setShowingLayoutId,
    setShowingModuleId,
    setWebSocketUrl,
    retryWebSocket,
    changeLayoutState,
    restoreGameLog
}
