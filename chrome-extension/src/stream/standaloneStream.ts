import { IApiStorage, StreamDataBuilder } from '../background/client/streamDataBuilder'
import { InventoryVariablesBuilder } from '../background/inventory/inventoryVariablesBuilder'
import { LastDeltaVariablesBuilder } from '../background/inventory/lastDeltaVariablesBuilder'
import { LayoutVariablesBuilder } from '../background/client/layoutVariablesBuilder'
import { GameLogVariablesBuilder } from '../background/client/gameLogVariablesBuilder'
import GameLogHistory from '../background/client/gameLogHistory'
import GameLogStorage from '../background/client/gameLogStorage'
import GameLogParser from '../background/client/gameLogParser'
import InventoryManager from '../background/inventory/inventory'
import InventoryStorage from '../background/inventory/inventoryStorage'
import ViewSettings from '../background/settings/viewSettings'
import type IStorageArea from '../chrome/IStorageArea'
import { BackgroundVariablesBuilder } from './backgroundVariablesBuilder'
import { getLogoUrl } from './backgroundGetLogo'
import { Role, ROLES } from '../view/application/state/role'
import { STORAGE_VIEW_STREAM, STORAGE_VIEW_ITEMS } from '../common/const'
import type { StreamSavedLayout } from './data'
import { commonVariableRows, usesCommonVariables } from './data'
import { describeStandaloneVariableTypes } from './standaloneVariableTypes'

/** Runs the same layout and game-log builders used by the extension. */
class StandaloneStream {
    private readonly builder: StreamDataBuilder
    private latestRenderData?: Awaited<ReturnType<StreamDataBuilder['getVariablesAndData']>>['renderData']
    private readonly parser = new GameLogParser()
    private readonly gameLog: GameLogHistory

    constructor(
        api: IApiStorage,
        private readonly inventory: InventoryManager,
        private readonly settings: ViewSettings,
        getLogoUrl: (dark: boolean) => string,
        send: (delta: any) => Promise<void>,
        private readonly gameLogStorage?: GameLogStorage,
        private readonly timing?: (stage: string, duration: number) => void
    ) {
        this.gameLog = new GameLogHistory(timing)
        const gameLog = this.gameLog
        if (gameLogStorage) gameLog.subscribeOnChanged(async data => {
            const started = performance.now()
            try { await gameLogStorage.set(data) }
            finally { try { timing?.('log.storage', performance.now() - started) } catch { /* Diagnostics are optional. */ } }
        })
        const gameLogBuilder = new GameLogVariablesBuilder(gameLog)
        this.builder = new StreamDataBuilder(api)
        this.builder.onDataChanged = async (_variables, data) => { this.latestRenderData = data }
        this.builder.timing = timing
        this.builder.setRoles(ROLES.filter(role => role !== Role.ADVANCED))
        this.builder.addBuilder(new LastDeltaVariablesBuilder(settings, inventory))
        this.builder.addBuilder(new InventoryVariablesBuilder(inventory, settings))
        this.builder.addBuilder(new BackgroundVariablesBuilder(getLogoUrl))
        this.builder.addBuilder(new LayoutVariablesBuilder())
        this.builder.addBuilder(gameLogBuilder)
        this.builder.addTemporalBuilder(gameLogBuilder)
        this.builder.sendClientData = send
        this.parser.onLines = lines => { void gameLog.onLines(lines) }
    }

    async initialize(): Promise<void> {
        const savedLog = await this.gameLogStorage?.get()
        if (savedLog) await this.gameLog.setGameLog(savedLog)
        await this.builder.updateState(undefined!)
        await this.builder.loadFavorites()
    }

    async validateLayout(id: string, layout: StreamSavedLayout): Promise<void> {
        await this.builder.validateLayout(id, layout)
    }

    async describeVariables(layoutId: string): Promise<string> {
        const { variables, renderData } = await this.builder.getVariablesAndData()
        const descriptions = Object.fromEntries(Object.values(variables.single).flat().filter(variable => variable.description).map(variable => [variable.name, variable.description!]))
        return describeStandaloneVariableTypes(renderData.commonData, renderData.layoutData[layoutId] ?? {}, descriptions)
    }

    overviewData(layoutId: string): Record<string, any> | undefined {
        const data = this.latestRenderData
        if (!data) return undefined
        let local = data.layoutData[layoutId]
        const layouts = this.builder.getSavedLayouts()
        if (usesCommonVariables(layoutId, layouts[layoutId], layouts['entropiaflow.variables'])
            && !Object.prototype.hasOwnProperty.call(local ?? {}, 'variableRows')) {
            local = { ...local, variableRows: commonVariableRows(data.commonData) }
        }
        return local ? { ...data.commonData, ...local, img: { ...data.commonData.img as object, ...local.img as object } } : data.commonData
    }

    setLayoutStyles(styles: Record<string, string>): void {
        this.builder.setLayoutStyles(styles)
    }

    async refreshItems(): Promise<void> {
        await this.builder.updateState(STORAGE_VIEW_ITEMS)
    }

    async refreshLayouts(): Promise<void> {
        await this.builder.updateState(STORAGE_VIEW_STREAM)
    }

    setUsedLayouts(ids: string[]): void {
        this.builder.setUsedLayouts(ids)
    }

    async toggleFavorite(role: string, layoutId: string): Promise<void> {
        await this.builder.toggleFavorite(role, layoutId)
    }

    async setBackground(layoutId: string, backgroundType: number): Promise<void> {
        await this.builder.setBackground(layoutId, backgroundType)
    }

    async changeState(layoutId: string, key: string | Record<string, any>, value: any): Promise<void> {
        await this.builder.changeState(key, value, layoutId)
    }

    async resetSession(): Promise<void> {
        const latest = [...await this.inventory.getList()].reverse().find(entry =>
            entry.log === undefined && Array.isArray(entry.itemlist) && Number.isFinite(entry.meta?.date) && entry.meta.date > 0)
        if (!latest) throw new Error('A valid inventory snapshot is required to reset the session')
        const previous = await this.settings.getLast()
        const previousLog = this.gameLog.getGameLog()
        try {
            await this.settings.setLast(latest.meta.date)
            await this.gameLog.clearSession()
        } catch (error) {
            try {
                await this.settings.setLast(previous)
                await this.gameLog.setGameLog(previousLog)
            } catch (rollback) {
                throw new Error(`Session reset failed: ${String(error)}; restoring the previous session failed: ${String(rollback)}`)
            }
            throw error
        }
    }

    async onGameLog(message: string): Promise<void> {
        const started = performance.now()
        try { await this.parser.onMessage(message) }
        finally { try { this.timing?.('log.parse', performance.now() - started) } catch { /* Diagnostics are optional. */ } }
    }

    async tick(now?: number): Promise<boolean> {
        return this.builder.tick(now)
    }
}

function createStandaloneStream(
    api: IApiStorage,
    inventoryArea: IStorageArea,
    send: (delta: any) => Promise<void>,
    inventoryManager?: InventoryManager,
    viewSettings?: ViewSettings,
    timing?: (stage: string, duration: number) => void
): StandaloneStream {
    return new StandaloneStream(api, inventoryManager ?? new InventoryManager(new InventoryStorage(inventoryArea)),
        viewSettings ?? new ViewSettings(inventoryArea), getLogoUrl, send, new GameLogStorage(inventoryArea), timing)
}

export { StandaloneStream, createStandaloneStream }
