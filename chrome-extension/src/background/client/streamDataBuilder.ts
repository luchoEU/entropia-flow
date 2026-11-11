import { layoutVersionDiff } from '../../stream/layoutVersionDiff';
import { DiagnosticQueue, type Step } from '../../stream/queueDiagnostics';
import { getBackgroundSpec } from "../../stream/background";
import { markItemActionTiming, markPublicationTiming, type ItemActionTiming } from '../../stream/itemActionTiming';
import { StreamRenderData, StreamRenderLayoutSet, StreamRenderObject, OverlayInstance, StreamSavedLayout, StreamSavedLayoutSet, StreamStateVariable, StreamStateVariablesSet } from "../../stream/data";
import { savedToRenderLayout } from "../../stream/data.convert";
import { applyDelta, getDelta } from "../../stream/delta"
import { computeFormulas } from "../../stream/formulaCompute";
import { parseFormula } from "../../stream/formulaParser";
import { WebSocketStateCode } from "./webSocketInterface";
import { StreamBuilderState, StreamTemporalVariablesBuilder, StreamVariablesBuilder } from "./streamVariablesBuilder";
import { STORAGE_VIEW_LAST, STORAGE_VIEW_ITEMS, STORAGE_VIEW_STREAM } from "../../common/const";
import { getUsedVariablesInTemplateList } from "../../stream/template";
import { backgroundList } from "../../stream/background";
import { ItemsState } from "../../view/application/state/items";
import { StreamStateIn } from "../../view/application/state/stream";
import { LastRequiredState } from "../../view/application/state/last";
import { RoleFavorites } from "../../view/application/state/role";
import { initialSharedModules } from "../../stream/defaultFormulaModules";
import { executeLayoutJavaScript, executeDirectJavaScript, hasCacheableFormulaSyntax } from "./formulaJavaScript";
import { isAuditedDirectLayout, tryEvaluateNativeLayout } from './nativeLayoutEvaluator';
import { dataSnapshot, evaluateSharedModulesAsync, SharedFormulaCache } from "./sharedFormulaModules";
import huntingLayout from '../../view/application/helpers/layout/hunt.entropiaflow.layout.json';
import { SettingsState } from "../../view/application/state/settings";
import { commonVariableRows, usesCommonVariables } from '../../stream/data';
import { computeEnrichedItems } from '../../view/application/helpers/traderEnrichment';
import { sortOwnedItems } from '../../view/application/helpers/trader';
import { SORT_VALUE_DESCENDING } from '../../view/application/helpers/inventory.sort';
import { TRADER_FAVORITES_KEY, TRADER_OPTIONS_KEY, TRADER_HIDDEN_KEY } from '../../stream/traderFavorites';
import { highlightOverviewCode, overviewRows, type OverviewCode } from '../../stream/overviewVariables';

/** A variable containing its own overview row cannot have a finite full copy. */
function containsRecursiveOverviewRow(value: unknown, name: string, marker: string): boolean {
    const seen = new WeakSet<object>()
    const pending: unknown[] = [value]
    while (pending.length) {
        const current = pending.pop()
        if (!current || typeof current !== 'object' || seen.has(current)) continue
        seen.add(current)
        const item = current as Record<string, unknown>
        if (item[marker] === true && item.name === name && typeof item.copyValue === 'string') return true
        pending.push(...Object.values(item))
    }
    return false
}

/** Yield only after a work budget, without relying on background-clamped timers. */
function yieldToEvents(): Promise<void> {
    if (typeof MessageChannel === 'undefined') return new Promise(resolve => setTimeout(resolve, 0));
    return new Promise(resolve => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
        channel.port2.postMessage(null);
    });
}

interface IApiStorage {
    readonly traderSourceMode?: 'standalone' | 'extension'
    readonly cacheSafeLayoutSources?: readonly string[]
    readonly clientLayoutNavigation?: Array<{ id: string; name: string; author: string; description: string; roles: string[]; readonly: boolean }>
    loadLast(): Promise<LastRequiredState>
    saveHunterSessionLast?(last: LastRequiredState): Promise<void>
    loadItems(): Promise<ItemsState>
    processTradeNotifications?(rows: import('./gameLogData').GameLogTrade[]): Promise<void>
    loadTradeNotifications?(): Promise<Array<{ time: string, filter: string }>>
    loadTraderState?(): Promise<{ favorites: string[], options: any, hidden: any } | undefined>
    saveTraderAction?(action: import('../../stream/traderItemActions').TraderItemAction): Promise<void>
    saveTraderFavorite?(name: string, favorite: boolean): Promise<void>
    saveRefinedMarkup?(name: string, value: string, unit: string): Promise<void>
    saveHunterInclusion?(name: string, included: boolean): Promise<void>
    saveHunterMarkup?(name: string, value: string, unit: string): Promise<void>
    loadStream(): Promise<StreamStateIn>
    loadFavorites(): Promise<RoleFavorites>
    saveFavorites(favorites: RoleFavorites): Promise<void>
    loadOverlay?(id: string): Promise<OverlayInstance | undefined>
    saveOverlay?(id: string, overlay: OverlayInstance): Promise<void>
    loadLayoutConversation?(id: string): Promise<{ role: 'user' | 'assistant' | 'system'; text: string }[]>
    loadLayoutAgentStatus?(id: string): Promise<{ state: 'updating' | 'ready' | 'error'; detail?: string; startedAt?: number; failure?: { code: number; model: string; requestId: string } }>
}

class StreamDataBuilder {
    private _connectedClientLayouts: NonNullable<IApiStorage['clientLayoutNavigation']> = []
    public setClientLayoutPlatform(platform: unknown): void {
        const scanner = { id: 'entropiaflow.client.ocr', name: 'Scanner', author: 'Entropia Flow', description: '', roles: ['tools'], readonly: true }
        const skillScanner = { id: 'entropiaflow.client.skill-scanner', name: 'Skill Scanner', author: 'Entropia Flow', description: '', roles: ['tools'], readonly: true }
        this._connectedClientLayouts = platform === 'Windows' ? [scanner, skillScanner] : platform === 'Darwin' ? [scanner] : []
        this._isDirty = true
    }
    public invalidateConversationData(): void { this._isDirty = true }
    private _designSystemData: Record<string, unknown> = { systems: [], trash: [], selectedId: '' }
    public setDesignSystemData(data: Record<string, unknown>): void { this._designSystemData = data; this._isDirty = true }
    private _variablesBuilders: StreamVariablesBuilder[] = []
    private _temporalVariablesBuilders: StreamTemporalVariablesBuilder[] = []
    private _builderState: StreamBuilderState = { } as StreamBuilderState
    private _dataInClient: StreamRenderData | undefined = undefined
    private _clientGeneration = 0
    private _dirty: boolean = false
    private _activeRefresh?: AbortController
    private _dirtyRevision = 0
    private _publishedRevision = 0
    private _refreshSettled?: Promise<void>
    private get _isDirty(): boolean { return this._dirty }
    private set _isDirty(value: boolean) {
        this._dirty = value
        if (value) { this._dirtyRevision++; this._activeRefresh?.abort() }
    }

    /** Wait until a successful refresh after a state mutation is published. */
    public async publishThroughCurrentRevision(): Promise<void> {
        const required = this._dirtyRevision
        while (this._publishedRevision < required) {
            if (this._activeRefresh) { await this._refreshSettled; continue }
            // A failed or superseded refresh may have consumed the dirty flag.
            this._dirty = true
            await this.tick()
        }
    }

    /** Confirm the target overlay is included in the last published snapshot. */
    public hasPublishedOverlay(id: string, definitionId: string): boolean {
        const overlay = this._dataInClient?.layoutData?.[`overlay:${id}`]
        return this._activeOverlays.has(id) && !!overlay && overlay.__definitionId === definitionId && !overlay['!error']
    }
    private _roles: string[] = []
    private _favorites: RoleFavorites = {}
    private _layoutStyles: Record<string, string> = {}
    private _lastTemporalRefresh = -1
    private _sharedFormulaCache: SharedFormulaCache = new Map()
    private _inventoryCacheRevision = 0
    private _trackedInventorySources?: () => string
    private _overlayInstances: Record<string, OverlayInstance> = {}
    private _activeOverlays = new Set<string>()
    private _overlayWrites: Promise<void> = Promise.resolve()
    private readonly _overlayDiagnostics = new DiagnosticQueue('overlay-mutation')
    private _unsavedOverlays = new Map<string, OverlayInstance>()
    private _overlayTransitions = new Map<string, number>()
    public overlaySaveFailure?: (error: unknown) => void
    private _overviewLayouts = new Set<string>()
    private _previewLayouts: string[] = []
    private _includePreviewLayouts = false
    private _layoutSnapshots: Record<string, any> = {}
    private _highlightedSources = new Map<string, { source: string; highlighted: OverviewCode }>()
    private readonly _overviewMetadataMarker = `__layoutOverview_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`
    public sendClientData?: (data: any, timing?: ItemActionTiming) => Promise<void>
    public timing?: (stage: string, duration: number) => void
    public profileLayoutFunctionsUntil = 0
    public operation?: (stage: string, event: string, index: number) => void
    public signal?: AbortSignal
    public moduleTimeoutMs?: number
    public directEvaluation = false
    /** Set only when all variable builders supply first-party plain data. */
    public trustedPlainContext = false

    private trace(stage: string, event: string, index: number): void {
        try { this.operation?.(stage, event, index) } catch { /* Diagnostics are optional. */ }
    }

    private throwIfCancelled(signal = this.signal): void {
        if (signal?.aborted || this.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
    }

    constructor(private apiStorage: IApiStorage) {
        this.updateState(undefined!)
    }

    public setLayoutStyles(styles: Record<string, string>) {
        this._layoutStyles = styles
        this._isDirty = true
    }

    public setRoles(roles: string[]) {
        this._roles = roles
        this._isDirty = true
    }

    public setFavorites(favorites: RoleFavorites) {
        this._favorites = favorites
        this._isDirty = true
    }

    public async toggleFavorite(role: string, layoutId: string) {
        const favorites = { ...this._favorites }
        const list: string[] = favorites[role] ?? []
        if (list.includes(layoutId)) {
            favorites[role] = list.filter(id => id !== layoutId)
        } else {
            favorites[role] = [...list, layoutId]
        }
        this._favorites = favorites
        await this.apiStorage.saveFavorites(favorites)
        this._isDirty = true
    }

    public async nextBackground(layoutId: string, settings?: SettingsState) {
        const layouts = this._builderState.layouts
        if (!layouts || !layouts[layoutId]) return

        const layout = layouts[layoutId]
        const backgrounds = backgroundList(settings)
        if (!backgrounds.length) return

        const currentIndex = backgrounds.findIndex(background => background.type === layout.backgroundType)
        const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % backgrounds.length
        layout.backgroundType = backgrounds[nextIndex].type

        this._isDirty = true
    }

    public async setBackground(layoutId: string, backgroundType: number, settings?: SettingsState) {
        const layouts = this._builderState.layouts
        const layout = layouts?.[layoutId]
        if (!layout) return

        // Accept only backgrounds available to the client. This also keeps the
        // persisted value aligned with the list shown in the extension.
        if (!backgroundList(settings).some(background => background.type === backgroundType)) return

        layout.backgroundType = backgroundType
        this._isDirty = true
    }

    public async loadFavorites() {
        this._favorites = await this.apiStorage.loadFavorites()
        this._isDirty = true
    }

    private mutateOverlay(operation: (step: Step) => Promise<void>, category = 'other'): Promise<void> {
        const result = this._overlayDiagnostics.run(category, operation);
        this._overlayWrites = result.catch(() => {});
        return result;
    }

    /** Drain ordered writes and retry the latest state of any failed overlay. */
    public async flushOverlayWrites(): Promise<void> {
        await this._overlayWrites
        for (const [id, overlay] of this._unsavedOverlays) {
            await this.mutateOverlay(async () => {
                const latest = this._unsavedOverlays.get(id)
                if (!latest) return
                await this.apiStorage.saveOverlay!(id, latest)
                if (this._unsavedOverlays.get(id) === latest) this._unsavedOverlays.delete(id)
            })
        }
    }

    public registerOverlay(id: string, definitionId: string, initialState?: Record<string, string>): Promise<void> {
        const active = this._overlayInstances[id]
        if (!this._overlayTransitions.has(id) && this._activeOverlays.has(id) && active?.definitionId === definitionId) return Promise.resolve()
        this._overlayTransitions.set(id, (this._overlayTransitions.get(id) ?? 0) + 1)
        const result = this.mutateOverlay(async step => {
            const layout = this._builderState.layouts?.[definitionId];
            if (!layout || !id || !this.apiStorage.saveOverlay) throw new Error('Overlay definition is unavailable');
            const existing = this._overlayInstances[id] ?? await step('overlay-read', async () => this.apiStorage.loadOverlay?.(id));
            if (existing?.definitionId === definitionId) { this._overlayInstances[id] = existing; this._activeOverlays.add(id); this._isDirty = true; return; }
            const overlay: OverlayInstance = existing ? { ...existing, definitionId } : {
                definitionId, state: initialState ? { ...initialState } : {}, backgroundType: 0,
            };
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, overlay));
            this._overlayInstances[id] = overlay;
            this._unsavedOverlays.delete(id);
            this._activeOverlays.add(id);
            this._isDirty = true;
        }, 'register');
        return result.finally(() => {
            const remaining = (this._overlayTransitions.get(id) ?? 1) - 1
            if (remaining) this._overlayTransitions.set(id, remaining); else this._overlayTransitions.delete(id)
        })
    }

    public overviewOverlayState(id: string, definitionId: string): Record<string, unknown> | undefined {
        const overlay = this._overlayInstances[id];
        if (!this._activeOverlays.has(id) || !overlay || overlay.definitionId !== definitionId) return undefined;
        return { ...overlay.state };
    }

    public unregisterOverlay(id: string): void { this._activeOverlays.delete(id); this._isDirty = true; }

    /** Initialize a newly opened instance from an active instance or the last closed copy. */
    public initializeOverlay(id: string, definitionId: string, sourceId?: string, snapshotId?: string): Promise<void> {
        this._overlayTransitions.set(id, (this._overlayTransitions.get(id) ?? 0) + 1)
        const result = this.mutateOverlay(async step => {
            if (!id || !this._builderState.layouts?.[definitionId] || !this.apiStorage.saveOverlay || !this.apiStorage.loadOverlay) throw new Error('Overlay definition is unavailable');
            let source: OverlayInstance | undefined;
            if (sourceId) {
                source = this._overlayInstances[sourceId];
                if (!this._activeOverlays.has(sourceId) || !source || source.definitionId !== definitionId) throw new Error('Source overlay is unavailable');
            } else if (snapshotId) {
                if (!/^[a-f0-9-]{36}$/.test(snapshotId)) throw new Error('Invalid overlay snapshot');
                source = await step('overlay-read', () => this.apiStorage.loadOverlay!(`remembered:${definitionId}:${snapshotId}`));
                if (!source || source.definitionId !== definitionId) throw new Error('Remembered overlay is unavailable');
            }
            const overlay: OverlayInstance = source
                ? { definitionId, state: structuredClone(source.state), backgroundType: source.backgroundType }
                : { definitionId, state: {}, backgroundType: 0 };
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, overlay));
            this._overlayInstances[id] = overlay;
            this._unsavedOverlays.delete(id);
            this._activeOverlays.add(id);
            this._isDirty = true;
        }, 'initialize');
        return result.finally(() => {
            const remaining = (this._overlayTransitions.get(id) ?? 1) - 1
            if (remaining) this._overlayTransitions.set(id, remaining); else this._overlayTransitions.delete(id)
        })
    }

    /** Serialize remembered copies with state writes, in close request order. */
    public rememberOverlay(id: string, definitionId: string, snapshotId: string): Promise<void> {
        return this.mutateOverlay(async step => {
            if (typeof snapshotId !== 'string' || !/^[a-f0-9-]{36}$/.test(snapshotId)) throw new Error('Invalid overlay snapshot');
            const overlay = this._overlayInstances[id] ?? await step('overlay-read', async () => this.apiStorage.loadOverlay?.(id));
            if (!overlay || overlay.definitionId !== definitionId || !this.apiStorage.saveOverlay) throw new Error('Overlay is unavailable');
            const key = `remembered:${definitionId}:${snapshotId}`;
            if (await step('snapshot-read', async () => this.apiStorage.loadOverlay?.(key))) throw new Error('Overlay snapshot already exists');
            await step('overlay-save', () => this.apiStorage.saveOverlay!(key, structuredClone(overlay)));
        }, 'remember');
    }

    public setOverlayBackground(id: string, backgroundType: number, settings?: SettingsState): Promise<void> {
        this._overlayTransitions.set(id, (this._overlayTransitions.get(id) ?? 0) + 1)
        const result = this.mutateOverlay(async step => {
            const current = this._overlayInstances[id];
            if (!current || !this.apiStorage.saveOverlay) throw new Error('Overlay is unavailable');
            if (!backgroundList(settings).some(background => background.type === backgroundType)) throw new Error('Background is unavailable');
            const next = { ...current, backgroundType };
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, next));
            this._overlayInstances[id] = next;
            this._unsavedOverlays.delete(id);
            this._isDirty = true;
        }, 'background');
        return result.finally(() => {
            const remaining = (this._overlayTransitions.get(id) ?? 1) - 1
            if (remaining) this._overlayTransitions.set(id, remaining); else this._overlayTransitions.delete(id)
        })
    }

    public changeOverlayState(id: string, key: string | Record<string, any>, value?: any, timing?: ItemActionTiming, background = false, localOnly = false, waitForSave = false): Promise<void> {
        if (!background) return this.mutateOverlay(async step => {
            const current = this._overlayInstances[id]
            if (!current || !this.apiStorage.saveOverlay) throw new Error('Overlay is unavailable')
            const next = { ...current, state: { ...current.state, ...(typeof key === 'string' ? { [key]: value } : key) } }
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, next))
            this._overlayInstances[id] = next
            if (!localOnly) this._isDirty = true
        }, 'change-state')
        if (this._overlayTransitions.has(id)) return this._overlayWrites.then(() => this.changeOverlayState(id, key, value, timing, true, localOnly, waitForSave))
        const current = this._overlayInstances[id];
        if (!current || !this._activeOverlays.has(id) || !this.apiStorage.saveOverlay) return Promise.reject(new Error('Overlay is unavailable'));
        const updates = typeof key === 'string' ? { [key]: value } : key;
        if (!this._unsavedOverlays.has(id) && Object.entries(updates).every(([name, next]) =>
            Object.prototype.hasOwnProperty.call(current.state, name) && Object.is(current.state[name], next))) return Promise.resolve();
        const state = { ...current.state, ...updates };
        const next = { ...current, state };
        this._overlayInstances[id] = next;
        this._unsavedOverlays.set(id, next);
        if (!localOnly) this._isDirty = true;
        markItemActionTiming(timing, 'state-applied');
        const saved = this.mutateOverlay(async step => {
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, next));
            markItemActionTiming(timing, 'state-persisted');
            if (this._unsavedOverlays.get(id) === next) this._unsavedOverlays.delete(id);
        }, 'background-state');
        void saved.catch(error => {
            markItemActionTiming(timing, 'state-save-failed');
            try { this.overlaySaveFailure?.(error) } catch { /* Reporting cannot break persistence. */ }
            console.error('Overlay state save failed');
        });
        return waitForSave ? saved : Promise.resolve();
    }

    /** Persist state only if the same overlay still shows the expected definition. */
    public confirmOverlayState(id: string, definitionId: string, key: string, value: unknown): Promise<void> {
        return this.mutateOverlay(async step => {
            const current = this._overlayInstances[id];
            if (!this._activeOverlays.has(id) || !current || current.definitionId !== definitionId || !this.apiStorage.saveOverlay) throw new Error('Overlay is unavailable or has changed layouts');
            const next = { ...current, state: { ...current.state, [key]: value } };
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, next));
            this._overlayInstances[id] = next;
            this._isDirty = true;
        }, 'confirm-state');
    }

    public async changeState(keyOrUpdates: string | Record<string, any>, value?: any, layoutId?: string, localOnly = false) {
        const layouts = this._builderState.layouts
        if (!layouts) return

        const showingId = layoutId ?? this._builderState.showingLayoutId
        if (layoutId && !layouts[layoutId]) throw new Error('Layout is unavailable')
        if (showingId && layouts[showingId]) {
            const layout = layouts[showingId]
            if (!layout.state) {
                layout.state = {}
            }
            if (typeof keyOrUpdates === 'object' && keyOrUpdates !== null) {
                Object.assign(layout.state, keyOrUpdates)
            } else {
                layout.state[keyOrUpdates as string] = value
            }
            if (!localOnly) this._isDirty = true
            return
        }

        for (const [id, layout] of Object.entries(layouts)) {
            if (layout.state) {
                if (typeof keyOrUpdates === 'object' && keyOrUpdates !== null) {
                    let matched = false
                    for (const [k, v] of Object.entries(keyOrUpdates)) {
                        if (k in layout.state) {
                            layout.state[k] = v
                            matched = true
                        }
                    }
                    if (matched) {
                        if (!localOnly) this._isDirty = true
                    }
                } else if (typeof keyOrUpdates === 'string' && keyOrUpdates in layout.state) {
                    layout.state[keyOrUpdates] = value
                    if (!localOnly) this._isDirty = true
                }
            }
        }
    }



    public async updateState(name: string) {
        const affectsInventory = !name || name === STORAGE_VIEW_LAST || name === STORAGE_VIEW_ITEMS || name === STORAGE_VIEW_STREAM || !this._builderState.last || !this._builderState.items || !this._builderState.layouts
        if (affectsInventory) this._inventoryCacheRevision++
        try {
        if ([TRADER_FAVORITES_KEY, TRADER_OPTIONS_KEY, TRADER_HIDDEN_KEY].includes(name)) this._isDirty = true
        if (name === STORAGE_VIEW_LAST || !this._builderState.last)
        {
            this._builderState.last = await this.apiStorage.loadLast()
            this._isDirty = true
        }
        if (name === STORAGE_VIEW_ITEMS || !this._builderState.items)
        {
            this._builderState.items = await this.apiStorage.loadItems()
            this._isDirty = true
        }
        if (name === STORAGE_VIEW_STREAM || !this._builderState.layouts)
        {
            await this._overlayWrites;
            const stream = await this.apiStorage.loadStream();
            const layouts = stream?.layouts;
            this._previewLayouts = (stream?.view ?? []).filter(id => layouts?.[id]?.stared)
            this._builderState.modules = initialSharedModules(stream?.modules);
            this._builderState.hunterModuleId = stream?.hunterModuleId ?? 'inventoryChanges';
            this._builderState.layouts = layouts;
            this._builderState.trashLayouts = stream?.trashLayouts ?? {};
            if (layouts) {
                this._builderState.computed = Object.fromEntries(
                    Object.entries(layouts).map(([k, v]) => [k, { usedVariables: getUsedVariablesInTemplateList([v.htmlTemplate, v.cssTemplate]) }])
                );
            } else {
                this._builderState.computed = {} as any
            }
            this._isDirty = true
        }
        } finally { if (affectsInventory) this._inventoryCacheRevision++ }
    }

    public async updateShowingLayoutId(showingLayoutId: string | undefined) {
        this._builderState.showingLayoutId = showingLayoutId
        this._builderState.showingModuleId = undefined
        this._isDirty = true
    }

    public async updateShowingModuleId(showingModuleId: string | undefined) {
        this._builderState.showingModuleId = showingModuleId
        this._builderState.showingLayoutId = undefined
        this._isDirty = true
    }

    public setUsedLayouts(usedLayouts: string[]) {
        const previous = new Set(this._builderState.usedLayouts ?? []);
        const next = new Set(usedLayouts);
        if (previous.size === next.size && [...next].every(id => previous.has(id))) return;
        this._builderState.usedLayouts = usedLayouts
        this._isDirty = true
    }

    public setAdditionalLayouts(ids: string[]) {
        const next = new Set(ids)
        if (next.size === this._overviewLayouts.size && [...next].every(id => this._overviewLayouts.has(id))) return
        this._overviewLayouts = next
        this._isDirty = true
    }

    public setIncludePreviewLayouts(enabled: boolean) {
        if (this._includePreviewLayouts === enabled) return
        this._includePreviewLayouts = enabled
        this._isDirty = true
    }

    public requestRefresh() {
        this._isDirty = true
    }

    public getSavedLayouts(): StreamSavedLayoutSet {
        return this._builderState.layouts ?? {}
    }

    public addBuilder(builder: StreamVariablesBuilder) {
        this.trustedPlainContext = false
        this._trackedInventorySources = undefined
        this._variablesBuilders.push(builder)
        this._isDirty = true
        builder.onChanged = async () => { this._isDirty = true; if (builder.getName() === 'last' || builder.getName() === 'inventory') this._inventoryCacheRevision++ }
    }

    public addTemporalBuilder(builder: StreamTemporalVariablesBuilder) {
        this.trustedPlainContext = false
        this._trackedInventorySources = undefined
        this._temporalVariablesBuilders.push(builder)
        this._isDirty = true
        builder.onTemporalChanged = async () => { this._isDirty = true }
    }

    /** Enable only after installing the owned standalone sources and their revision counters. */
    public trackInventorySources(revisions: () => string): void { this._trackedInventorySources = revisions }

    public async getVariablesAndData(overrides?: StreamSavedLayoutSet, validatingId?: string, requestedLayouts?: ReadonlySet<string>, signal = this.signal): Promise<{ variables: StreamStateVariablesSet, renderData: StreamRenderData, layoutVariables: Record<string, StreamStateVariable[]>, sharedFormulaVariables: StreamStateVariable[] }>
    {
        const refreshStarted = performance.now();
        this.throwIfCancelled(signal)
        const set: StreamStateVariablesSet = { single: {}, temporal: {} };
        for (const [index, builder] of this._variablesBuilders.entries()) {
            this.trace('builder', 'start', index)
            const started = performance.now()
            try { set.single[builder.getName()] = await builder.getVariables(this._builderState) }
            finally { try { this.timing?.(`builder.${index}`, performance.now() - started) } catch {} this.trace('builder', 'complete', index) }
            this.throwIfCancelled(signal)
        }
        for (const [index, builder] of this._temporalVariablesBuilders.entries()) {
            const source = builder.getTemporalName()
            this.trace('temporal', 'start', index)
            const started = performance.now()
            let vars
            try { vars = await builder.getTemporalVariables(this._builderState) }
            finally { try { this.timing?.(`temporal.${index}`, performance.now() - started) } catch {} this.trace('temporal', 'complete', index) }
            this.throwIfCancelled(signal)
            set.single[source] = vars as any
            set.temporal[source] = vars
        }
        const { renderData, formulaVariables, sharedFormulaVariables, layoutVariables } = await this.calculateData({ ...(this._builderState.layouts ?? {}), ...(overrides ?? {}) }, this._builderState.showingLayoutId, set, validatingId, requestedLayouts, signal);
        this.throwIfCancelled(signal)
        const refreshDuration = Math.max(0, performance.now() - refreshStarted).toFixed(1);
        for (const data of Object.values(renderData.layoutData)) data.__layoutRefreshDurationMs = refreshDuration;
        const allFormulaVariables = [...sharedFormulaVariables, ...(formulaVariables ?? [])]
        if (allFormulaVariables.length) {
            set.single.formula = allFormulaVariables;
        }
        return { variables: set, renderData, layoutVariables, sharedFormulaVariables };
    }

    private async calculateData(layouts: StreamSavedLayoutSet, showingLayoutId: string | undefined, variables: StreamStateVariablesSet, validatingId?: string, requestedLayouts?: ReadonlySet<string>, signal = this.signal): Promise<{ renderData: StreamRenderData, formulaVariables: StreamStateVariable[] | undefined, sharedFormulaVariables: StreamStateVariable[], layoutVariables: Record<string, StreamStateVariable[]> }> {
        // A layout may request snapshots of other layouts without depending on a
        // particular built-in layout or opening an overlay for each target.
        const subscribed = new Set<string>()
        if (requestedLayouts) {
            const expanded = new Set(requestedLayouts)
            const include = (layout: StreamSavedLayout, state: Record<string, any>) => {
                const ids = Array.isArray(state.layoutSnapshotIds) ? state.layoutSnapshotIds : [state.layoutSnapshotIds]
                for (const id of ids) if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(layouts, id)) { expanded.add(id); subscribed.add(id) }
            }
            for (const [id, layout] of Object.entries(layouts)) if (expanded.has(id)) include(layout, layout.state ?? {})
            for (const [id, overlay] of Object.entries(this._overlayInstances)) {
                const layout = layouts[overlay.definitionId]
                if (this._activeOverlays.has(id) && layout && expanded.has(overlay.definitionId)) include(layout, overlay.state)
            }
            requestedLayouts = expanded
        }
        const vars = Object.values(variables.single).flat();
        const data = Object.fromEntries(vars.filter(v => !v.isImage).map(v => [v.name, v.value]));
        const sharedImages = Object.fromEntries(Object.entries(variables.single).filter(([source]) => source !== 'layout').flatMap(([, entries]) => entries.filter(v => v.isImage).map(v => [v.name, v.value])));
        data.img = sharedImages;
        const commonImageConflict = Object.prototype.hasOwnProperty.call(data, 'image') || (this._builderState.modules ?? []).some(module => module.id === 'image');
        if (!commonImageConflict) data.image = sharedImages;
        const tObj = Object.fromEntries(Object.values(variables.temporal).flat().map(v => [v.name, v.value]))
        const layoutsToRender: StreamRenderLayoutSet = Object.fromEntries(Object.entries(layouts).map(([k, v]) => [k, savedToRenderLayout(v)]));

        const oldVars = variables.single['formula']?.map(v => v.name) ?? [];
        const layoutVars = variables.single['layout']?.map(v => v.name) ?? [];
        const vObj = Object.fromEntries(Object.entries(data).filter(([k, v]) => !oldVars.includes(k) && !layoutVars.includes(k)));

        const backDarkFormulaObj: object = Object.fromEntries(Object.entries(vObj)
            .filter(([, value]) => typeof value === 'string' && value.startsWith('=') && parseFormula(value.slice(1)).usedVariables.has('backDark')));
        const vObjNoBackDark = Object.fromEntries(Object.entries(vObj).filter(([k]) => !Object.keys(backDarkFormulaObj).includes(k)));
        this.trace('common', 'start', 0)
        const commonStarted = performance.now()
        const commonData: StreamRenderObject = computeFormulas(vObjNoBackDark, tObj);
        commonData.designSystemData = this._designSystemData as any;
        commonData.layoutNavigation = {
            layouts: [
                ...Object.entries(layouts).map(([id, layout]) => ({ id, name: layout.name, author: layout.author ?? '', description: layout.description ?? '', roles: layout.roles ?? [], readonly: !!layout.readonly })),
                ...(this.apiStorage.clientLayoutNavigation ?? this._connectedClientLayouts).filter(layout => !Object.prototype.hasOwnProperty.call(layouts, layout.id)),
            ],
            trash: Object.entries(this._builderState.trashLayouts ?? {}).map(([id, layout]) => ({ id, name: layout.name, author: layout.author ?? '' })),
            roles: [...new Set([...this._roles, 'pilot', 'design', 'tools'])],
            favorites: Object.fromEntries(Object.entries(this._favorites).map(([role, favorites]) => [role, [...favorites]])),
            canManage: this.apiStorage.traderSourceMode === 'standalone',
        } as any;
        const sourceInputs: StreamRenderObject = {};
        if (Object.values(layouts).some(layout => layout.htmlTemplate?.includes('data-chat-trade'))) {
            try { commonData.chatTradeNotifications = await this.apiStorage.loadTradeNotifications?.() ?? [] }
            catch { commonData.chatTradeNotificationError = 'Trade notifications are unavailable.' }
        }
        const streamVariableMetadata: Record<string, { source: string; description: string }> = {};
        for (const [source, entries] of Object.entries(variables.single)) {
            if (!source || source === 'formula' || source === 'layout') continue;
            for (const entry of entries) {
                if (entry.isImage || (typeof entry.value === 'string' && entry.value.startsWith('='))) continue;
                if (!Object.prototype.hasOwnProperty.call(commonData, entry.name)) continue;
                sourceInputs[entry.name] = commonData[entry.name];
                streamVariableMetadata[entry.name] = { source, description: entry.description ?? '' };
            }
        }
        sourceInputs.layoutNavigation = commonData.layoutNavigation;
        sourceInputs.designSystemData = commonData.designSystemData;
        streamVariableMetadata.designSystemData = { source: 'design-systems', description: 'Design systems, their selected system, and trash.' };
        streamVariableMetadata.layoutNavigation = { source: 'layouts', description: 'Available layouts, trash, roles, and favorites.' };
        try { this.timing?.('stream.common', performance.now() - commonStarted) } catch { /* Diagnostics are optional. */ }
        this.trace('common', 'complete', 0)
        commonData.hunterInventoryModuleId = this._builderState.hunterModuleId ?? 'inventoryChanges';
        commonData.traderItemMetadata = (this._builderState.items?.map ?? {}) as any;
        sourceInputs.hunterInventoryModuleId = commonData.hunterInventoryModuleId;
        streamVariableMetadata.hunterInventoryModuleId = { source: 'settings', description: '' };
        sourceInputs.traderItemMetadata = commonData.traderItemMetadata;
        streamVariableMetadata.traderItemMetadata = { source: 'items', description: '' };
        const inventoryHistory = commonData.inventoryHistory;
        if (!Array.isArray(inventoryHistory) || !inventoryHistory.some((entry: any) => entry && entry.log === undefined && Array.isArray(entry.itemlist))) {
            commonData.inventorySourceError = this.apiStorage.traderSourceMode === 'standalone'
                ? 'No inventory is available. Sign in and refresh inventory in client Settings.'
                : 'No inventory is available. Connect the extension and refresh the items page.';
        }
        let trader: Awaited<ReturnType<NonNullable<IApiStorage['loadTraderState']>>>
        const needsLegacyTrader = Object.values(layouts).some(layout => /\btraderAuction(?:Error|State)?\b|data-trader-auction/.test([layout.htmlTemplate, layout.cssTemplate, layout.formulaJavaScript].join(' ')));
        if (this.apiStorage.loadTraderState) {
            try { trader = await this.apiStorage.loadTraderState() } catch { trader = undefined }
            if (trader && Array.isArray(trader.favorites)) {
                commonData.traderSource = trader as any;
                sourceInputs.traderSource = trader as any;
                streamVariableMetadata.traderSource = { source: 'trader', description: '' };
            }
            else commonData.traderSourceError = this.apiStorage.traderSourceMode === 'extension'
                ? 'Trader favorites are unavailable. Open the Trader dashboard in the extension and try again.'
                : 'Trader favorites could not be loaded. Retry the client stream.';
        }
        const modulesStarted = performance.now()
        this.throwIfCancelled(signal)
        let trackedInventoryRevision: string | undefined
        let trackedHistoryRevision: string | undefined
        if (this.trustedPlainContext && this._trackedInventorySources) try { trackedHistoryRevision = this._trackedInventorySources(); trackedInventoryRevision = JSON.stringify([this._inventoryCacheRevision, trackedHistoryRevision]) } catch { /* Use validation when tracking is unavailable. */ }
        const directCacheSafe = this.directEvaluation && !validatingId && !!requestedLayouts && Object.entries(layouts)
            .filter(([id]) => requestedLayouts.has(id)).every(([, layout]) => isAuditedDirectLayout(layout.formulaJavaScript) || (!!layout.formulaJavaScript && this.apiStorage.cacheSafeLayoutSources?.includes(layout.formulaJavaScript) === true))
        const moduleResults = await evaluateSharedModulesAsync(this._builderState.modules ?? [], commonData, this._sharedFormulaCache, (event, index) => this.trace('module', event, index), { signal, timeoutMs: this.moduleTimeoutMs, timing: this.timing, trustedPlainContext: this.trustedPlainContext, trackedInventoryRevision, trackedHistoryRevision, directEvaluation: this.directEvaluation, directCacheSafe });
        try { this.timing?.('stream.modules', performance.now() - modulesStarted) } catch { /* Diagnostics are optional. */ }
        Object.assign(commonData, moduleResults.outputs, { sharedModuleErrors: moduleResults.errors });
        const hunterModuleId = this._builderState.hunterModuleId ?? 'inventoryChanges';
        commonData.hunterItemsOutput = moduleResults.outputs[hunterModuleId];
        commonData.hunterItemsError = moduleResults.errors[hunterModuleId] ?? '';
        if (this.apiStorage.loadTraderState && needsLegacyTrader) {
            const history = commonData.inventoryHistory
            const newest: any = Array.isArray(history) ? [...history].reverse().find((entry: any) => entry && entry.log === undefined && Array.isArray(entry.itemlist)) : undefined
            if (!newest) {
                commonData.traderAuctionError = commonData.inventorySourceError
            } else {
                if (!trader || !Array.isArray(trader.favorites)) {
                    commonData.traderAuctionError = commonData.traderSourceError
                } else {
                    try {
                        const raw = newest.itemlist.map((item: any) => ({ data: item }))
                        const enriched = computeEnrichedItems(raw, trader.options, this._builderState.items?.map ?? {}, null, undefined, trader.hidden, false)
                        commonData.traderAuction = { auction: newest.itemlist.filter((item: any) => item.c === 'AUCTION'), owned: sortOwnedItems(enriched, { mode: 'standard', sortType: SORT_VALUE_DESCENDING }, this._builderState.items?.map ?? {}).map(item => item.data), favorites: trader.favorites } as any
                    } catch {
                        commonData.traderAuctionError = 'Trader inventory could not be processed. Refresh inventory and retry the client stream.'
                    }
                }
            }
        }
        const sharedImageConflict = commonImageConflict || Object.prototype.hasOwnProperty.call(moduleResults.outputs, 'image');
        const sharedFormulaVariables: StreamStateVariable[] = Object.entries(moduleResults.outputs).flatMap(([id, value]) => [
            { name: id, value, moduleId: id },
            ...(value && typeof value === 'object' && !Array.isArray(value)
                ? Object.entries(value).map(([name, nested]) => ({ name: `${id}.${name}`, value: nested, moduleId: id })) : [])
        ]);
        const layoutTuple: [string, StreamStateVariable[], StreamRenderObject][] = []
        const refreshResults = new Map<string, { key: string; variables: StreamStateVariable[] }>()
        let rows: { name: string; value: string }[] | undefined
        let sliceStarted = performance.now()
        let layoutIndex = 0
        const conversations = new Map<string, Promise<Record<string, unknown>>>()
        let versionStream: Promise<StreamStateIn> | undefined;
        const work: [string, StreamSavedLayout, string][] = Object.entries(layouts).map(([id, layout]) => [id, layout, id]);
        for (const [overlayId, overlay] of Object.entries(this._overlayInstances)) {
            if (!this._activeOverlays.has(overlayId)) continue;
            const definition = layouts[overlay.definitionId];
            if (definition) work.push([`overlay:${overlayId}`, { ...definition, state: overlay.state, backgroundType: overlay.backgroundType }, overlay.definitionId]);
        }
        // Producers run before consumers so subscriptions see current data;
        // self-inspection uses the last completed snapshot.
        const usesCatalog = (layout: StreamSavedLayout) => !!layout.builtinDataSources?.includes('layoutCatalog') || /\b(?:layoutCatalog|layoutSnapshots|globalThis|this|eval)\b/.test([layout.formulaJavaScript, layout.htmlTemplate, layout.cssTemplate].join(' ')) || !!layout.state?.layoutSnapshotIds;
        work.sort((a, b) => Number(usesCatalog(a[1])) - Number(usesCatalog(b[1])))
        const useCatalog = work.some(([, layout, definitionId]) => usesCatalog(layout) && (!requestedLayouts || requestedLayouts.has(definitionId)))
        const catalog = useCatalog ? Object.entries(layouts).map(([id, layout]) => {
            const source = JSON.stringify([layout.formulaJavaScript, layout.cssTemplate, layout.htmlTemplate])
            let cached = this._highlightedSources.get(id)
            if (!cached || cached.source !== source) { cached = { source, highlighted: highlightOverviewCode(layout) }; this._highlightedSources.set(id, cached) }
            return { id, name: layout.name, clonedFrom: layout.clonedFrom, author: layout.author, description: layout.description, lastModified: layout.lastModified, readonly: !!layout.readonly, purpose: layout.purpose ?? 'normal', resizeMode: layout.resizeMode ?? 'scale', roles: layout.roles ?? [], dependencies: layout.dependencies ?? [], formulaJavaScript: layout.formulaJavaScript ?? '', htmlTemplate: layout.htmlTemplate ?? '', cssTemplate: layout.cssTemplate ?? '', images: layout.images ?? [], highlightedSource: cached.highlighted }
        }) : []
        if (useCatalog) for (const id of this._highlightedSources.keys()) if (!Object.prototype.hasOwnProperty.call(layouts, id)) this._highlightedSources.delete(id)
        if (!requestedLayouts && useCatalog) for (const [, layout] of work) {
            const ids = Array.isArray(layout.state?.layoutSnapshotIds) ? layout.state!.layoutSnapshotIds : [layout.state?.layoutSnapshotIds]
            for (const id of ids) if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(layouts, id)) subscribed.add(id)
        }
        const snapshotKeys = new Set(subscribed)
        for (const [id, overlay] of Object.entries(this._overlayInstances)) if (this._activeOverlays.has(id) && subscribed.has(overlay.definitionId)) snapshotKeys.add(`overlay:${id}`)
        const snapshots: Record<string, any> = useCatalog ? Object.fromEntries(Object.entries(this._layoutSnapshots).filter(([id]) => snapshotKeys.has(id))) : {}
        for (const [id, layout, definitionId] of work) {
            this.throwIfCancelled(signal)
            const currentIndex = layoutIndex++
            if (requestedLayouts && !requestedLayouts.has(definitionId) && id !== validatingId) continue
            this.trace('layout', 'start', currentIndex)
            if (performance.now() - sliceStarted >= 16) {
                await yieldToEvents()
                sliceStarted = performance.now()
            }
            const state = layout.state ?? {};
            const conversationTarget = typeof state.conversationTarget === 'string' ? state.conversationTarget : '';
            let conversationData: Record<string, unknown> = { target: conversationTarget, messages: [], status: { state: 'ready' } };
            if (conversationTarget && this.apiStorage.loadLayoutConversation && this.apiStorage.loadLayoutAgentStatus) {
                let pending = conversations.get(conversationTarget);
                if (!pending) {
                    pending = Promise.all([this.apiStorage.loadLayoutConversation(conversationTarget), this.apiStorage.loadLayoutAgentStatus(conversationTarget)])
                        .then(([messages, status]) => ({ target: conversationTarget, messages, status, elapsedSeconds: status.state === 'updating' && status.startedAt ? Math.max(0, Math.floor((Date.now() - status.startedAt) / 1000)) : 0 }))
                        .catch(error => ({ target: conversationTarget, messages: [], status: { state: 'error', detail: error instanceof Error ? error.message : String(error) } }));
                    conversations.set(conversationTarget, pending);
                }
                conversationData = await pending;
            }
            let layoutVersionData: Record<string, unknown> = { error: 'Open this comparison from Customization chat to select a layout.', versions: [], changes: [] };
            if (typeof state.layoutDiffTarget === 'string' && state.layoutDiffTarget) {
                try {
                    const stream = await (versionStream ??= this.apiStorage.loadStream());
                    layoutVersionData = layoutVersionDiff(stream.layouts[state.layoutDiffTarget], stream.layoutEditing?.[state.layoutDiffTarget], state.layoutDiffFirst, state.layoutDiffSecond);
                } catch (error) { layoutVersionData = { error: `Could not load versions: ${error instanceof Error ? error.message : String(error)}. Please retry.`, versions: [], changes: [] }; }
            }
            const backDark = getBackgroundSpec(layout.backgroundType)?.dark ?? false;
            const imageAssets = { ...sharedImages, ...Object.fromEntries((layout.images ?? []).map(v => [v.name, v.value])) };
            const namespaceConflict = sharedImageConflict || Object.prototype.hasOwnProperty.call(state, 'image');
            const needsRows = usesCommonVariables(definitionId, layout, layouts['entropiaflow.variables'])
                && (showingLayoutId === id || id === validatingId || requestedLayouts?.has(definitionId) || this._builderState.usedLayouts?.includes(definitionId) || this._overviewLayouts.has(definitionId));
            if (needsRows) rows ??= commonVariableRows(sourceInputs);
            const hasCatalog = usesCatalog(layout)
            const backComputed = computeFormulas({ ...commonData, conversationData: conversationData as any, layoutVersionData: layoutVersionData as any, ...(needsRows && !Object.prototype.hasOwnProperty.call(commonData, 'variableRows') ? { variableRows: rows! } : {}), ...(needsRows && !Object.prototype.hasOwnProperty.call(commonData, 'streamVariables') ? { streamVariables: sourceInputs } : {}), ...(needsRows && !Object.prototype.hasOwnProperty.call(commonData, 'streamVariableMetadata') ? { streamVariableMetadata } : {}), ...(hasCatalog ? { layoutCatalog: catalog as any, layoutSnapshots: snapshots } : {}), img: imageAssets, ...(!namespaceConflict ? { image: imageAssets } : {}), backDark, ...backDarkFormulaObj, ...state }, tObj);
            const failedDependency = layout.dependencies?.find(dependency =>
                !Object.prototype.hasOwnProperty.call(moduleResults.outputs, dependency))
            const layoutStarted = performance.now()
            const source = layout.formulaJavaScript ?? ''
            const shareable = this.trustedPlainContext && id !== validatingId && !failedDependency &&
                (source === huntingLayout.formulaJavaScript || hasCacheableFormulaSyntax(source))
            const key = shareable ? dataSnapshot([state, backDark, namespaceConflict]) : undefined
            const previous = key === undefined ? undefined : refreshResults.get(definitionId)
            let reused: StreamStateVariable[] | undefined
            if (previous && previous.key === key) {
                try { reused = structuredClone(previous.variables) } catch { /* Recalculate values that cannot be cloned. */ }
            }
            const layoutVariables = failedDependency
                ? [{ name: '!error', value: `Layout ${layout.name} requires module ${failedDependency}: ${moduleResults.errors[failedDependency] ?? 'module is missing'}` }]
                : reused ?? await this.getLayoutVariables(backComputed, layout, id === validatingId ? 1000000 : undefined, currentIndex, signal);
            if (reused) try { this.timing?.('layout.reuse', 0) } catch { /* Optional diagnostics. */ }
            if (!reused && key !== undefined && !layoutVariables.some(variable => variable.name === '!error')) {
                try { refreshResults.set(definitionId, { key, variables: structuredClone(layoutVariables) }) } catch { /* Recalculate values that cannot be cloned. */ }
            }
            try { this.timing?.('layout.calculate', performance.now() - layoutStarted) } catch { /* Diagnostics are optional. */ }
            try { this.timing?.(`layout.${currentIndex}.total`, performance.now() - layoutStarted) } catch { /* Diagnostics are optional. */ }
            const layoutObj: StreamRenderObject = {
                ...Object.fromEntries(layoutVariables.map(v => [v.name, v.value])),
                conversationData: conversationData as any,
                layoutVersionData: layoutVersionData as any,
                backDark,
                ...Object.fromEntries(Object.entries(backComputed).filter(([k]) => Object.keys(backDarkFormulaObj).includes(k))),
                ...state
            };
            if (id.startsWith('overlay:')) { layoutObj.__backgroundType = layout.backgroundType; layoutObj.__definitionId = definitionId; }
            const layoutError = layoutVariables.find(variable => variable.name === '!error')?.value;
            if (layoutError) layoutObj.__layoutError = String(layoutError);
            if (needsRows
                && !Object.prototype.hasOwnProperty.call(layoutObj, 'variableRows')) {
                rows ??= commonVariableRows(commonData);
                layoutObj.variableRows = rows;
            }
            if (needsRows && !Object.prototype.hasOwnProperty.call(layoutObj, 'streamVariables')) layoutObj.streamVariables = backComputed.streamVariables;
            if (needsRows && !Object.prototype.hasOwnProperty.call(layoutObj, 'streamVariableMetadata')) layoutObj.streamVariableMetadata = backComputed.streamVariableMetadata;
            const imageConflict = namespaceConflict || layoutVariables.some(v => v.name === 'image');
            layoutObj.img = imageAssets;
            if (!imageConflict) layoutObj.image = imageAssets;
            else layoutObj.__imageNamespaceError = 'The name image is already used. Rename that value to use image.name; img.name remains available.';
            if (hasCatalog) { layoutObj.layoutCatalog = catalog as any; layoutObj.layoutSnapshots = snapshots as any; }
            layoutTuple.push([id, layoutVariables, layoutObj]);
            if (useCatalog && snapshotKeys.has(id)) {
                const snapshotData: Record<string, any> = { ...backComputed, ...layoutObj };
                // Catalogs are inputs, not a nested copy of every prior catalog.
                delete snapshotData.layoutCatalog; delete snapshotData.layoutSnapshots;
                const inputs = Object.entries(variables.single).filter(([source]) => source !== 'layout' && source !== 'formula').flatMap(([source, entries]) => entries.filter(v => !v.isImage).map(v => ({ source, name: v.name, value: snapshotData[v.name], description: v.description })));
                const locals = layoutVariables.map(v => ({ source: 'local', name: v.name, value: v.value, description: v.description }));
                const snapshotVariables = [...inputs, ...sharedFormulaVariables.map(v => ({ source: v.moduleId ? `module:${v.moduleId}` : 'local', name: v.name, value: v.value, description: v.description })), ...locals];
                const recursiveNames = new Set(layoutVariables.filter(v => containsRecursiveOverviewRow(v.value, v.name, this._overviewMetadataMarker)).map(v => v.name));
                const referencedVariables = overviewRows(layout, snapshotData, snapshotVariables, state).map(row => ({
                    ...row, [this._overviewMetadataMarker]: true,
                    ...(row.source === 'local' && recursiveNames.has(row.name) && row.copyValue && row.copyValue.length > 256
                        ? { copyValue: `${row.copyValue.slice(0, 256)}…`, copyValueTruncated: true } : {}),
                }));
                snapshots[id] = { definitionId, data: snapshotData, variables: snapshotVariables, referencedVariables, state };
            }
            this.trace('layout', 'complete', currentIndex)
        }
        const layoutData: Record<string, StreamRenderObject> = Object.fromEntries(layoutTuple.map(([id,, obj]) => [id, obj]));
        if (useCatalog) { this.throwIfCancelled(signal); this._layoutSnapshots = snapshots; }
        const renderData: StreamRenderData = { commonData, layoutData, layouts: layoutsToRender };

        let formulaVariables: StreamStateVariable[] | undefined = undefined;
        const showingModuleId = this._builderState.showingModuleId
        if (showingModuleId) {
            const error = moduleResults.errors[showingModuleId]
            const output = moduleResults.outputs[showingModuleId]
            formulaVariables = error ? [{ name: '!error', value: error, isSelectedModuleVariable: true, moduleId: showingModuleId }] :
                output && typeof output === 'object' && !Array.isArray(output)
                    ? Object.entries(output).map(([name, value]) => ({ name, value, isSelectedModuleVariable: true, moduleId: showingModuleId })) : []
        } else if (showingLayoutId) {
            formulaVariables = layoutTuple.find(([id]) => id === showingLayoutId)?.[1];
        }

        return { renderData, formulaVariables, sharedFormulaVariables, layoutVariables: Object.fromEntries(layoutTuple.map(([id, vars]) => [id, vars])) };
    }

    public async validateLayout(id: string, candidate: StreamSavedLayout): Promise<void> {
        const { renderData } = await this.getVariablesAndData({ [id]: candidate }, id, new Set([id]))
        const error = renderData.layoutData[id]?.['!error']
        if (error) throw new Error(String(error))
    }

    private async getLayoutVariables(context: any, layout?: StreamSavedLayout, maxSteps?: number, index = 0, signal = this.signal): Promise<StreamStateVariable[]> {
        const jsCode = layout?.formulaJavaScript;
        if (!jsCode?.trim()) return [];
    
        try {
            this.throwIfCancelled(signal)
            if (this.directEvaluation) {
                const started = performance.now()
                try { return executeDirectJavaScript(jsCode, context, true) }
                finally { try { this.timing?.(`layout.${index}.direct`, performance.now() - started) } catch { /* Optional diagnostics. */ } }
            }
            // Validation has a stricter interpreter step budget. Keep that contract
            // unless native execution can enforce the same bound.
            if (maxSteps === undefined) {
                const nativeStarted = performance.now()
                const native = await tryEvaluateNativeLayout(jsCode, context, { signal });
                this.throwIfCancelled(signal)
                try { this.timing?.(`layout.${index}.${native === undefined ? 'fallback' : 'native'}`, performance.now() - nativeStarted) } catch { /* Diagnostics are optional. */ }
                if (native !== undefined) return native;
            }
            return executeLayoutJavaScript(jsCode, context, maxSteps, this.timing ? (stage, duration) => this.timing?.(`layout.${index}.${stage}`, duration) : undefined, Date.now() < this.profileLayoutFunctionsUntil)
        } catch (e) {
            if (e?.name === 'AbortError') throw e;
            return [{ name: '!error', value: e.message }];
        }
    }

    private async sendDataToClient(data: StreamRenderData, timing?: ItemActionTiming) {
        const target = timing?.editorTarget
        const view: any = target && (data.layoutData[`overlay:${target.overlayId}`] as any)?.ownedView
        const field = target?.field ?? ''
        const name = field.slice(field.indexOf(':') + 1)
        const matches = (row: any) => row?.base === name && (field.startsWith('row:') ? row.markupEditing === true : field.startsWith('markup:') && row.detailMarkupEditing === true)
        const rows = Array.isArray(view?.rows) ? view.rows : []
        const groups = Array.isArray(view?.groups) ? view.groups : []
        const verified = target && this._overlayInstances[target.overlayId]?.state?.ownedEditField === field && (rows.some(matches) || groups.some((group: any) => Array.isArray(group.rows) && group.rows.some(matches))) ? timing : undefined
        let stageStart = performance.now()
        const wholeValue = Symbol('wholeValue');
        function buildKeyTree(used: Set<string>) {
            const tree: any = Object.create(null);
            for (const key of used) {
                const parts = key.split('.');
                let current = tree;
                for (const part of parts) {
                    current = current[part] ??= Object.create(null);
                }
                current[wholeValue] = true;
            }
            return tree;
        }
        function filterObject(data: any, keyTree: any): any {
            if (keyTree[wholeValue]) return data;
            if (typeof data !== 'object' || data === null) return data;
        
            return Object.fromEntries(
                Object.entries(keyTree)
                    .filter(([k]) => k in data)
                    .map(([k, subTree]) => [k, typeof subTree === 'object' && Object.keys(subTree as object).length === 0 ? data[k] : filterObject(data[k], subTree)])
            );
        }

        const computed = this._builderState.computed ?? {}
        const usedLayouts = this._builderState.usedLayouts ?? []
        const usedVariables = new Set(Object.entries(computed).filter(([id]) => usedLayouts.includes(id)).map(([,v]) => v.usedVariables ?? []).flat())
        const keyTree = buildKeyTree(usedVariables);

        const renderData: StreamRenderData = {
            layouts: Object.fromEntries(Object.entries(data.layouts).map(([id, layout]) => [id, this._layoutStyles[id] ? { ...layout, cssTemplate: `${this._layoutStyles[id]}\n${layout.cssTemplate ?? ''}` } : layout])),
            layoutData: Object.fromEntries(Object.entries(data.layoutData)
                .filter(([id]) => usedLayouts.includes(id) || (id.startsWith('overlay:') && usedLayouts.includes(this._overlayInstances[id.slice(8)]?.definitionId)))
                .map(([id, data]) => {
                    const sourceId = id.startsWith('overlay:') ? this._overlayInstances[id.slice(8)]?.definitionId : id;
                    const usedLayoutVariables = computed[sourceId]?.usedVariables
                    if (!usedLayoutVariables?.length) return [id, id.startsWith('overlay:') ? { __backgroundType: data.__backgroundType, __definitionId: data.__definitionId } : {}]
                    const filtered = filterObject(data, keyTree);
                    if (id.startsWith('overlay:')) { filtered.__backgroundType = data.__backgroundType; filtered.__definitionId = data.__definitionId; }
                    return [id, filtered]
                })),
            commonData: filterObject(data.commonData, keyTree),
            roles: this._roles,
            favorites: this._favorites,
        }
        markPublicationTiming(verified, 'filter', performance.now() - stageStart)
        stageStart = performance.now()
        const delta = getDelta(this._dataInClient, renderData)
        markPublicationTiming(verified, 'delta', performance.now() - stageStart)
        if (delta) {
            const generation = this._clientGeneration
            stageStart = performance.now()
            const nextData = applyDelta(this._dataInClient, delta)
            markPublicationTiming(verified, 'builder-snapshot', performance.now() - stageStart)
            await this.sendClientData?.(delta, verified)
            if (generation !== this._clientGeneration) throw new DOMException('Stream client connection changed during publication', 'AbortError')
            this._dataInClient = nextData
        }
    }

    public clearClientData(code: WebSocketStateCode) {
        if (code === WebSocketStateCode.connected) {
            // it is a new client, send all data next time
            this._clientGeneration++
            this._dataInClient = undefined
            this._isDirty = true
        }
    }

    public onDataChanged?: (variables: StreamStateVariablesSet, renderData: StreamRenderData, layoutVariables: Record<string, StreamStateVariable[]>, sharedFormulaVariables: StreamStateVariable[]) => Promise<void>

    public async loop() {
        while (true)
        {
            await this.tick();
            // Yield to browser events even when a calculation takes longer than
            // the temporal refresh interval; otherwise the loop never rests.
            await new Promise(resolve => setTimeout(resolve, 200));
        }
    }

    public async tick(now = Date.now(), actionTiming?: import('../../stream/itemActionTiming').ItemActionTiming): Promise<boolean> {
        if (this._activeRefresh) return false;
        const hasTemporalBuilders = this._temporalVariablesBuilders.length > 0;
        const shouldRefreshTemporal = hasTemporalBuilders && (this._lastTemporalRefresh === -1 || now - this._lastTemporalRefresh >= 1000);

        if (!this._isDirty && !shouldRefreshTemporal) {
            return false;
        }

        const revision = this._dirtyRevision
        this._isDirty = false;
        if (shouldRefreshTemporal) {
            this._lastTemporalRefresh = now;
        }

        const refresh = new AbortController()
        this._activeRefresh = refresh
        let finishRefresh!: () => void
        this._refreshSettled = new Promise<void>(resolve => { finishRefresh = resolve })
        const abort = () => refresh.abort()
        this.signal?.addEventListener('abort', abort, { once: true })
        if (this.signal?.aborted) abort()
        try {
            const started = performance.now();
            markItemActionTiming(actionTiming, 'calculation-start');
            const requested = new Set([...(this._builderState.usedLayouts ?? []), ...this._overviewLayouts]);
            if (this._includePreviewLayouts) for (const id of this._previewLayouts) requested.add(id);
            if (this._builderState.showingLayoutId) requested.add(this._builderState.showingLayoutId);
            const { variables, renderData, layoutVariables, sharedFormulaVariables } = await this.getVariablesAndData(undefined, undefined, requested, refresh.signal);
            markItemActionTiming(actionTiming, 'calculation-end');
            this.throwIfCancelled(refresh.signal)
            try { this.timing?.('stream.calculate', performance.now() - started) } catch { /* Diagnostics are optional. */ }
            if (this.onDataChanged)
                await this.onDataChanged(variables, renderData, layoutVariables, sharedFormulaVariables);
            this.throwIfCancelled(refresh.signal)
            const sending = performance.now();
            markItemActionTiming(actionTiming, 'publish-start');
            this.trace('publish', 'start', 0)
            try { await this.sendDataToClient(renderData, actionTiming); }
            finally { this.trace('publish', 'complete', 0); try { this.timing?.('stream.delta', performance.now() - sending) } catch { /* Diagnostics are optional. */ } }
            if (!refresh.signal.aborted) this._publishedRevision = Math.max(this._publishedRevision, revision)
            return true;
        } catch (error) {
            if (error?.name === 'AbortError' && refresh.signal.aborted && !this.signal?.aborted) return false
            throw error
        } finally {
            this.signal?.removeEventListener('abort', abort)
            if (this._activeRefresh === refresh) this._activeRefresh = undefined
            finishRefresh()
        }
    }
}

export {
    IApiStorage,
    StreamDataBuilder
}
