import { MiningSessionTracker, type MiningAttempt } from './miningSession'
import { HunterSessionReset, selectInventorySessionStart } from './hunterSessionReset'
import { CraftingTracker } from './craftingTracker'
import { highlightOverviewCode, overviewRows, legacyModuleReferences } from './overviewVariables'
import { legacyDerivedBindings } from '../background/client/sharedFormulaModules'
import { executeDirectJavaScript } from '../background/client/formulaJavaScript'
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
import { STORAGE_VIEW_STREAM, STORAGE_VIEW_ITEMS, STORAGE_VIEW_LAST } from '../common/const'
import type { StreamSavedLayout } from './data'
import { commonVariableRows, usesCommonVariables } from './data'
import { describeStandaloneVariableTypes } from './standaloneVariableTypes'
import { StandaloneStatusVariablesBuilder, type StandaloneAccountStatus } from './standaloneStatus'
import { layoutRenderContext, scopeLayoutSnapshot } from './data.convert'

/** Runs the same layout and game-log builders used by the extension. */
class StandaloneStream {
    private readonly builder: StreamDataBuilder
    private latestRenderData?: Awaited<ReturnType<StreamDataBuilder['getVariablesAndData']>>['renderData']
    private publishedRenderData?: Awaited<ReturnType<StreamDataBuilder['getVariablesAndData']>>['renderData']
    private publishedLayoutVersions = new Map<string, number>()
    private latestVariables?: Awaited<ReturnType<StreamDataBuilder['getVariablesAndData']>>
    private overviewLayouts = new Set<string>()
    private pendingOverviews = new Set<string>()
    private readonly parser = new GameLogParser()
    private readonly status = new StandaloneStatusVariablesBuilder()
    private readonly gameLog: GameLogHistory
    private profiledAvatar = ''
    private readonly hunterSession: HunterSessionReset
    private readonly craftingTracker?: CraftingTracker
    private readonly miningTracker?: MiningSessionTracker
    private tradeNotificationsReady = false

    constructor(
        private readonly api: IApiStorage,
        private readonly inventory: InventoryManager,
        private readonly settings: ViewSettings,
        getLogoUrl: (dark: boolean) => string,
        send: (delta: any, timing?: import('./itemActionTiming').ItemActionTiming) => Promise<void>,
        private readonly gameLogStorage?: GameLogStorage,
        private readonly timing?: (stage: string, duration: number) => void,
        operation?: (stage: string, event: string, index: number) => void,
        signal?: AbortSignal,
        directEvaluation = false
    ) {
        if (api.loadMiningSession && api.saveMiningSession) this.miningTracker = new MiningSessionTracker(() => api.loadMiningSession!(), state => api.saveMiningSession!(state))
        this.gameLog = new GameLogHistory(timing, 1000, true)
        const gameLog = this.gameLog
        if (api.loadCraftingSession && api.saveCraftingSession && api.loadCrafterState) {
            this.craftingTracker = new CraftingTracker({
                loadCraftingSession: () => api.loadCraftingSession!(), saveCraftingSession: state => api.saveCraftingSession!(state),
                loadCrafterState: () => api.loadCrafterState!(), loadItems: () => api.loadItems(), loadLast: () => api.loadLast(),
            })
            gameLog.subscribeOnChanged(async data => { try { await this.craftingTracker!.observe(data.kills) } catch { /* Tracking errors are shown by the layout. */ } })
        }
        if (gameLogStorage) gameLog.subscribeOnChanged(async data => {
            const started = performance.now()
            try { await gameLogStorage.set(data) }
            finally { try { timing?.('log.storage', performance.now() - started) } catch { /* Diagnostics are optional. */ } }
        })
        if (api.processTradeNotifications) gameLog.subscribeOnChanged(async data => {
            if (!this.tradeNotificationsReady) return
            const previousError = api.tradeNotificationDeliveryError
            try { await api.processTradeNotifications!(data.trade) } catch { /* Keep log updates working if notifications fail. */ }
            if (previousError !== api.tradeNotificationDeliveryError) this.builder.requestRefresh()
        })
        const gameLogBuilder = new GameLogVariablesBuilder(gameLog)
        this.builder = new StreamDataBuilder(api)
        this.hunterSession = new HunterSessionReset({
            latest: async () => (await this.latestInventoryDate()) ?? 0,
            baseline: () => this.settings.getLast(), setBaseline: value => this.settings.setLast(value),
            log: () => this.gameLog.getGameLog(), setLog: value => this.gameLog.setGameLog(value), clearLog: () => this.gameLog.clearSession(),
            last: () => api.loadLast(), setLast: value => { if (!api.saveHunterSessionLast) throw new Error('Session storage is unavailable'); return api.saveHunterSessionLast(value) },
            refresh: async () => { await this.builder.updateState(STORAGE_VIEW_LAST) },
        })
        this.builder.directEvaluation = directEvaluation
        // The desktop client ticks continuously.
        if (directEvaluation) this.builder.clockRestLimitMs = 1000
        this.builder.onDataChanged = async (variables, data, layoutVariables, sharedFormulaVariables) => {
            this.latestVariables = { variables, renderData: data, layoutVariables, sharedFormulaVariables }
            this.latestRenderData = data
            this.publishedLayoutVersions = new Map(Object.entries(this.builder.getSavedLayouts()).map(([id, layout]) => [id, layout.lastModified]))
            for (const id of this.pendingOverviews) if (Object.prototype.hasOwnProperty.call(data.layoutData, id)) this.pendingOverviews.delete(id)
        }
        this.builder.onDataPublished = data => { this.publishedRenderData = data }
        this.builder.timing = timing
        this.builder.profileLayoutFunctionsUntil = Date.now() + 30000
        this.builder.moduleTimeoutMs = Infinity
        this.builder.operation = operation
        this.builder.signal = signal
        this.builder.setRoles([...ROLES.filter(role => role !== Role.ADVANCED), 'miner'])
        this.builder.addBuilder(new LastDeltaVariablesBuilder(settings, inventory))
        this.builder.addBuilder(new InventoryVariablesBuilder(inventory, settings))
        this.builder.addBuilder(this.status)
        this.builder.addBuilder(new BackgroundVariablesBuilder(getLogoUrl))
        this.builder.addBuilder(new LayoutVariablesBuilder())
        this.builder.addBuilder(gameLogBuilder)
        if (this.craftingTracker) this.builder.addBuilder(this.craftingTracker)
        if (this.miningTracker) this.builder.addBuilder(this.miningTracker)
        this.builder.addTemporalBuilder(gameLogBuilder)
        this.builder.trustedPlainContext = true
        this.builder.trackInventorySources(() => JSON.stringify([this.inventory.getRevision(), this.settings.getRevision()]), typeof this.inventory.hasExclusiveHistory === 'function' ? { isSafe: () => this.inventory.hasExclusiveHistory(), isVerified: () => typeof this.inventory.hasVerifiedHistory === 'function' && this.inventory.hasVerifiedHistory(), markExposed: () => this.inventory.markHistoryExposed() } : undefined)
        this.builder.sendClientData = send
        this.parser.onLines = async lines => {
            await gameLog.onLines(lines)
            try { await this.craftingTracker?.observe(gameLog.getGameLog().kills) } catch { /* Tracking errors are shown by the layout. */ }
        }
    }

    async initialize(): Promise<void> {
        const savedLog = await this.gameLogStorage?.get()
        if (this.gameLogStorage) await this.gameLog.attachJournal(this.gameLogStorage.createJournal(this.timing), savedLog)
        this.api.initializeTradeNotifications?.(this.gameLog.getGameLog().trade)
        this.tradeNotificationsReady = true
        await this.craftingTracker?.initialize(this.gameLog.getGameLog().kills)
        await this.builder.updateState(undefined!)
        await this.builder.loadFavorites()
    }

    setAccountState(account: StandaloneAccountStatus): void {
        const avatar = account.avatar?.trim() ?? ''
        if (avatar && avatar !== this.profiledAvatar) { this.profiledAvatar = avatar; this.builder.profileLayoutFunctionsUntil = Date.now() + 30000 }
        if (!avatar) this.profiledAvatar = ''
        this.status.setAccount(account)
    }

    async validateLayout(id: string, layout: StreamSavedLayout): Promise<void> {
        await this.builder.validateLayout(id, layout)
    }

    async describeVariables(layoutId: string): Promise<string> {
        await this.builder.prepareLayoutSources(undefined, new Set([layoutId]))
        const { variables, renderData } = await this.builder.getVariablesAndData(undefined, undefined, new Set([layoutId]))
        const descriptions = Object.fromEntries(Object.values(variables.single).flat().filter(variable => variable.description).map(variable => [variable.name, variable.description!]))
        return describeStandaloneVariableTypes({}, layoutRenderContext(renderData.commonData, renderData.layoutData[layoutId]), descriptions)
    }

    overviewData(layoutId: string, overlayId?: string): Record<string, any> | undefined {
        if (this.pendingOverviews.has(layoutId)) return undefined
        const data = this.latestRenderData
        if (!data) return undefined
        const overlayState = overlayId ? this.builder.overviewOverlayState(overlayId, layoutId) : undefined
        if (overlayId && overlayState === undefined) return undefined
        let local = overlayState !== undefined ? data.layoutData[`overlay:${overlayId}`] : data.layoutData[layoutId]
        if (overlayState !== undefined && (!local || local.__definitionId !== layoutId)) return undefined
        // Overview callers receive mutable values that can include inventory
        // references; revision-only reuse must stop before they escape.
        this.inventory.markHistoryExposed?.()
        const layouts = this.builder.getSavedLayouts()
        if ((layouts[layoutId]?.dependencies ?? []).includes('variablesCatalog') && local?.variablesCatalog && (local.variablesCatalog as any).available !== false
            && usesCommonVariables(layoutId, layouts[layoutId], layouts['entropiaflow.variables'])
            && !Object.prototype.hasOwnProperty.call(local ?? {}, 'variableRows')) {
            local = { ...local, variableRows: commonVariableRows(layoutRenderContext(data.commonData, local)) }
        }
        return layoutRenderContext(data.commonData, local)
    }

    overviewVariables(layoutId: string, overlayId?: string): { source: string, name: string, value: unknown, description?: string }[] | undefined {
        if (this.pendingOverviews.has(layoutId) || !this.latestVariables) return undefined
        const { variables, layoutVariables, sharedFormulaVariables } = this.latestVariables
        const data = this.overviewData(layoutId, overlayId)
        if (!data) return undefined
        const common = Object.entries(variables.single).filter(([source]) => source !== 'formula' && source !== 'layout')
            .flatMap(([source, entries]) => entries.filter(v => !v.isImage).map(v => ({ source, ...v, formula: typeof v.value === 'string' && v.value.startsWith('=') ? v.value : undefined, value: Object.prototype.hasOwnProperty.call(this.latestRenderData?.commonData ?? {}, v.name) ? this.latestRenderData!.commonData[v.name] : v.value })))
        if (!common.some(variable => variable.name === 'layoutSources') && Object.prototype.hasOwnProperty.call(this.latestRenderData?.commonData ?? {}, 'layoutSources')) common.push({ source: 'layouts', name: 'layoutSources', formula: undefined, value: this.latestRenderData!.commonData.layoutSources, description: 'Saved layouts, trash, client layouts, roles, favorites and host capabilities.' })
        const overlayKey = overlayId && this.builder.overviewOverlayState(overlayId, layoutId) !== undefined ? `overlay:${overlayId}` : layoutId
        const overlayData = this.latestRenderData?.layoutData[overlayKey] ?? {}
        const excluded = new Set(Array.isArray(overlayData.__excludedModuleIds) ? overlayData.__excludedModuleIds : Array.isArray(this.latestRenderData?.commonData.__sharedModuleIds) ? this.latestRenderData!.commonData.__sharedModuleIds : [])
        const shared = sharedFormulaVariables.filter(v => !v.moduleId || !excluded.has(v.moduleId)).map(v => {
            const moduleId = v.moduleId
            const value: any = moduleId && Object.prototype.hasOwnProperty.call(overlayData, moduleId) ? overlayData[moduleId] : undefined
            const projected = value === undefined ? v.value : v.name === moduleId ? value : value?.[v.name.slice(moduleId!.length + 1)]
            return { ...v, value: projected, source: moduleId ? `module:${moduleId}` : 'local' }
        })
        for (const moduleId of Array.isArray(overlayData.__overlayModuleIds) ? overlayData.__overlayModuleIds : []) {
            if (typeof moduleId !== 'string' || excluded.has(moduleId) || shared.some(variable => variable.name === moduleId && variable.moduleId === moduleId)) continue
            const value: any = overlayData[moduleId]
            shared.push({ name: moduleId, value, moduleId, source: `module:${moduleId}` })
            if (value && typeof value === 'object' && !Array.isArray(value)) for (const [name, nested] of Object.entries(value)) shared.push({ name: `${moduleId}.${name}`, value: nested as any, moduleId, source: `module:${moduleId}` })
        }
        const associated = overlayId && this.builder.overviewOverlayState(overlayId, layoutId) !== undefined ? `overlay:${overlayId}` : layoutId
        const local = (layoutVariables[associated] ?? []).map(v => ({ ...v, source: 'local' }))
        const layout = this.builder.getSavedLayouts()[layoutId]
        const state = overlayId ? this.builder.overviewOverlayState(overlayId, layoutId) : layout?.state
        const localData = this.latestRenderData?.layoutData[associated] ?? {}
        const overlayInputs = Object.prototype.hasOwnProperty.call(state ?? {}, 'overlayBackgroundType') ? [] : [{ source: 'overlay', name: 'overlayBackgroundType', value: localData.overlayBackgroundType, description: 'Selected background type for this overlay.' }]
        const compatibility = [...Object.keys(legacyDerivedBindings), 'layoutVersionData'].filter(name => Object.prototype.hasOwnProperty.call(localData, name)
            && (excluded.has(name) || !Object.prototype.hasOwnProperty.call(this.latestRenderData?.commonData ?? {}, name))
            && !Object.prototype.hasOwnProperty.call(state ?? {}, name)
            && !local.some(variable => variable.name === name))
            .map(name => ({ source: 'compatibility', name, value: localData[name], description: legacyModuleReferences[name] ?? 'Legacy layout version comparison output.' }))
        const imageEntries = Object.entries(variables.single).filter(([source]) => source !== 'layout' && source !== 'formula')
            .flatMap(([, entries]) => entries.filter(v => v.isImage))
        const images = new Map(imageEntries.map(v => [v.name, v]))
        for (const image of this.builder.getSavedLayouts()[layoutId]?.images ?? []) images.set(image.name, image)
        const imageRows = [...images.values()].flatMap(v => ['image', 'img'].flatMap(namespace => {
            const actual = data?.[namespace]
            if (namespace === 'image' && data?.__imageNamespaceError) return []
            if (!v.value || !actual || typeof actual !== 'object' || actual[v.name] !== v.value) return []
            return [{ name: `${namespace}.${v.name}`, value: v.value, source: 'image', description: v.description }]
        }))
        return [...common, ...shared, ...overlayInputs, ...compatibility, ...local, ...imageRows]
    }

    /** Build a first Definition render from the source overlay's last published values. */
    definitionPreview(definitionId: string, targetId: string, originId: string | undefined, initialState: Record<string, string>): Record<string, unknown> | undefined {
        const layouts = this.builder.getSavedLayouts()
        const definition = layouts[definitionId], target = layouts[targetId]
        const published = this.latestRenderData?.layoutData[originId ? `overlay:${originId}` : targetId]
        const state = originId ? this.builder.overviewOverlayState(originId, targetId) : undefined
        const showVariables = initialState.definitionSection_variables === '1'
        const catalogOnly = !originId && !initialState.layoutSnapshotKey && !showVariables
        if (!definition || !target || targetId === definitionId || !definition.formulaJavaScript || !this.api.cacheSafeLayoutSources?.includes(definition.formulaJavaScript) ||
            initialState.layoutSnapshotIds !== targetId ||
            (!catalogOnly && (!published || this.latestRenderData !== this.publishedRenderData || published.__layoutError || this.publishedLayoutVersions.get(targetId) !== target.lastModified)) ||
            (originId ? published?.__definitionId !== targetId || !state || initialState.layoutSnapshotKey !== `overlay:${originId}` : !!initialState.layoutSnapshotKey)) return undefined
        try {
            if (state && !Object.entries(state).every(([key, value]) => JSON.stringify(published?.[key]) === JSON.stringify(value))) return undefined
            const showImages = initialState.definitionSection_images === '1'
            const showSource = ['javascript', 'css', 'html'].some(section => initialState[`definitionSection_${section}`] === '1')
            const data = showVariables ? this.overviewData(targetId, originId) : {}
            const variables = showVariables ? this.overviewVariables(targetId, originId) : []
            if (!data || !variables) return undefined
            const highlighted = showSource ? highlightOverviewCode(target) : {}
            const catalog = Object.entries(layouts).map(([id, layout]) => ({
                id, name: layout.name, clonedFrom: layout.clonedFrom, author: layout.author, description: layout.description,
                lastModified: layout.lastModified, readonly: !!layout.readonly, purpose: layout.purpose ?? 'normal', resizeMode: layout.resizeMode ?? 'scale',
                roles: layout.roles ?? [], dependencies: layout.dependencies ?? [], formulaJavaScript: layout.formulaJavaScript ?? '', htmlTemplate: layout.htmlTemplate ?? '',
                cssTemplate: layout.cssTemplate ?? '', images: showImages ? layout.images ?? [] : [], ...(id === targetId ? { highlightedSource: highlighted } : {}),
            }))
            const snapshot = scopeLayoutSnapshot(
                { definitionId: targetId, data, variables, referencedVariables: showVariables ? overviewRows(target, data, variables, state) : [] },
                new Set(definition.dependencies ?? []),
                variables.flatMap(variable => variable.source.startsWith('module:') ? [variable.source.slice(7)] : []),
                legacyDerivedBindings,
            )
            const context = { layoutCatalog: catalog, layoutSnapshots: { [originId ? `overlay:${originId}` : targetId]: snapshot }, ...initialState }
            const calculated = Object.fromEntries(executeDirectJavaScript(definition.formulaJavaScript, context, true).map(item => [item.name, item.value]))
            const excludedModules = [...new Set((this.latestVariables?.sharedFormulaVariables ?? []).flatMap(variable => variable.moduleId && !(definition.dependencies ?? []).includes(variable.moduleId) ? [variable.moduleId] : []))]
            return { ...calculated, ...initialState, __definitionId: definitionId, __excludedModuleIds: excludedModules, ...(catalogOnly ? { __definitionPreviewSource: 'catalog' } : {}) }
        } catch { return undefined }
    }

    overviewState(layoutId: string, overlayId?: string): Record<string, unknown> | undefined {
        return overlayId ? this.builder.overviewOverlayState(overlayId, layoutId) : undefined
    }

    setLayoutStyles(styles: Record<string, string>): void {
        this.builder.setLayoutStyles(styles)
    }
    setDesignSystemData(data: Record<string, unknown>): void { this.builder.setDesignSystemData(data) }
    async invalidateConversationData(target?: string): Promise<void> { await this.builder.invalidateConversationData(target) }

    async refreshItems(): Promise<void> {
        await this.builder.updateState(STORAGE_VIEW_ITEMS)
    }

    async refreshLast(): Promise<void> {
        await this.builder.updateState(STORAGE_VIEW_LAST)
    }

    async refreshCrafter(): Promise<void> {
        await this.builder.updateState('craft-blueprints')
    }

    async refreshTrader(): Promise<void> {
        await this.builder.updateState('jotai-v1-inventory-availableCriteria')
    }

    async refreshLayouts(): Promise<void> {
        await this.builder.updateState(STORAGE_VIEW_STREAM)
    }

    setUsedLayouts(ids: string[]): void {
        this.builder.setUsedLayouts(ids)
    }

    setOverviewLayouts(ids: string[]): void {
        const next = new Set(ids)
        for (const id of next) if (!this.overviewLayouts.has(id)) this.pendingOverviews.add(id)
        for (const id of this.pendingOverviews) if (!next.has(id)) this.pendingOverviews.delete(id)
        this.overviewLayouts = next
        this.builder.setAdditionalLayouts(ids)
    }

    async toggleFavorite(role: string, layoutId: string): Promise<void> {
        await this.builder.toggleFavorite(role, layoutId)
    }

    async setBackground(layoutId: string, backgroundType: number): Promise<void> {
        await this.builder.setBackground(layoutId, backgroundType)
    }

    async registerOverlay(id: string, definitionId: string, initialState?: Record<string, string>): Promise<void> {
        await this.builder.registerOverlay(id, definitionId, initialState)
    }

    async prepareOverlay(id: string, definitionId: string): Promise<void> {
        await this.builder.prepareOverlay(id, definitionId)
    }

    async initializeOverlay(id: string, definitionId: string, sourceId?: string, snapshotId?: string): Promise<void> {
        await this.builder.initializeOverlay(id, definitionId, sourceId, snapshotId)
    }

    async rememberOverlay(id: string, definitionId: string, snapshotId: string): Promise<void> {
        await this.builder.rememberOverlay(id, definitionId, snapshotId)
    }

    unregisterOverlay(id: string): void { this.builder.unregisterOverlay(id) }

    async setOverlayBackground(id: string, backgroundType: number): Promise<void> {
        await this.builder.setOverlayBackground(id, backgroundType)
    }

    async changeOverlayState(id: string, key: string | Record<string, any>, value: any, timing?: import('./itemActionTiming').ItemActionTiming, localOnly = false): Promise<void> {
        await this.builder.changeOverlayState(id, key, value, timing, true, localOnly, true)
        const selected = typeof key === 'string' ? key === 'crafterSelected' ? value : undefined : key.crafterSelected
        if (typeof selected === 'string' && selected) try { await this.craftingTracker?.select(selected, this.gameLog.getGameLog().kills) } catch { /* Blueprint navigation remains available. */ }
        const screen = typeof key === 'string' ? key === 'craftingScreenReading' ? value : undefined : key.craftingScreenReading
        if (screen && typeof screen === 'object' && this.craftingTracker) {
            const name = await this.craftingTracker.acceptScreen(screen, this.gameLog.getGameLog().kills)
            await this.builder.selectDetectedBlueprint(name)
        }
    }

    setOverlayActionBusy(id: string, busy: boolean): void { this.builder.setOverlayActionBusy(id, busy) }

    async confirmOverlayState(id: string, definitionId: string, key: string, value: unknown): Promise<void> {
        await this.builder.confirmOverlayState(id, definitionId, key, value)
    }

    setOverlaySaveFailure(handler: (error: unknown) => void): void { this.builder.overlaySaveFailure = handler }
    async flushOverlayWrites(): Promise<void> { await this.builder.flushOverlayWrites() }

    async changeState(layoutId: string, key: string | Record<string, any>, value: any): Promise<void> {
        await this.builder.changeState(key, value, layoutId)
        const selected = typeof key === 'string' ? key === 'crafterSelected' ? value : undefined : key.crafterSelected
        if (layoutId === 'entropiaflow.crafter' && typeof selected === 'string' && selected) try { await this.craftingTracker?.select(selected, this.gameLog.getGameLog().kills) } catch { /* Blueprint navigation remains available. */ }
    }

    async flushCraftingGroups(): Promise<void> { try { await this.craftingTracker?.observe(this.gameLog.getGameLog().kills) } catch { /* The tracking error is visible in Crafting. */ } }

    async resetHunterSession(owner: string): Promise<void> {
        await this.hunterSession.reset(owner)
        try { await this.miningTracker?.reset(Date.now(), await this.settings.getLast()) }
        catch (error) {
            try { await this.hunterSession.undo(owner) }
            catch (rollback) { throw new Error(`Mining session reset failed: ${String(error)}; restoring the shared session failed: ${String(rollback)}`) }
            throw error
        }
    }
    async undoHunterSession(owner: string): Promise<void> { await this.hunterSession.undo(owner); await this.miningTracker?.invalidate() }
    async selectInventorySessionStart(value: unknown): Promise<void> {
        await selectInventorySessionStart(value, () => this.inventory.getList(), timestamp => this.settings.setLast(timestamp), () => this.builder.updateState(STORAGE_VIEW_LAST))
    }

    private async latestInventoryDate(validOnly = false): Promise<number | undefined> {
        if (typeof this.inventory.getLatestInventoryDate === 'function') {
            const date = await this.inventory.getLatestInventoryDate(validOnly)
            if (date !== undefined || this.inventory.hasExclusiveHistory?.()) return date
        }
        return [...await this.inventory.getList()].reverse().find(entry => entry.log === undefined && Array.isArray(entry.itemlist) && (!validOnly || (Number.isFinite(entry.meta?.date) && entry.meta.date > 0)))?.meta.date
    }

    async recordMiningAttempt(attempt: MiningAttempt): Promise<void> {
        if (!this.miningTracker) throw new Error('Mining tracking is unavailable')
        await this.miningTracker.record(attempt)
        this.builder.requestRefresh()
    }

    async resetSession(): Promise<void> {
        const latest = await this.latestInventoryDate(true)
        if (!latest) throw new Error('A valid inventory snapshot is required to reset the session')
        const previous = await this.settings.getLast()
        const previousLog = this.gameLog.getGameLog()
        try {
            await this.settings.setLast(latest)
            await this.gameLog.clearSession()
            try { await this.craftingTracker?.reset([]) } catch { /* A tracking failure must not prevent the shared reset. */ }
            await this.miningTracker?.reset(Date.now(), latest)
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

    async onGameLog(message: string, receivedAt?: number): Promise<boolean> {
        const started = performance.now()
        try {
            const processed = await this.parser.onMessage(message, receivedAt)
            if (processed) this.builder.requestRefresh(false)
            return processed
        }
        finally { try { this.timing?.('log.parse', performance.now() - started) } catch { /* Diagnostics are optional. */ } }
    }

    async tick(now?: number, timing?: import('./itemActionTiming').ItemActionTiming): Promise<boolean> {
        return this.builder.tick(now, timing)
    }
}

function createStandaloneStream(
    api: IApiStorage,
    inventoryArea: IStorageArea,
    send: (delta: any, timing?: import('./itemActionTiming').ItemActionTiming) => Promise<void>,
    inventoryManager?: InventoryManager,
    viewSettings?: ViewSettings,
    timing?: (stage: string, duration: number) => void,
    operation?: (stage: string, event: string, index: number) => void,
    signal?: AbortSignal,
    directEvaluation = false
): StandaloneStream {
    return new StandaloneStream(api, inventoryManager ?? new InventoryManager(new InventoryStorage(inventoryArea)),
        viewSettings ?? new ViewSettings(inventoryArea), getLogoUrl, send, new GameLogStorage(inventoryArea), timing, operation, signal, directEvaluation)
}

export { StandaloneStream, createStandaloneStream }
