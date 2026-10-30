import ITabManager from '../../chrome/ITab'
import {
    HTML_VIEW,
    MSG_NAME_ACTION_VIEW,
    MSG_NAME_BLUEPRINT_LIST,
    MSG_NAME_NOTIFICATION_VIEW,
    MSG_NAME_REFRESH_VIEW
} from '../../common/const'
import IPortManager, { IPort, IMessageSender } from '../../chrome/IPort'
import { Component, trace, traceError } from '../../common/trace'
import ViewStateManager, { ViewState } from './viewState'
import { ViewBlueprintList } from '../../common/state'
import { loadBlueprintList } from '../../web/nexus.background'

//// VIEW ////

class ViewTabManager {
    constructor(
        private portManager: IPortManager,
        private stateManager: ViewStateManager,
        private tabs: ITabManager,
        private loadBlueprintList: boolean) {

        this.stateManager.onChange = async (state: ViewState) => {
            await this._refreshAll(state)
        }
    }

    public async onConnect(port: IPort): Promise<void> {
        await this._refreshOne(port)
        if (this.loadBlueprintList) {
            await this.refreshBlueprintList(port)
        }
    }

    public async onDisconnect(_port: IPort): Promise<void> { }

    public async createOrOpenView(): Promise<void> {
        const isEmpty = await this.portManager.isEmpty()
        if (isEmpty) {
            await this.tabs.create(HTML_VIEW)
        } else {
            const tab = await this.portManager.firstTab()
            if (tab !== undefined)
                await tab.select()
        }
    }

    private async _sendMessage(port: IPort, name: string, data?: object) {
        try {
            port.send(name, data);
        } catch (e) {
            traceError(Component.ViewTabManager, `.sendRefresh exception:`, e)
            this.portManager.remove(port)
            const isEmpty = await this.portManager.isEmpty()
            if (isEmpty) {
                trace(Component.ViewTabManager, 'create view')
                this.tabs.create(HTML_VIEW)
            }
        }
    }

    private blueprintRequest?: Promise<string[] | undefined>

    public async refreshBlueprintList(port: IMessageSender): Promise<void> {
        port.send(MSG_NAME_BLUEPRINT_LIST, { loading: true } satisfies ViewBlueprintList)
        const request = this.blueprintRequest ?? (this.blueprintRequest = loadBlueprintList())
        try {
            const list = await request
            const data: ViewBlueprintList = list?.length
                ? { blueprints: list, refreshedAt: Date.now() }
                : { error: 'Blueprint catalog unavailable. Please retry.' }
            port.send(MSG_NAME_BLUEPRINT_LIST, data)
        } catch {
            port.send(MSG_NAME_BLUEPRINT_LIST, { error: 'Blueprint catalog unavailable. Please retry.' } satisfies ViewBlueprintList)
        } finally {
            if (this.blueprintRequest === request) this.blueprintRequest = undefined
        }
    }

    private async _refreshOne(port: IPort): Promise<void> {
        const state = await this.stateManager.get()
        await this._sendMessage(port, MSG_NAME_REFRESH_VIEW, state)
    }

    private async _refreshAll(state: ViewState): Promise<void> {
        const portList = await this.portManager.all()
        const that = this
        await Promise.all(portList.map(port => that._sendMessage(port, MSG_NAME_REFRESH_VIEW, state)))
    }

    public async sendDispatch(action: string): Promise<void> {
        const portList = await this.portManager.all()
        const that = this
        await Promise.all(portList.map(port => that._sendMessage(port, MSG_NAME_ACTION_VIEW, { action })))
    }

    public async sendNotificationClicked(notificationId: string, buttonIndex?: number): Promise<void> {
        const portList = await this.portManager.all()
        const that = this
        await Promise.all(portList.map(port => that._sendMessage(port, MSG_NAME_NOTIFICATION_VIEW, { notificationId, buttonIndex })))
    }
}

export default ViewTabManager
