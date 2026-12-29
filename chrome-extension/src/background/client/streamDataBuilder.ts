import { INVENTORY_CHANGE_ID, OLD_INVENTORY_CHANGE_ID, migrateInventoryChangeId } from '../../stream/inventoryChangeMigration'
import Mustache from 'mustache';
import { DiagnosticQueue, type Step } from '../../stream/queueDiagnostics';
import { markItemActionTiming, markPublicationTiming, type ItemActionTiming } from '../../stream/itemActionTiming';
import { StreamRenderData, StreamRenderLayoutSet, StreamRenderObject, OverlayInstance, StreamSavedLayout, StreamSavedLayoutSet, StreamStateVariable, StreamStateVariablesSet } from "../../stream/data";
import { savedToRenderLayout, scopeLayoutSnapshot } from "../../stream/data.convert";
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
import { DEFAULT_CRAFTER_STATUS_MODULE, DEFAULT_OVERLAY_APPEARANCE_MODULE, initialSharedModules } from "../../stream/defaultFormulaModules";
import { executeLayoutJavaScript, executeDirectJavaScript, hasCacheableFormulaSyntax, isPlainInterpreterContext } from "./formulaJavaScript";
import { isAuditedDirectLayout, isInventoryPreservingCustomLayout, tryEvaluateNativeLayout } from './nativeLayoutEvaluator';
import { cloneLegacyValue, isolateLayoutSourceContext, dataSnapshot, areDirectModulesAudited, evaluateSharedModulesAsync, legacyDerivedBindings, legacyOutputValue, SharedFormulaCache } from "./sharedFormulaModules";
import receivedDamageLayout from '../../view/application/helpers/layout/received-damage.entropiaflow.layout.json';
import { SettingsState } from "../../view/application/state/settings";
import { usesCommonVariables } from '../../stream/data';
import { TRADER_FAVORITES_KEY, TRADER_OPTIONS_KEY, TRADER_HIDDEN_KEY } from '../../stream/traderFavorites';
import { highlightOverviewCode, overviewRows, legacyModuleReferences, type OverviewCode } from '../../stream/overviewVariables';
import { overviewJavaScriptUsage } from '../../stream/layoutJavaScriptUsage';
import { gameLogStatsKeys } from './gameLogData';
import { compactCopy } from '../../stream/compactCopy';

const MAX_REFRESH_FINGERPRINT_OBJECTS = 5000
const MAX_REFRESH_FINGERPRINT_VALUES = 50000
const MAX_REFRESH_FINGERPRINT_CHARACTERS = 4_000_000

/** Fingerprint plain input graphs, including undefined values and shared references. */
function refreshInputFingerprint(value: unknown): string | undefined {
    if (typeof structuredClone !== 'function') return undefined
    const references = new Map<object, number>()
    let values = 0, characters = 0
    const encode = (item: any): any => {
        if (++values > MAX_REFRESH_FINGERPRINT_VALUES) throw new Error('Refresh input is too large to fingerprint')
        if (item === undefined) return ['undefined']
        if (typeof item === 'string') {
            characters += item.length
            if (characters > MAX_REFRESH_FINGERPRINT_CHARACTERS) throw new Error('Refresh input is too large to fingerprint')
            return ['value', item]
        }
        if (item === null || typeof item === 'boolean') return ['value', item]
        if (typeof item === 'number' && Number.isFinite(item) && !Object.is(item, -0)) return ['value', item]
        if (typeof item !== 'object') throw new Error('Unsupported refresh input')
        const previous = references.get(item)
        if (previous !== undefined) return ['reference', previous]
        if (references.size >= MAX_REFRESH_FINGERPRINT_OBJECTS) throw new Error('Refresh input is too large to fingerprint')
        const array = Array.isArray(item), prototype = Object.getPrototypeOf(item)
        if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) throw new Error('Unsupported refresh input')
        if (Object.getOwnPropertySymbols(item).length) throw new Error('Unsupported refresh input')
        let propertyCount = 0
        for (const name in item) {
            if (!Object.prototype.hasOwnProperty.call(item, name)) throw new Error('Unsupported refresh input')
            if (++propertyCount + values > MAX_REFRESH_FINGERPRINT_VALUES) throw new Error('Refresh input is too large to fingerprint')
        }
        const id = references.size
        references.set(item, id)
        const descriptors = Object.getOwnPropertyDescriptors(item)
        const names = Object.keys(descriptors)
        if (array && (names.length !== item.length + 1 || !names.includes('length'))) throw new Error('Unsupported refresh input')
        const entries: [string, any][] = []
        for (const name of names) {
            if (array && name === 'length') continue
            characters += name.length
            if (characters > MAX_REFRESH_FINGERPRINT_CHARACTERS) throw new Error('Refresh input is too large to fingerprint')
            if (array && (!/^(0|[1-9]\d*)$/.test(name) || Number(name) >= item.length)) throw new Error('Unsupported refresh input')
            const descriptor = descriptors[name]
            if (!descriptor.enumerable || !('value' in descriptor)) throw new Error('Unsupported refresh input')
            entries.push([name, encode(descriptor.value)])
        }
        return [array ? 'array' : prototype === null ? 'null-object' : 'object', id, entries]
    }
    try {
        const encoded = encode(value)
        structuredClone(value) // Reject proxies, which cannot be safely fingerprinted.
        return JSON.stringify(encoded)
    } catch { return undefined }
}

// Fingerprint the audited bundled formula; changed formulas retain full snapshots.
// The matching fixture in streamDataBuilder.test.ts detects changes to the bundle.
function isBundledDefinitionFormula(source: string): boolean {
    source = source.replace(/\\u(?:2026|00a0|2514)/gi, escape => String.fromCharCode(parseInt(escape.slice(2), 16)));
    let first = 2166136261, second = 0x9e3779b9;
    for (let i = 0; i < source.length; i++) { first = Math.imul(first ^ source.charCodeAt(i), 16777619); second = Math.imul(second ^ source.charCodeAt(i), 2246822519); }
    return (source.length === 9146 && (first >>> 0) === 3081247199 && (second >>> 0) === 2045657803) ||
        (source.length === 10331 && (first >>> 0) === 2175200670 && (second >>> 0) === 949465414) ||
        (source.length === 10684 && (first >>> 0) === 3277833496 && (second >>> 0) === 817587216) ||
        (source.length === 10717 && (first >>> 0) === 1701940749 && (second >>> 0) === 4166563933) ||
        (source.length === 10753 && (first >>> 0) === 1742494703 && (second >>> 0) === 848932075) ||
        (source.length === 10931 && (first >>> 0) === 3464713889 && (second >>> 0) === 1110921097);
}

function isDefinitionFamily(layouts: StreamSavedLayoutSet, id: string): boolean {
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
        if (id === 'entropiaflow.layout-definition') return true;
        seen.add(id);
        id = layouts[id]?.clonedFrom ?? '';
    }
    return false;
}

// Only the exact bundled template hides a collapsed section's detail fields.
function isBundledDefinitionTemplate(source: string): boolean {
    let first = 2166136261, second = 0x9e3779b9;
    for (let i = 0; i < source.length; i++) { first = Math.imul(first ^ source.charCodeAt(i), 16777619); second = Math.imul(second ^ source.charCodeAt(i), 2246822519); }
    return (source.length === 6219 && (first >>> 0) === 1451451863 && (second >>> 0) === 2373228327) ||
        (source.length === 6104 && (first >>> 0) === 1226320435 && (second >>> 0) === 1754681447) ||
        (source.length === 6455 && (first >>> 0) === 1523456694 && (second >>> 0) === 3371774654) ||
        (source.length === 6737 && (first >>> 0) === 2120843447 && (second >>> 0) === 3043501415) ||
        (source.length === 6791 && (first >>> 0) === 897835753 && (second >>> 0) === 25962705);
}

/** Intern only repeated large copy payloads, leaving source snapshots untouched. */
function shareDefinitionCopies(snapshots: any): { snapshots: any; copies: string[] } | undefined {
    const entries = Object.entries(snapshots) as Array<[string, any]>;
    const counts = new Map<string, number>();
    for (const [, snapshot] of entries) for (const row of Array.isArray(snapshot?.referencedVariables) ? snapshot.referencedVariables : []) {
        if (typeof row?.copyValue === 'string' && row.copyValue.length >= 16384 && !Object.prototype.hasOwnProperty.call(row, 'copyValueRef')) counts.set(row.copyValue, (counts.get(row.copyValue) ?? 0) + 1);
    }
    const copies: string[] = [];
    const indexes = new Map<string, number>();
    const result = Object.fromEntries(entries.map(([key, snapshot]) => [key, !Array.isArray(snapshot?.referencedVariables) ? snapshot : { ...snapshot, referencedVariables: snapshot.referencedVariables.map((row: any) => {
        if (typeof row?.copyValue !== 'string' || (counts.get(row.copyValue) ?? 0) < 2 || Object.prototype.hasOwnProperty.call(row, 'copyValueRef')) return row;
        let index = indexes.get(row.copyValue);
        if (index === undefined) { index = copies.length; indexes.set(row.copyValue, index); copies.push(row.copyValue); }
        const { copyValue, ...rest } = row;
        return { ...rest, copyValueRef: index };
    }) }]));
    return copies.length ? { snapshots: result, copies } : undefined;
}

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
    initializeTradeNotifications?(rows: import('./gameLogData').GameLogTrade[]): void
    readonly tradeNotificationDeliveryError?: string
    loadTradeNotifications?(): Promise<Array<{ time: string, filter: string }>>
    loadTraderState?(): Promise<{ favorites: string[], options: any, hidden: any } | undefined>
    loadCrafterMaterial?(name: string, kind: 'item' | 'rawMaterials' | 'usage'): Promise<void>
    saveCrafterItemAction?(action: { type: string; name: string; value?: string; unit?: string }): Promise<void>
    saveCrafterAction?(action: { type: string; name: string; value?: string }): Promise<void>
    loadCrafterState?(): Promise<{ catalog: string[], refreshedAt?: number, blueprints: Record<string, any>, favorites: string[], recipeLoads?: Record<string, 'queued' | 'loading' | 'failed'> } | undefined>
    loadMiningSession?(): Promise<import('../../stream/miningSession').MiningSession | undefined>
    saveMiningSession?(state: import('../../stream/miningSession').MiningSession): Promise<void>
    loadCraftingSession?(): Promise<import('../../stream/craftingSession').CraftingSessionState | undefined>
    saveCraftingSession?(state: import('../../stream/craftingSession').CraftingSessionState): Promise<void>
    setCrafterQueueChanged?(callback: () => void): void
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
        const mining = { id: 'entropiaflow.client.mining', name: 'Mining Map', author: 'Entropia Flow', description: '', roles: ['miner'], readonly: true }
        const resources = { id: 'entropiaflow.client.mining-resources', name: 'Mining Resources', author: 'Entropia Flow', description: '', roles: ['miner'], readonly: true }
        const skillScanner = { id: 'entropiaflow.client.skill-scanner', name: 'Skill Scanner', author: 'Entropia Flow', description: '', roles: ['tools'], readonly: true }
        this._connectedClientLayouts = platform === 'Windows' ? [scanner, skillScanner, mining, resources] : platform === 'Darwin' ? [scanner, mining, resources] : []
        this._isDirty = true
    }
    private _conversations = new Map<string, Record<string, any>>()
    private _conversationRevision = new Map<string, number>()
    private _conversationPending = new Map<string, Promise<void>>()
    private async refreshConversation(target: unknown): Promise<void> {
        if (typeof target !== 'string' || !target || !this.apiStorage.loadLayoutConversation || !this.apiStorage.loadLayoutAgentStatus) return
        const revision = (this._conversationRevision.get(target) ?? 0) + 1
        this._conversationRevision.set(target, revision)
        let result: Record<string, any>
        try {
            const [messages, status] = await Promise.all([this.apiStorage.loadLayoutConversation(target), this.apiStorage.loadLayoutAgentStatus(target)])
            result = { target, messages: cloneLegacyValue(messages), status: cloneLegacyValue(status) }
        } catch (error) { result = { target, messages: [], status: { state: 'error', detail: error instanceof Error ? error.message : String(error) } } }
        if (this._conversationRevision.get(target) === revision) { this._conversations.set(target, result); this._isDirty = true }
    }
    private async ensureConversation(target: unknown): Promise<void> {
        if (typeof target !== 'string' || !target || this._conversations.has(target)) return
        let pending = this._conversationPending.get(target)
        if (!pending) {
            pending = this.refreshConversation(target).finally(() => { if (this._conversationPending.get(target) === pending) this._conversationPending.delete(target) })
            this._conversationPending.set(target, pending)
        }
        await pending
    }
    public async invalidateConversationData(target?: string): Promise<void> {
        const targets = target ? [target] : [...this._conversationRevision.keys()]
        await Promise.all(targets.map(id => this.refreshConversation(id)))
        this._isDirty = true
    }
    private _designSystemData: Record<string, unknown> = { systems: [], trash: [], selectedId: '' }
    public setDesignSystemData(data: Record<string, unknown>): void { this._designSystemData = data; this._isDirty = true }
    private _variablesBuilders: StreamVariablesBuilder[] = []
    private _builderPreparations = new Map<StreamVariablesBuilder, Promise<void>>()
    private _builderPrepared = new Set<StreamVariablesBuilder>()
    private _builderPreparationErrors = new Map<StreamVariablesBuilder, unknown>()
    private prepareBuilder(builder: StreamVariablesBuilder): Promise<void> {
        if (!builder.prepare) return Promise.resolve()
        const hadSnapshot = this._builderPrepared.has(builder)
        const pending = builder.prepare().then(() => {
            if (this._builderPreparations.get(builder) === pending) this._builderPreparationErrors.delete(builder)
        }, error => {
            if (this._builderPreparations.get(builder) === pending) this._builderPreparationErrors.set(builder, error)
        }).finally(() => {
            if (this._builderPreparations.get(builder) === pending) {
                this._builderPreparations.delete(builder)
                this._builderPrepared.add(builder)
                if (hadSnapshot) this._isDirty = true
            }
        })
        this._builderPreparations.set(builder, pending)
        return pending
    }
    private readonly inventoryTypeAttempted = new Set<string>()
    private readonly inventoryTypeQueue: string[] = []
    private readonly inventoryTypePending = new Set<string>()
    private inventoryTypeLoading = false

    private queueInventoryTypes(rows: unknown): void {
        if (!this.apiStorage.loadCrafterMaterial || !Array.isArray(rows)) return
        for (const row of rows) {
            const name = typeof row?.n === 'string' ? row.n.trim() : ''
            if (!name || this.inventoryTypeAttempted.has(name)) continue
            const item = this._builderState.items?.map?.[name]
            const type = item?.user?.type || item?.web?.item?.data?.value?.type
            if (typeof type === 'string' && type.trim()) continue
            this.inventoryTypeAttempted.add(name)
            this.inventoryTypePending.add(name)
            this.inventoryTypeQueue.push(name)
        }
        if (this.inventoryTypeLoading || !this.inventoryTypeQueue.length) return
        this.inventoryTypeLoading = true
        void (async () => {
            try {
                while (this.inventoryTypeQueue.length) {
                    const name = this.inventoryTypeQueue.shift()!
                    try { await this.apiStorage.loadCrafterMaterial!(name, 'item') } catch { /* Keep unknown when the lookup fails. */ }
                    this.inventoryTypePending.delete(name)
                    this._isDirty = true
                    try { await this.updateState(STORAGE_VIEW_ITEMS) } catch { /* A later refresh can recover. */ }
                }
            } finally { this.inventoryTypeLoading = false }
        })()
    }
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
    private _lastCalculation = { end: 0, duration: 0 }
    private _sharedFormulaCache: SharedFormulaCache = new Map()
    private _inventoryCacheRevision = 0
    private _trackedInventorySources?: () => string
    private _inventoryOwnership?: { isSafe: () => boolean; markExposed: () => void; isVerified?: () => boolean }
    private _overlayInstances: Record<string, OverlayInstance> = {}
    private readonly _overlayActionBusy = new Map<string, string>()
    private _activeOverlays = new Set<string>()
    /** Active only in memory, for a window that is not shown yet. */
    private _preparedOverlays = new Set<string>()
    private _overlaySessionState = new Map<string, Record<string, string | null>>()
    private _overlayWrites: Promise<void> = Promise.resolve()
    private readonly _overlayDiagnostics = new DiagnosticQueue('overlay-mutation')
    private _unsavedOverlays = new Map<string, OverlayInstance>()
    private _overlayTransitions = new Map<string, number>()
    public overlaySaveFailure?: (error: unknown) => void
    private _overviewLayouts = new Set<string>()
    private _previewLayouts: string[] = []
    private _includePreviewLayouts = false
    private _layoutSnapshots: Record<string, any> = {}
    private _versionStream?: StreamStateIn
    private _streamSourceRevision = 0
    private _sourceRevision: Record<'crafter' | 'trader' | 'trade', number> = { crafter: 0, trader: 0, trade: 0 }
    private _sourcePreparations = new Map<'crafter' | 'trader' | 'trade', Promise<void>>()
    private _sourcePrepared = new Set<'crafter' | 'trader' | 'trade'>()
    private _crafterSource?: Awaited<ReturnType<NonNullable<IApiStorage['loadCrafterState']>>>
    private _crafterSourceFailed = false
    private _crafterLoaded = false
    private _crafterPreparation?: Promise<void>
    private _traderSource?: Awaited<ReturnType<NonNullable<IApiStorage['loadTraderState']>>>
    private _tradeNotifications: Array<{ time: string; filter: string }> = []
    private _tradeNotificationsFailed = false

    private refreshSource(kind: 'crafter' | 'trader' | 'trade'): Promise<void> {
        const pending = this.loadSource(kind).finally(() => { if (this._sourcePreparations.get(kind) === pending) this._sourcePreparations.delete(kind) })
        this._sourcePreparations.set(kind, pending)
        return pending
    }

    private async loadSource(kind: 'crafter' | 'trader' | 'trade'): Promise<void> {
        if (kind === 'crafter' && !this.apiStorage.loadCrafterState || kind === 'trader' && !this.apiStorage.loadTraderState || kind === 'trade' && !this.apiStorage.loadTradeNotifications) return
        const revision = ++this._sourceRevision[kind]
        const hadSnapshot = this._sourcePrepared.has(kind)
        this._isDirty = true
        try {
            if (kind === 'crafter') {
                const value = await this.apiStorage.loadCrafterState?.()
                if (revision === this._sourceRevision[kind]) { this._crafterSource = value === undefined ? undefined : cloneLegacyValue(value); this._crafterSourceFailed = false; this._crafterLoaded = true }
            } else if (kind === 'trader') {
                const value = await this.apiStorage.loadTraderState?.()
                if (revision === this._sourceRevision[kind]) this._traderSource = value === undefined ? undefined : cloneLegacyValue(value)
            } else {
                const value = await this.apiStorage.loadTradeNotifications?.() ?? []
                if (revision === this._sourceRevision[kind]) { this._tradeNotifications = cloneLegacyValue(value); this._tradeNotificationsFailed = false }
            }
        } catch {
            if (revision !== this._sourceRevision[kind]) return
            if (kind === 'crafter') { this._crafterSource = undefined; this._crafterSourceFailed = true; this._crafterLoaded = true }
            else if (kind === 'trader') this._traderSource = undefined
            else { this._tradeNotifications = []; this._tradeNotificationsFailed = true }
        } finally {
            if (revision === this._sourceRevision[kind]) {
                this._sourcePrepared.add(kind)
                if (hadSnapshot) this._isDirty = true
            }
        }
    }

    public async prepareLayoutSources(layouts = this._builderState.layouts ?? {}, requested?: ReadonlySet<string>): Promise<void> {
        const needsCrafter = this._builderState.showingModuleId === 'crafterStatus' || Object.entries(layouts).some(([id, layout]) => (!requested || requested.has(id)) && /\b(?:crafterSource|crafterSourceError|crafterStatus)\b/.test([layout.formulaJavaScript, layout.htmlTemplate, layout.cssTemplate].join(' '))) || (this._builderState.modules ?? []).some(module => module.source !== DEFAULT_CRAFTER_STATUS_MODULE.source && /\b(?:crafterSource|crafterSourceError|crafterStatus)\b/.test(module.source ?? ''))
        if (!needsCrafter || this._crafterLoaded || !this.apiStorage.loadCrafterState) return
        if (!this._crafterPreparation) {
            const pending = this.refreshSource('crafter').finally(() => { if (this._crafterPreparation === pending) this._crafterPreparation = undefined })
            this._crafterPreparation = pending
        }
        await this._crafterPreparation
    }
    private _highlightedSources = new Map<string, { source: string; highlighted: OverviewCode }>()
    private readonly _overviewMetadataMarker = `__layoutOverview_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`
    public sendClientData?: (data: any, timing?: ItemActionTiming) => Promise<void>
    public timing?: (stage: string, duration: number) => void
    public profileLayoutFunctionsUntil = 0
    public operation?: (stage: string, event: string, index: number) => void
    public signal?: AbortSignal
    public moduleTimeoutMs?: number
    public directEvaluation = false
    /** Longest pause before a clock-only refresh; set by hosts with a continuous ticker. */
    public clockRestLimitMs = 0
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
        if (!this._overlayTransitions.has(id) && this._activeOverlays.has(id) && !this._preparedOverlays.has(id) && active?.definitionId === definitionId) return Promise.resolve()
        this._overlayTransitions.set(id, (this._overlayTransitions.get(id) ?? 0) + 1)
        const result = this.mutateOverlay(async step => {
            const layout = this._builderState.layouts?.[definitionId] ?? this.clientOverlayDefinition(definitionId);
            if (!layout || !id || !this.apiStorage.saveOverlay) throw new Error('Overlay definition is unavailable');
            await this.prepareLayoutSources(undefined, new Set([definitionId]));
            // A prepared overlay has nothing saved yet.
            const loaded = this._preparedOverlays.delete(id) ? undefined : this._overlayInstances[id] ?? await step('overlay-read', async () => this.apiStorage.loadOverlay?.(id));
            const existing = loaded ? { ...loaded, state: Object.fromEntries(Object.entries(loaded.state).filter(([key]) => key !== 'layoutActionBusy')) } : undefined;
            if (existing?.definitionId === definitionId) { await this.ensureConversation(existing.state.conversationTarget); this._overlayInstances[id] = existing; this._overlaySessionState.set(id, {}); this._activeOverlays.add(id); this._isDirty = true; return; }
            const overlay: OverlayInstance = existing ? { ...existing, definitionId } : {
                definitionId, state: initialState ? Object.fromEntries(Object.entries(initialState).filter(([key]) => key !== 'layoutActionBusy')) : {}, backgroundType: 0,
            };
            if (existing?.definitionId !== definitionId) this._overlayActionBusy.delete(id)
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, overlay));
            await this.ensureConversation(overlay.state.conversationTarget);
            this._overlayInstances[id] = overlay;
            this._unsavedOverlays.delete(id);
            this._overlaySessionState.set(id, {});
            this._activeOverlays.add(id);
            this._isDirty = true;
        }, 'register');
        return result.finally(() => {
            const remaining = (this._overlayTransitions.get(id) ?? 1) - 1
            if (remaining) this._overlayTransitions.set(id, remaining); else this._overlayTransitions.delete(id)
        })
    }

    /** Calculate a window's data before it is shown, without saving overlay state. */
    public prepareOverlay(id: string, definitionId: string): Promise<void> {
        return this.mutateOverlay(async () => {
            if (!id || !this._builderState.layouts?.[definitionId]) throw new Error('Overlay definition is unavailable');
            await this.prepareLayoutSources(undefined, new Set([definitionId]));
            if (this._overlayInstances[id]) return;
            this._overlayInstances[id] = { definitionId, state: {}, backgroundType: 0 };
            this._preparedOverlays.add(id);
            this._overlaySessionState.set(id, {});
            this._activeOverlays.add(id);
            this._isDirty = true;
        }, 'register');
    }

    public overviewOverlayState(id: string, definitionId: string): Record<string, unknown> | undefined {
        const overlay = this._overlayInstances[id];
        if (!this._activeOverlays.has(id) || !overlay || overlay.definitionId !== definitionId) return undefined;
        return { ...overlay.state, ...(this._overlayActionBusy.has(id) ? { layoutActionBusy: this._overlayActionBusy.get(id) } : {}) };
    }

    public async selectDetectedBlueprint(name: string): Promise<void> {
        await this.changeState('crafterSelected', name, 'entropiaflow.crafter')
        for (const id of this._activeOverlays) {
            const overlay = this._overlayInstances[id]
            if (overlay?.definitionId === 'entropiaflow.crafter' && overlay.state.crafterSelected !== name) {
                await this.changeOverlayState(id, { crafterSelected: name, crafterRecipeDraft: '', crafterEdit: '', crafterUses: '', crafterTrail: '', crafterMarkupName: '', crafterMarkupDraft: '', crafterMarkupUnit: '' }, undefined, undefined, true, false, true)
            }
        }
    }

    public unregisterOverlay(id: string): void { if (this._preparedOverlays.delete(id)) delete this._overlayInstances[id]; this._overlaySessionState.delete(id); this._activeOverlays.delete(id); this._overlayActionBusy.delete(id); this._isDirty = true; }

    private clientOverlayDefinition(id: string): StreamSavedLayout | undefined {
        const client = (this.apiStorage.clientLayoutNavigation ?? this._connectedClientLayouts).find(layout => layout.id === id);
        return client ? { ...client, lastModified: 0, htmlTemplate: '', cssTemplate: '' } : undefined;
    }

    /** Action progress belongs to the active window, not its saved state. */
    public setOverlayActionBusy(id: string, busy: boolean): void {
        if (!this._activeOverlays.has(id) || !this._overlayInstances[id]) throw new Error('Overlay is unavailable')
        const value = busy ? '1' : ''
        if (this._overlayActionBusy.get(id) === value) return
        this._overlayActionBusy.set(id, value)
        this._isDirty = true
    }

    /** Initialize a newly opened instance from an active instance or the last closed copy. */
    public initializeOverlay(id: string, definitionId: string, sourceId?: string, snapshotId?: string): Promise<void> {
        this._overlayTransitions.set(id, (this._overlayTransitions.get(id) ?? 0) + 1)
        const result = this.mutateOverlay(async step => {
            await step('definition-check', async () => {
                if (!id || !this._builderState.layouts?.[definitionId] || !this.apiStorage.saveOverlay || !this.apiStorage.loadOverlay) throw new Error('Overlay definition is unavailable');
            });
            await step('layout-source', () => this.prepareLayoutSources(undefined, new Set([definitionId])));
            let source: OverlayInstance | undefined;
            if (sourceId) {
                source = await step('active-source-check', async () => {
                    const candidate = this._overlayInstances[sourceId];
                    if (!this._activeOverlays.has(sourceId) || !candidate || candidate.definitionId !== definitionId) throw new Error('Source overlay is unavailable');
                    return candidate;
                });
            } else if (snapshotId) {
                if (!/^[a-f0-9-]{36}$/.test(snapshotId)) throw new Error('Invalid overlay snapshot');
                source = await step('overlay-read', () => this.apiStorage.loadOverlay!(`remembered:${definitionId}:${snapshotId}`));
                if (!source && definitionId === INVENTORY_CHANGE_ID) {
                    source = await step('legacy-overlay-read', () => this.apiStorage.loadOverlay!(`remembered:${OLD_INVENTORY_CHANGE_ID}:${snapshotId}`));
                }
                if (source && migrateInventoryChangeId(source.definitionId) !== definitionId) throw new Error('Remembered overlay is unavailable');
                if (!source && definitionId !== INVENTORY_CHANGE_ID) throw new Error('Remembered overlay is unavailable');
            }
            const overlay: OverlayInstance = source
                ? { definitionId, state: structuredClone(Object.fromEntries(Object.entries(source.state).filter(([key]) => key !== 'layoutActionBusy'))), backgroundType: source.backgroundType }
                : { definitionId, state: {}, backgroundType: 0 };
            this._overlayActionBusy.delete(id)
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, overlay));
            await this.ensureConversation(overlay.state.conversationTarget);
            this._overlayInstances[id] = overlay;
            this._unsavedOverlays.delete(id);
            this._overlaySessionState.set(id, {});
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
            await this.ensureConversation(next.state.conversationTarget)
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, next))
            this._overlayInstances[id] = next
            if (!localOnly) this._isDirty = true
        }, 'change-state')
        if (this._overlayTransitions.has(id)) return this._overlayWrites.then(() => this.changeOverlayState(id, key, value, timing, true, localOnly, waitForSave))
        const current = this._overlayInstances[id];
        if (!current || !this._activeOverlays.has(id) || !this.apiStorage.saveOverlay) return Promise.reject(new Error('Overlay is unavailable'));
        const updates = typeof key === 'string' ? { [key]: value } : key;
        if (typeof updates.conversationTarget === 'string' && updates.conversationTarget && !this._conversations.has(updates.conversationTarget) && this.apiStorage.loadLayoutConversation && this.apiStorage.loadLayoutAgentStatus) {
            return this.ensureConversation(updates.conversationTarget).then(() => this.changeOverlayState(id, key, value, timing, background, localOnly, waitForSave));
        }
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
            if (key === 'conversationTarget') await this.ensureConversation(value);
            await step('overlay-save', () => this.apiStorage.saveOverlay!(id, next));
            this._overlayInstances[id] = next;
            this._isDirty = true;
        }, 'confirm-state');
    }

    public async changeState(keyOrUpdates: string | Record<string, any>, value?: any, layoutId?: string, localOnly = false) {
        const layouts = this._builderState.layouts
        if (!layouts) return
        await this.ensureConversation(typeof keyOrUpdates === 'string' ? (keyOrUpdates === 'conversationTarget' ? value : undefined) : keyOrUpdates?.conversationTarget)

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
        const streamRevision = name === STORAGE_VIEW_STREAM || !this._builderState.layouts ? ++this._streamSourceRevision : undefined
        if (affectsInventory) this._inventoryCacheRevision++
        try {
        const allSources = !name || name === STORAGE_VIEW_STREAM
        const sourceRefreshes = [
            ...(this.apiStorage.loadCrafterState && (this._crafterLoaded || this._crafterPreparation) && [STORAGE_VIEW_ITEMS, 'craft-webData', 'craft-blueprints', 'craft-stared'].includes(name) ? [this.refreshSource('crafter')] : []),
            ...(this.apiStorage.loadTraderState && (allSources || [STORAGE_VIEW_ITEMS, TRADER_FAVORITES_KEY, TRADER_OPTIONS_KEY, TRADER_HIDDEN_KEY, 'jotai-v1-inventory-availableCriteria'].includes(name)) ? [this.refreshSource('trader')] : []),
            ...(this.apiStorage.loadTradeNotifications && (allSources || [TRADER_OPTIONS_KEY, 'jotai-v1-inventory-availableCriteria', 'jotai-v1-trade'].includes(name)) ? [this.refreshSource('trade')] : []),
        ]
        if (sourceRefreshes.length) await Promise.all(sourceRefreshes)
        if ([TRADER_FAVORITES_KEY, TRADER_OPTIONS_KEY, TRADER_HIDDEN_KEY, 'craft-webData', 'craft-blueprints', 'craft-stared'].includes(name)) this._isDirty = true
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
            if (streamRevision !== this._streamSourceRevision) return
            const layouts = stream?.layouts;
            const targets = Object.values(layouts ?? {}).map(layout => layout.state?.conversationTarget).filter(target => typeof target === 'string' && target)
            if (targets.length && this.apiStorage.loadLayoutConversation && this.apiStorage.loadLayoutAgentStatus) await Promise.all(targets.map(target => this.ensureConversation(target)));
            if (streamRevision !== this._streamSourceRevision) return
            const computed = layouts ? Object.fromEntries(
                Object.entries(layouts).map(([k, v]) => [k, { usedVariables: [...getUsedVariablesInTemplateList([v.htmlTemplate, v.cssTemplate]), ...((v.htmlTemplate ?? '').includes('data-trader-auction') ? ['traderAuction', 'traderAuctionError', 'traderAuctionState'] : []), ...((v.htmlTemplate ?? '').includes('data-hunter-items') ? ['hunterItemsOutput', 'hunterItemsError', 'hunterItemsState', 'inventoryMarkups', 'inventorySessionSettings'] : [])] }])
            ) : {} as any
            this._versionStream = stream;
            this._previewLayouts = (stream?.view ?? []).filter(id => layouts?.[id]?.stared)
            this._builderState.modules = initialSharedModules(stream?.modules);
            this._builderState.hunterModuleId = stream?.hunterModuleId ?? 'inventoryChanges';
            this._builderState.layouts = layouts;
            this._builderState.trashLayouts = stream?.trashLayouts ?? {};
            this._builderState.computed = computed
            void this.prepareLayoutSources(layouts, this.requestedSourceLayouts());
            this._isDirty = true
        }
        } finally { if (affectsInventory) this._inventoryCacheRevision++ }
    }

    public async updateShowingLayoutId(showingLayoutId: string | undefined) {
        this._builderState.showingLayoutId = showingLayoutId
        this._builderState.showingModuleId = undefined
        this._isDirty = true
        if (showingLayoutId) await this.prepareLayoutSources(undefined, new Set([showingLayoutId]))
    }

    public async updateShowingModuleId(showingModuleId: string | undefined) {
        this._builderState.showingModuleId = showingModuleId
        this._builderState.showingLayoutId = undefined
        this._isDirty = true
        if (showingModuleId) await this.prepareLayoutSources(undefined, new Set())
    }

    public setUsedLayouts(usedLayouts: string[]) {
        const previous = new Set(this._builderState.usedLayouts ?? []);
        const next = new Set(usedLayouts);
        if (previous.size === next.size && [...next].every(id => previous.has(id))) return;
        this._builderState.usedLayouts = usedLayouts
        void this.prepareLayoutSources(undefined, this.requestedSourceLayouts())
        this._isDirty = true
    }

    public setAdditionalLayouts(ids: string[]) {
        const next = new Set(ids)
        if (next.size === this._overviewLayouts.size && [...next].every(id => this._overviewLayouts.has(id))) return
        this._overviewLayouts = next
        void this.prepareLayoutSources(undefined, this.requestedSourceLayouts())
        this._isDirty = true
    }

    public setIncludePreviewLayouts(enabled: boolean) {
        if (this._includePreviewLayouts === enabled) return
        this._includePreviewLayouts = enabled
        if (enabled) void this.prepareLayoutSources(undefined, this.requestedSourceLayouts())
        this._isDirty = true
    }

    private requestedSourceLayouts(): Set<string> {
        return new Set([...(this._builderState.usedLayouts ?? []), ...this._overviewLayouts, ...(this._includePreviewLayouts ? this._previewLayouts : []), ...(this._builderState.showingLayoutId ? [this._builderState.showingLayoutId] : [])])
    }

    public requestRefresh(cancelInProgress = true) {
        if (cancelInProgress) this._isDirty = true
        else { this._dirty = true; this._dirtyRevision++ }
    }

    public getSavedLayouts(): StreamSavedLayoutSet {
        return this._builderState.layouts ?? {}
    }

    public addBuilder(builder: StreamVariablesBuilder) {
        this.trustedPlainContext = false
        this._trackedInventorySources = undefined
        this._inventoryOwnership = undefined
        this._variablesBuilders.push(builder)
        this._isDirty = true
        void this.prepareBuilder(builder)
        builder.onChanged = async () => {
            const name = builder.getName()
            if (name === 'last' || name === 'inventory') this._inventoryCacheRevision++
            this.requestRefresh(name !== 'gameLog')
            const sources = this._variablesBuilders.filter(item => item.prepare && (item === builder || (name === 'last' && item.getName() === 'inventory')))
            if (sources.length) await Promise.all(sources.map(item => this.prepareBuilder(item)))
        }
    }

    public addTemporalBuilder(builder: StreamTemporalVariablesBuilder) {
        this.trustedPlainContext = false
        this._trackedInventorySources = undefined
        this._inventoryOwnership = undefined
        this._temporalVariablesBuilders.push(builder)
        this._isDirty = true
        builder.onTemporalChanged = async () => { this._isDirty = true }
    }

    /** Enable only after installing the owned standalone sources and their revision counters. */
    public trackInventorySources(revisions: () => string, ownership?: { isSafe: () => boolean; markExposed: () => void; isVerified?: () => boolean }): void { this._trackedInventorySources = revisions; this._inventoryOwnership = ownership }

    public async getVariablesAndData(overrides?: StreamSavedLayoutSet, validatingId?: string, requestedLayouts?: ReadonlySet<string>, signal = this.signal): Promise<{ variables: StreamStateVariablesSet, renderData: StreamRenderData, layoutVariables: Record<string, StreamStateVariable[]>, sharedFormulaVariables: StreamStateVariable[] }>
    {
        while (true) {
            const builders = [...this._builderPreparations].filter(([builder]) => !this._builderPrepared.has(builder)).map(([, pending]) => pending)
            const sources = [...this._sourcePreparations].filter(([kind]) => !this._sourcePrepared.has(kind)).map(([, pending]) => pending)
            if (!builders.length && !sources.length) break
            this.throwIfCancelled(signal)
            const pending = Promise.all([...builders, ...sources])
            const signals = [...new Set([signal, this.signal].filter((value): value is AbortSignal => !!value))]
            if (!signals.length) await pending
            else await new Promise<void>((resolve, reject) => {
                const cleanup = () => signals.forEach(item => item.removeEventListener('abort', aborted))
                const aborted = () => { cleanup(); reject(new DOMException('Stream calculation cancelled', 'AbortError')) }
                for (const item of signals) item.addEventListener('abort', aborted, { once: true })
                if (signals.some(item => item.aborted)) { aborted(); return }
                pending.then(() => { cleanup(); resolve() }, error => { cleanup(); reject(error) })
            })
        }
        const refreshStarted = performance.now();
        this.throwIfCancelled(signal)
        const set: StreamStateVariablesSet = { single: {}, temporal: {} };
        const inventoryVersions = new Map<StreamVariablesBuilder, number>()
        let sliceStarted = performance.now()
        const yieldIfNeeded = async () => {
            if (this.directEvaluation && performance.now() - sliceStarted >= 16) {
                await yieldToEvents()
                this.throwIfCancelled(signal)
                sliceStarted = performance.now()
            }
        }
        for (const [index, builder] of this._variablesBuilders.entries()) {
            this.trace('builder', 'start', index)
            const started = performance.now()
            const snapshotVersion = builder.getName() === 'inventory' ? builder.snapshotVersion?.() : undefined
            try { if (this._builderPreparationErrors.has(builder)) throw this._builderPreparationErrors.get(builder); set.single[builder.getName()] = await builder.getVariables(this._builderState, signal) }
            finally { try { this.timing?.(`builder.${index}`, performance.now() - started) } catch {} this.trace('builder', 'complete', index) }
            if (snapshotVersion !== undefined) inventoryVersions.set(builder, snapshotVersion)
            this.throwIfCancelled(signal)
            await yieldIfNeeded()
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
            await yieldIfNeeded()
        }
        const { renderData, formulaVariables, sharedFormulaVariables, layoutVariables } = await this.calculateData({ ...(this._builderState.layouts ?? {}), ...(overrides ?? {}) }, this._builderState.showingLayoutId, set, validatingId, requestedLayouts, signal, inventoryVersions);
        this.throwIfCancelled(signal)
        const refreshDuration = Math.max(0, performance.now() - refreshStarted).toFixed(1);
        for (const data of Object.values(renderData.layoutData)) data.__layoutRefreshDurationMs = refreshDuration;
        const allFormulaVariables = [...sharedFormulaVariables, ...(formulaVariables ?? [])]
        if (allFormulaVariables.length) {
            set.single.formula = allFormulaVariables;
        }
        return { variables: set, renderData, layoutVariables, sharedFormulaVariables };
    }

    private async calculateData(layouts: StreamSavedLayoutSet, showingLayoutId: string | undefined, variables: StreamStateVariablesSet, validatingId?: string, requestedLayouts?: ReadonlySet<string>, signal = this.signal, inventoryVersions = new Map<StreamVariablesBuilder, number>()): Promise<{ renderData: StreamRenderData, formulaVariables: StreamStateVariable[] | undefined, sharedFormulaVariables: StreamStateVariable[], layoutVariables: Record<string, StreamStateVariable[]> }> {
        // A layout may request snapshots of other layouts without depending on a
        // particular built-in layout or opening an overlay for each target.
        const subscribed = new Set<string>()
        if (requestedLayouts) {
            const expanded = new Set(requestedLayouts)
            const include = (definitionId: string, state: Record<string, any>) => {
                const ids = Array.isArray(state.layoutSnapshotIds) ? state.layoutSnapshotIds : [state.layoutSnapshotIds]
                for (const id of ids) if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(layouts, id)) { expanded.add(id); subscribed.add(id) }
                const fixedDefinitionTarget = state.definitionFixedTarget === '1' || (typeof state.layoutSnapshotKey === 'string' && state.layoutSnapshotKey.startsWith('overlay:'));
                if (isDefinitionFamily(layouts, definitionId) && typeof layouts[definitionId]?.formulaJavaScript === 'string' && isBundledDefinitionFormula(layouts[definitionId].formulaJavaScript!) && fixedDefinitionTarget && typeof state.layoutSnapshotIds === 'string' && subscribed.has(state.layoutSnapshotIds)) {
                    const family = new Set([state.layoutSnapshotIds]);
                    let changed = true;
                    while (changed) {
                        changed = false;
                        for (const [id, member] of Object.entries(layouts)) {
                            const parent = member.clonedFrom;
                            if (typeof parent !== 'string' || !Object.prototype.hasOwnProperty.call(layouts, parent)) continue;
                            if (family.has(id) && !family.has(parent)) { family.add(parent); changed = true; }
                            if (family.has(parent) && !family.has(id)) { family.add(id); changed = true; }
                        }
                    }
                    for (const id of family) { expanded.add(id); subscribed.add(id); }
                }
            }
            for (const [id, layout] of Object.entries(layouts)) if (expanded.has(id)) include(id, layout.state ?? {})
            for (const [id, overlay] of Object.entries(this._overlayInstances)) {
                const layout = layouts[overlay.definitionId]
                if (this._activeOverlays.has(id) && layout && expanded.has(overlay.definitionId)) include(overlay.definitionId, overlay.state)
            }
            requestedLayouts = expanded
        }
        const vars = Object.values(variables.single).flat();
        const data = Object.fromEntries(vars.filter(v => !v.isImage).map(v => [v.name, v.value]));
        const sharedImages = Object.fromEntries(Object.entries(variables.single).filter(([source]) => source !== 'layout').flatMap(([, entries]) => entries.filter(v => v.isImage).map(v => [v.name, v.value])));
        data.img = sharedImages;
        const rawImageConflict = Object.prototype.hasOwnProperty.call(data, 'image');
        const commonImageConflict = rawImageConflict || (this._builderState.modules ?? []).some(module => module.id === 'image');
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
        const needsModuleManager = this.apiStorage.traderSourceMode === 'standalone' && Object.entries(layouts).some(([id, layout]) => (!requestedLayouts || requestedLayouts.has(id) || id === showingLayoutId) && /\b(?:moduleSources|moduleManagerInfo)\b/.test([layout.formulaJavaScript, layout.htmlTemplate].join(' ')));
        if (needsModuleManager && !Object.prototype.hasOwnProperty.call(commonData, 'moduleSources') && !(this._builderState.modules ?? []).some(module => module.id === 'moduleSources')) commonData.moduleSources = cloneLegacyValue(this._builderState.modules ?? []);
        try { this.timing?.('stream.common.formulas', performance.now() - commonStarted) } catch { /* Diagnostics are optional. */ }
        if (!Object.prototype.hasOwnProperty.call(commonData, 'designSystemData') && !(this._builderState.modules ?? []).some(module => module.id === 'designSystemData')) commonData.designSystemData = this._designSystemData as any;
        if (!Object.prototype.hasOwnProperty.call(commonData, 'layoutSources') && !(this._builderState.modules ?? []).some(module => module.id === 'layoutSources')) {
            const layoutSourcesStarted = performance.now()
            try {
                commonData.layoutSources = cloneLegacyValue({
                    definitions: layouts,
                    trash: this._builderState.trashLayouts ?? {},
                    clientLayouts: this.apiStorage.clientLayoutNavigation ?? this._connectedClientLayouts,
                    roles: (this.apiStorage.clientLayoutNavigation ?? this._connectedClientLayouts).some(layout => layout.id === 'entropiaflow.client.mining') ? [...new Set([...this._roles, 'miner'])] : this._roles,
                    favorites: this._favorites,
                    canManage: this.apiStorage.traderSourceMode === 'standalone',
                });
            } catch { commonData.layoutSourcesError = 'Layout source records are unavailable.'; }
            finally { try { this.timing?.('stream.common.layout-sources', performance.now() - layoutSourcesStarted) } catch { /* Diagnostics are optional. */ } }
        }
        const sourceInputs: StreamRenderObject = {};
        if (this.apiStorage.traderSourceMode === 'standalone') commonData.chatTradeCanTestNotification = true;
        if (this.apiStorage.tradeNotificationDeliveryError) commonData.chatTradeNotificationError = this.apiStorage.tradeNotificationDeliveryError;
        if (Object.values(layouts).some(layout => layout.htmlTemplate?.includes('data-chat-trade')) && !Object.prototype.hasOwnProperty.call(commonData, 'chatTradeNotifications') && !(this._builderState.modules ?? []).some(module => module.id === 'chatTradeNotifications')) {
            try {
                if (this._tradeNotificationsFailed) throw new Error('Trade notifications unavailable')
                commonData.chatTradeNotifications = cloneLegacyValue(this._tradeNotifications)
            } catch { if (!Object.prototype.hasOwnProperty.call(commonData, 'chatTradeNotificationError')) commonData.chatTradeNotificationError = 'Trade notifications are unavailable.' }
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
        if (Object.prototype.hasOwnProperty.call(commonData, 'layoutSources')) sourceInputs.layoutSources = commonData.layoutSources;
        if (Object.prototype.hasOwnProperty.call(commonData, 'designSystemData')) sourceInputs.designSystemData = commonData.designSystemData;
        streamVariableMetadata.designSystemData = { source: 'design-systems', description: 'Design systems, their selected system, and trash.' };
        if (!streamVariableMetadata.layoutSources) streamVariableMetadata.layoutSources = { source: 'layouts', description: 'Saved layouts, trash, client layouts, roles, favorites and host capabilities.' };
        try { this.timing?.('stream.common', performance.now() - commonStarted) } catch { /* Diagnostics are optional. */ }
        this.trace('common', 'complete', 0)
        if (this.directEvaluation && performance.now() - commonStarted >= 16) { await yieldToEvents(); this.throwIfCancelled(signal) }
        if (!Object.prototype.hasOwnProperty.call(commonData, 'hunterInventoryModuleId') && !(this._builderState.modules ?? []).some(module => module.id === 'hunterInventoryModuleId')) commonData.hunterInventoryModuleId = this._builderState.hunterModuleId ?? 'inventoryChanges';
        if (!Object.prototype.hasOwnProperty.call(commonData, 'traderItemMetadata') && !(this._builderState.modules ?? []).some(module => module.id === 'traderItemMetadata')) commonData.traderItemMetadata = (this._builderState.items?.map ?? {}) as any;
        if (Object.prototype.hasOwnProperty.call(commonData, 'hunterInventoryModuleId')) sourceInputs.hunterInventoryModuleId = commonData.hunterInventoryModuleId;
        streamVariableMetadata.hunterInventoryModuleId = { source: 'settings', description: '' };
        if (Object.prototype.hasOwnProperty.call(commonData, 'traderItemMetadata')) sourceInputs.traderItemMetadata = commonData.traderItemMetadata;
        streamVariableMetadata.traderItemMetadata = { source: 'items', description: '' };
        if (!Object.prototype.hasOwnProperty.call(commonData, 'streamSourceMode') && !(this._builderState.modules ?? []).some(module => module.id === 'streamSourceMode')) commonData.streamSourceMode = this.apiStorage.traderSourceMode ?? null;
        if (!Object.prototype.hasOwnProperty.call(commonData, 'traderSourceAttempted') && !(this._builderState.modules ?? []).some(module => module.id === 'traderSourceAttempted')) commonData.traderSourceAttempted = !!this.apiStorage.loadTraderState;
        if (Object.prototype.hasOwnProperty.call(commonData, 'streamSourceMode')) sourceInputs.streamSourceMode = commonData.streamSourceMode;
        if (Object.prototype.hasOwnProperty.call(commonData, 'traderSourceAttempted')) sourceInputs.traderSourceAttempted = commonData.traderSourceAttempted;
        streamVariableMetadata.streamSourceMode = { source: 'host', description: 'Client source mode.' };
        streamVariableMetadata.traderSourceAttempted = { source: 'host', description: 'Whether the Trader source can be requested.' };
        const needsCrafterSource = this._builderState.showingModuleId === 'crafterStatus' || Object.entries(layouts).some(([id, layout]) => (!requestedLayouts || requestedLayouts.has(id) || id === showingLayoutId) && /\b(?:crafterSource|crafterSourceError|crafterStatus)\b/.test([layout.formulaJavaScript, layout.htmlTemplate, layout.cssTemplate].join(' ')))
            || (this._builderState.modules ?? []).some(module => module.source !== DEFAULT_CRAFTER_STATUS_MODULE.source && /\b(?:crafterSource|crafterSourceError|crafterStatus)\b/.test(module.source ?? ''))
        let crafterSourceAttempted = false, crafterSourceLoadFailed = false
        if (this.apiStorage.loadCrafterState && needsCrafterSource) {
            crafterSourceAttempted = true
            try {
                if (this._crafterSourceFailed) throw new Error('Crafter source unavailable')
                const crafter = this._crafterSource
                if (crafter) {
                    if (!Object.prototype.hasOwnProperty.call(commonData, 'crafterSource') && !(this._builderState.modules ?? []).some(module => module.id === 'crafterSource')) commonData.crafterSource = cloneLegacyValue(crafter) as any
                    if (Object.prototype.hasOwnProperty.call(commonData, 'crafterSource')) sourceInputs.crafterSource = commonData.crafterSource
                    streamVariableMetadata.crafterSource = { source: 'crafter', description: 'Cached blueprint catalog, recipes, and favorites.' }
                }
            } catch { crafterSourceLoadFailed = true }
        }
        for (const [name, value] of Object.entries({ crafterSourceAttempted, crafterSourceLoadFailed })) {
            if (!Object.prototype.hasOwnProperty.call(commonData, name) && !(this._builderState.modules ?? []).some(module => module.id === name)) commonData[name] = value
            if (Object.prototype.hasOwnProperty.call(commonData, name)) sourceInputs[name] = commonData[name]
            streamVariableMetadata[name] = { source: 'crafter', description: name === 'crafterSourceAttempted' ? 'Whether Crafter data loading was attempted.' : 'Whether Crafter data loading failed.' }
        }
        let trader: Awaited<ReturnType<NonNullable<IApiStorage['loadTraderState']>>>
        if (this.apiStorage.loadTraderState) {
            try { trader = this._traderSource === undefined ? undefined : cloneLegacyValue(this._traderSource) } catch { trader = undefined }
            if (trader) {
                if (!Object.prototype.hasOwnProperty.call(commonData, 'traderSource') && !(this._builderState.modules ?? []).some(module => module.id === 'traderSource')) commonData.traderSource = trader as any;
                if (Object.prototype.hasOwnProperty.call(commonData, 'traderSource')) sourceInputs.traderSource = commonData.traderSource;
                streamVariableMetadata.traderSource = { source: 'trader', description: '' };
            }
        }
        const modulesStarted = performance.now()
        this.throwIfCancelled(signal)
        let trackedInventoryRevision: string | undefined
        let trackedHistoryRevision: string | undefined
        const inventorySnapshotCurrent = () => {
            try { return this._variablesBuilders.filter(builder => builder.getName() === 'inventory').every(builder => (builder.isSnapshotCurrent?.() ?? true) && (!inventoryVersions.has(builder) || builder.snapshotVersion?.() === inventoryVersions.get(builder))) }
            catch { return false }
        }
        if (inventorySnapshotCurrent() && this.trustedPlainContext && this._trackedInventorySources) try { trackedHistoryRevision = this._trackedInventorySources(); trackedInventoryRevision = JSON.stringify([this._inventoryCacheRevision, trackedHistoryRevision]) } catch { /* Use validation when tracking is unavailable. */ }
        if (!areDirectModulesAudited(this._builderState.modules ?? [])) this._inventoryOwnership?.markExposed()
        const directCacheSafe = inventorySnapshotCurrent() && this.directEvaluation && !validatingId && !!requestedLayouts && Object.entries(layouts)
            .filter(([id]) => requestedLayouts.has(id)).every(([, layout]) => isAuditedDirectLayout(layout.formulaJavaScript) || (!!layout.formulaJavaScript && this.apiStorage.cacheSafeLayoutSources?.includes(layout.formulaJavaScript) === true) || (this._inventoryOwnership?.isSafe() === true && isInventoryPreservingCustomLayout(layout.formulaJavaScript)))
        const catalogDemand = !!this._builderState.showingModuleId || Object.entries(layouts).some(([id, layout]) =>
            (requestedLayouts?.has(id) || this._builderState.usedLayouts?.includes(id) || this._overviewLayouts.has(id) || showingLayoutId === id || validatingId === id) &&
            (usesCommonVariables(id, layout, layouts['entropiaflow.variables']) || (layout.dependencies ?? []).includes('variablesCatalog') || /\b(?:variablesCatalog|variableRows|streamVariables|streamVariableMetadata)\b/.test([layout.htmlTemplate, layout.cssTemplate, layout.formulaJavaScript].join(' ')))) ||
            (this._builderState.modules ?? []).some(module => module.id !== 'variablesCatalog' && ((module.dependencies ?? []).includes('variablesCatalog') || /\b(?:variablesCatalog|variableRows|streamVariables|streamVariableMetadata|streamSourceRecords)\b/.test(module.source)));
        const catalogInput = catalogDemand && !Object.prototype.hasOwnProperty.call(commonData, 'streamSourceRecords') && !(this._builderState.modules ?? []).some(module => module.id === 'streamSourceRecords') ? { streamSourceRecords: { values: sourceInputs, metadata: streamVariableMetadata } as any } : {};
        const moduleInputs = { ...commonData, ...catalogInput, ...(!Object.prototype.hasOwnProperty.call(commonData, 'overlayBackgroundType') && !(this._builderState.modules ?? []).some(module => module.id === 'overlayBackgroundType') ? { overlayBackgroundType: null } : {}) };
        const ownership = this._inventoryOwnership
        // Only narrow evaluation when every consumer is a known layout. Editors,
        // catalogs, previews, and unrecognized formulas retain the full module set.
        const requestedConsumers = requestedLayouts && [...requestedLayouts].map(id => layouts[id]);
        const canNarrowModules = this.apiStorage.traderSourceMode === 'standalone' && !validatingId && !this._builderState.showingModuleId && !catalogDemand && !needsModuleManager && !this._includePreviewLayouts && this._overviewLayouts.size === 0 && !!requestedConsumers?.length && requestedConsumers.every(layout => !!layout && (isAuditedDirectLayout(layout.formulaJavaScript) || layout.formulaJavaScript === receivedDamageLayout.formulaJavaScript));
        const requestedModuleIds = canNarrowModules ? new Set(requestedConsumers!.flatMap(layout => layout.dependencies ?? [])) : undefined;
        if (requestedModuleIds && (this._builderState.modules ?? []).some(module => module.id === 'overlayAppearance')) requestedModuleIds.add('overlayAppearance');
        const moduleResults = await evaluateSharedModulesAsync(this._builderState.modules ?? [], moduleInputs, this._sharedFormulaCache, (event, index) => this.trace('module', event, index), { signal, timeoutMs: this.moduleTimeoutMs, timing: this.timing, requestedModuleIds, trustedPlainContext: this.trustedPlainContext, trackedInventoryRevision, trackedHistoryRevision, directEvaluation: this.directEvaluation, directCacheSafe, inventoryOwnershipCurrent: () => inventorySnapshotCurrent() && (!ownership || this._inventoryOwnership === ownership && ownership.isSafe()), verifiedOwnedHistory: ownership?.isVerified ? () => inventorySnapshotCurrent() && this._inventoryOwnership === ownership && ownership.isVerified!() : false });
        try { this.timing?.('stream.modules', performance.now() - modulesStarted) } catch { /* Diagnostics are optional. */ }
        this.reportDataSizes(commonData, moduleResults.outputs)
        if (this.directEvaluation && performance.now() - modulesStarted >= 16) { await yieldToEvents(); this.throwIfCancelled(signal) }
        Object.assign(commonData, moduleResults.outputs, { sharedModuleErrors: moduleResults.errors, __sharedModuleIds: Object.keys(moduleResults.outputs) });
        if (needsModuleManager && !Object.prototype.hasOwnProperty.call(commonData, 'moduleManagerInfo') && !(this._builderState.modules ?? []).some(module => module.id === 'moduleManagerInfo')) commonData.moduleManagerInfo = { errors: cloneLegacyValue(moduleResults.errors), variables: [
            ...Object.entries(streamVariableMetadata).map(([name, metadata]) => ({ name, ...metadata })),
            ...Object.entries(moduleResults.outputs).flatMap(([id, output]) => Object.keys(output ?? {}).map(name => ({ name: `${id}.${name}`, source: `module:${id}`, description: '' }))),
        ] } as any;
        // Existing layouts can continue reading their old names without
        // exposing calculated aggregates as common source variables. Real user
        // values and overlay state always take precedence.
        const summary: any = moduleResults.outputs.gameLogSummary;
        const eventModule: any = moduleResults.outputs.gameLogEvents;
        const statsModule: any = moduleResults.outputs.gameLogStats;
        const legacyValues: Record<string, any> = {};
        const crafterStatus: any = moduleResults.outputs.crafterStatus;
        if (typeof crafterStatus?.sourceError === 'string' && crafterStatus.sourceError) legacyValues.crafterSourceError = crafterStatus.sourceError;
        const variablesCatalog: any = moduleResults.outputs.variablesCatalog;
        if (variablesCatalog?.available !== false && variablesCatalog) {
            if (Object.prototype.hasOwnProperty.call(variablesCatalog, 'rows')) legacyValues.variableRows = variablesCatalog.rows;
            if (Object.prototype.hasOwnProperty.call(variablesCatalog, 'values')) legacyValues.streamVariables = variablesCatalog.values;
            if (Object.prototype.hasOwnProperty.call(variablesCatalog, 'metadata')) legacyValues.streamVariableMetadata = variablesCatalog.metadata;
        }
        const hunterItems: any = moduleResults.outputs.hunterItems;
        if (requestedLayouts?.has('entropiaflow.inventory-change') || this._builderState.usedLayouts?.includes('entropiaflow.inventory-change')) this.queueInventoryTypes(hunterItems?.selectedOutput?.huntingDiff);
        commonData.inventoryTypePending = Object.fromEntries([...this.inventoryTypePending].map(name => [name, true]));
        if (hunterItems && Object.prototype.hasOwnProperty.call(hunterItems, 'selectedOutput')) legacyValues.hunterItemsOutput = hunterItems.selectedOutput;
        if (hunterItems && typeof hunterItems.selectedError === 'string') legacyValues.hunterItemsError = hunterItems.selectedError;
        const traderOutput: any = moduleResults.outputs.traderInventory;
        if (traderOutput?.legacyAuction) legacyValues.traderAuction = traderOutput.legacyAuction;
        if (typeof traderOutput?.legacyAuctionError === 'string') legacyValues.traderAuctionError = traderOutput.legacyAuctionError;
        if (typeof traderOutput?.sourceError === 'string' && traderOutput.sourceError) legacyValues.traderSourceError = traderOutput.sourceError;
        const inventoryOutput: any = moduleResults.outputs.inventoryChanges;
        if (typeof inventoryOutput?.inventorySourceError === 'string' && inventoryOutput.inventorySourceError) legacyValues.inventorySourceError = inventoryOutput.inventorySourceError;
        if (summary && summary.summarySourceAvailable !== false) for (const [oldName, newName] of Object.entries({ loot: 'lootTotals', kills: 'killGroups', team: 'teamSummary', tier: 'tierLevels', skill: 'skillGains' })) {
            if (Object.prototype.hasOwnProperty.call(summary, newName)) legacyValues[oldName] = summary[newName];
        }
        if (eventModule && eventModule.sourceAvailable !== false) for (const [oldName, newName] of Object.entries({ global: 'globalEvents', trade: 'tradeEvents', event: 'systemEvents', enhancerBroken: 'brokenEnhancers' })) {
            if (Object.prototype.hasOwnProperty.call(eventModule, newName)) legacyValues[oldName] = eventModule[newName];
        }
        if (eventModule?.sourceAvailable !== false && eventModule && Object.prototype.hasOwnProperty.call(eventModule, 'recentLines')) legacyValues.raw = eventModule.recentLines;
        if (statsModule && statsModule.statsSourceAvailable !== false && statsModule.statistics && typeof statsModule.statistics === 'object') for (const name of gameLogStatsKeys) {
            if (Object.prototype.hasOwnProperty.call(statsModule.statistics, name)) legacyValues[name] = statsModule.statistics[name];
        }
        const inventoryChanges: any = moduleResults.outputs.inventoryChanges;
        if (inventoryChanges && inventoryChanges.available !== false) for (const name of ['delta', 'deltaNoMarkup', 'deltaWithMarkup', 'deltaBackColor', 'deltaWord']) {
            if (!Object.prototype.hasOwnProperty.call(inventoryChanges, name)) continue;
            const value = inventoryChanges[name];
            if (name === 'deltaNoMarkup' || name === 'deltaWithMarkup') {
                if (typeof value === 'number' && Number.isFinite(value)) legacyValues[name] = value.toFixed(2);
            } else if (value !== undefined) legacyValues[name] = value;
        }
        const inventoryModule: any = moduleResults.outputs.currentInventory;
        const settingsModule: any = moduleResults.outputs.inventorySettings;
        const accountModule: any = moduleResults.outputs.accountStatus;
        if (inventoryModule) {
            if (inventoryModule.inventoryAvailable !== false) {
                if (Object.prototype.hasOwnProperty.call(inventoryModule, 'snapshotTime')) legacyValues.inventoryTime = inventoryModule.snapshotTime;
                if (Object.prototype.hasOwnProperty.call(inventoryModule, 'itemRows')) legacyValues.items = inventoryModule.itemRows;
            }
            if (Object.prototype.hasOwnProperty.call(inventoryModule, 'snapshotAvatar')) legacyValues.inventoryAvatarName = inventoryModule.snapshotAvatar;
        }
        if (settingsModule && Object.prototype.hasOwnProperty.call(settingsModule, 'markupSettings')) legacyValues.inventoryMarkups = settingsModule.markupSettings;
        if (accountModule) {
            if (Object.prototype.hasOwnProperty.call(accountModule, 'statusMessage')) legacyValues.message = accountModule.statusMessage;
            if (Object.prototype.hasOwnProperty.call(accountModule, 'accountAvatar')) legacyValues.avatar = accountModule.accountAvatar;
        }
        const appearanceDependents = new Set(['overlayAppearance']);
        for (const module of this._builderState.modules ?? []) {
            if (module.id !== 'overlayAppearance' && /\b(?:backDark|logoUrl)\b/.test(module.source)) {
                const roots = [...overviewJavaScriptUsage(module.source).names].map(name => name.split('.')[0]);
                if (roots.includes('backDark') || roots.includes('logoUrl')) appearanceDependents.add(module.id);
            }
        }
        let changedAppearanceDependencies = true;
        while (changedAppearanceDependencies) { changedAppearanceDependencies = false; for (const module of this._builderState.modules ?? []) if (!appearanceDependents.has(module.id) && module.dependencies.some(id => appearanceDependents.has(id))) { appearanceDependents.add(module.id); changedAppearanceDependencies = true; } }
        const versionDependents = new Set(['layoutVersions']);
        for (const module of this._builderState.modules ?? []) {
            if (module.id !== 'layoutVersions' && /\blayoutVersionData\b/.test(module.source) && [...overviewJavaScriptUsage(module.source).names].some(name => name.split('.')[0] === 'layoutVersionData')) versionDependents.add(module.id);
        }
        let changedVersionDependencies = true;
        while (changedVersionDependencies) { changedVersionDependencies = false; for (const module of this._builderState.modules ?? []) if (!versionDependents.has(module.id) && module.dependencies.some(id => versionDependents.has(id))) { versionDependents.add(module.id); changedVersionDependencies = true; } }
        const sharedImageConflict = commonImageConflict || Object.prototype.hasOwnProperty.call(moduleResults.outputs, 'image');
        const sharedFormulaVariables: StreamStateVariable[] = Object.entries(moduleResults.outputs).flatMap(([id, value]) => [
            { name: id, value, moduleId: id },
            ...(value && typeof value === 'object' && !Array.isArray(value)
                ? Object.entries(value).map(([name, nested]) => ({ name: `${id}.${name}`, value: nested, moduleId: id })) : [])
        ]);
        const layoutTuple: [string, StreamStateVariable[], StreamRenderObject][] = []
        const snapshotProjections = new Map<string, { entries: [string, any][]; value: Record<string, any> }>()
        const refreshResults = new Map<string, { key: string; variables: StreamStateVariable[]; optedIn?: boolean }>()
        let sliceStarted = performance.now()
        let layoutIndex = 0
        const work: [string, StreamSavedLayout, string][] = Object.entries(layouts).map(([id, layout]) => [id, layout, id]);
        for (const [overlayId, overlay] of Object.entries(this._overlayInstances)) {
            if (!this._activeOverlays.has(overlayId)) continue;
            const definition = layouts[overlay.definitionId] ?? this.clientOverlayDefinition(overlay.definitionId);
            if (definition) work.push([`overlay:${overlayId}`, { ...definition, state: { ...overlay.state, ...this._overlaySessionState.get(overlayId), ...(this._overlayActionBusy.has(overlayId) ? { layoutActionBusy: this._overlayActionBusy.get(overlayId) } : {}) }, backgroundType: overlay.backgroundType }, overlay.definitionId]);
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
            return { id, name: layout.name, clonedFrom: layout.clonedFrom, author: layout.author, description: layout.description, layoutSpecification: layout.layoutSpecification, lastModified: layout.lastModified, readonly: !!layout.readonly, purpose: layout.purpose ?? 'normal', resizeMode: layout.resizeMode ?? 'scale', roles: layout.roles ?? [], dependencies: layout.dependencies ?? [], formulaJavaScript: layout.formulaJavaScript ?? '', htmlTemplate: layout.htmlTemplate ?? '', cssTemplate: layout.cssTemplate ?? '', images: layout.images ?? [], highlightedSource: cached.highlighted }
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
            // Name phases by bundled layout: indexes follow the calculation order.
            const timingName = definitionId.startsWith('entropiaflow.') ? definitionId : 'custom'
            let phaseStarted = performance.now()
            const reportPhase = (phase: string) => {
                const finished = performance.now()
                try { this.timing?.(`layout.id.${timingName}.${phase}`, finished - phaseStarted) } catch { /* Diagnostics are optional. */ }
                phaseStarted = finished
            }
            let state = layout.state ?? {};
            const conversationTarget = typeof state.conversationTarget === 'string' ? state.conversationTarget : '';
            let conversationData: Record<string, unknown> = { target: conversationTarget, messages: [], status: { state: 'ready' } };
            const conversation = this._conversations.get(conversationTarget);
            if (conversation) {
                try { conversationData = { ...cloneLegacyValue(conversation), ...(conversation.status.state !== 'error' ? { elapsedSeconds: conversation.status.state === 'updating' && conversation.status.startedAt ? Math.max(0, Math.floor((Date.now() - conversation.status.startedAt) / 1000)) : 0 } : {}) }; }
                catch (error) { conversationData = { target: conversationTarget, messages: [], status: { state: 'error', detail: error instanceof Error ? error.message : String(error) } }; }
            }
            const appearanceRoots = [...getUsedVariablesInTemplateList([layout.htmlTemplate, layout.cssTemplate]), ...overviewJavaScriptUsage(layout.formulaJavaScript).names].map(name => name.split('.')[0]);
            const versionsNeeded = /\b(?:layoutVersions|layoutVersionData|layoutVersionSource)\b/.test([layout.htmlTemplate, layout.cssTemplate, layout.formulaJavaScript].join(' ')) || (layout.dependencies ?? []).some(id => versionDependents.has(id)) || appearanceRoots.some(id => versionDependents.has(id));
            const versionSourceRequested = appearanceRoots.includes('layoutVersionSource') && !Object.prototype.hasOwnProperty.call(commonData, 'layoutVersionSource') && !Object.prototype.hasOwnProperty.call(state, 'layoutVersionSource');
            let layoutVersionSource: Record<string, unknown> = {};
            if (versionsNeeded && typeof state.layoutDiffTarget === 'string' && state.layoutDiffTarget) {
                try {
                    const stream = this._versionStream;
                    if (!stream) throw new Error('Layout versions are unavailable');
                    const history = stream.layoutEditing?.[state.layoutDiffTarget];
                    const fields = ['name', 'description', 'author', 'roles', 'dependencies', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'images', 'resizeMode', 'purpose'];
                    const snapshot = (value: any) => value ? cloneLegacyValue(Object.fromEntries(fields.filter(key => Object.prototype.hasOwnProperty.call(value, key)).map(key => [key, value[key]]))) : undefined;
                    layoutVersionSource = { target: state.layoutDiffTarget, layout: snapshot(stream.layouts[state.layoutDiffTarget]), cloned: snapshot(stream.layouts[stream.layouts[state.layoutDiffTarget]?.clonedFrom ?? '']), history: history ? { undo: history.undo.map(snapshot), redo: history.redo.map(snapshot) } : undefined, first: state.layoutDiffFirst, second: state.layoutDiffSecond };
                } catch (error) { layoutVersionSource = { error: `Could not load versions: ${error instanceof Error ? error.message : String(error)}. Please retry.` }; }
            }
            const imageAssets = { ...sharedImages, ...Object.fromEntries((layout.images ?? []).map(v => [v.name, v.value])) };
            const namespaceConflict = rawImageConflict || ((layout.dependencies ?? []).includes('image') && sharedImageConflict) || Object.prototype.hasOwnProperty.call(state, 'image');
            const appearanceModule = (this._builderState.modules ?? []).find(module => module.id === 'overlayAppearance');
            const appearanceNeeded = /\b(?:overlayAppearance|backDark|logoUrl)\b/.test([layout.htmlTemplate, layout.cssTemplate, layout.formulaJavaScript].join(' ')) || (layout.dependencies ?? []).some(id => appearanceDependents.has(id)) || appearanceRoots.some(id => appearanceDependents.has(id)) || Object.keys(backDarkFormulaObj).length > 0;
            let overlayOutputs = moduleResults.outputs, overlayErrors = moduleResults.errors;
            if ((appearanceNeeded && appearanceModule) || versionsNeeded) {
                const overlayContext = { ...moduleInputs, img: imageAssets, ...(!Object.prototype.hasOwnProperty.call(commonData, 'overlayBackgroundType') ? { overlayBackgroundType: layout.backgroundType ?? null } : {}), ...(versionsNeeded && !Object.prototype.hasOwnProperty.call(commonData, 'layoutVersionSource') ? { layoutVersionSource: layoutVersionSource as any } : {}) };
                if (versionsNeeded || (appearanceModule && (appearanceDependents.size > 1 || appearanceModule.dependencies.length > 0 || appearanceModule.source !== DEFAULT_OVERLAY_APPEARANCE_MODULE.source))) {
                    const evaluated = await evaluateSharedModulesAsync(this._builderState.modules ?? [], overlayContext, undefined, undefined, { signal, timeoutMs: this.moduleTimeoutMs, trustedPlainContext: this.trustedPlainContext, directEvaluation: this.directEvaluation });
                    overlayOutputs = evaluated.outputs; overlayErrors = evaluated.errors;
                } else if (appearanceModule) {
                    const missing = appearanceModule.dependencies.find(id => !Object.prototype.hasOwnProperty.call(moduleResults.outputs, id));
                    if (missing) { overlayOutputs = { ...moduleResults.outputs }; delete overlayOutputs.overlayAppearance; overlayErrors = { ...moduleResults.errors, overlayAppearance: moduleResults.errors[missing] ?? `Missing module ${missing}` }; }
                    else {
                        const context = { ...overlayContext, ...Object.fromEntries(appearanceModule.dependencies.map(id => [id, moduleResults.outputs[id]])) };
                        const evaluated = await evaluateSharedModulesAsync([{ ...appearanceModule, dependencies: [] }], context, undefined, undefined, { signal, timeoutMs: this.moduleTimeoutMs, trustedPlainContext: this.trustedPlainContext, directEvaluation: this.directEvaluation });
                        overlayOutputs = { ...moduleResults.outputs }; delete overlayOutputs.overlayAppearance; Object.assign(overlayOutputs, evaluated.outputs); overlayErrors = { ...moduleResults.errors }; delete overlayErrors.overlayAppearance; Object.assign(overlayErrors, evaluated.errors);
                    }
                }
            }
            const scopedModuleIds = new Set([...(appearanceNeeded ? appearanceDependents : []), ...(versionsNeeded ? versionDependents : [])]);
            const layoutVersionData = overlayOutputs.layoutVersions ?? { error: `Layout version comparison is unavailable: ${overlayErrors.layoutVersions ?? 'restore or enable layoutVersions'}.`, versions: [], changes: [] };
            const appearance: any = overlayOutputs.overlayAppearance;
            const backDark = typeof appearance?.backDark === 'boolean' ? appearance.backDark : false;
            const perOverlayValues = { ...legacyValues };
            if (overlayOutputs !== moduleResults.outputs) {
                for (const [name, binding] of Object.entries(legacyDerivedBindings)) {
                    if (!scopedModuleIds.has(binding.module) || binding.module === 'variablesCatalog') continue;
                    delete perOverlayValues[name];
                    try {
                        const value = legacyOutputValue(name, binding, overlayOutputs, true);
                        if (value === undefined || (name === 'backDark' && typeof value !== 'boolean') || (name === 'logoUrl' && typeof value !== 'string')) continue;
                        perOverlayValues[name] = value;
                    } catch { /* Report invalid compatibility outputs as unavailable. */ }
                }
                delete perOverlayValues.variableRows; delete perOverlayValues.streamVariables; delete perOverlayValues.streamVariableMetadata;
                const scopedCatalog: any = overlayOutputs.variablesCatalog;
                if (scopedCatalog && scopedCatalog.available !== false) {
                    if (Object.prototype.hasOwnProperty.call(scopedCatalog, 'rows')) perOverlayValues.variableRows = scopedCatalog.rows;
                    if (Object.prototype.hasOwnProperty.call(scopedCatalog, 'values')) perOverlayValues.streamVariables = scopedCatalog.values;
                    if (Object.prototype.hasOwnProperty.call(scopedCatalog, 'metadata')) perOverlayValues.streamVariableMetadata = scopedCatalog.metadata;
                }
            }
            if (appearance && typeof appearance.backDark === 'boolean') perOverlayValues.backDark = appearance.backDark;
            if (appearance && typeof appearance.logoUrl === 'string') perOverlayValues.logoUrl = appearance.logoUrl;
            const needsRows = usesCommonVariables(definitionId, layout, layouts['entropiaflow.variables'])
                && (showingLayoutId === id || id === validatingId || requestedLayouts?.has(definitionId) || this._builderState.usedLayouts?.includes(definitionId) || this._overviewLayouts.has(definitionId));
            const hasCatalog = usesCatalog(layout)
            const usage = overviewJavaScriptUsage(layout.formulaJavaScript);
            const sourceFormulas = Object.fromEntries(Object.entries(vObjNoBackDark).filter(([, value]) => typeof value === 'string' && value.startsWith('=')));
            const formulaReferences = new Set<string>();
            for (const value of [...Object.values(sourceFormulas), ...Object.values(state)]) if (typeof value === 'string' && value.startsWith('=')) {
                try { for (const name of parseFormula(value.slice(1)).usedVariables) formulaReferences.add(name); } catch { /* Existing formula errors are reported by the evaluator. */ }
            }
            const explicitReferenced = new Set([
                ...getUsedVariablesInTemplateList([layout.htmlTemplate, layout.cssTemplate]).map(name => name.split('.')[0]),
                ...[...usage.names].map(name => name.split('.')[0]),
                ...formulaReferences,
            ]);
            if (needsRows) { explicitReferenced.add('variableRows'); explicitReferenced.add('streamVariables'); explicitReferenced.add('streamVariableMetadata'); }
            if ((layout.htmlTemplate ?? '').includes('data-trader-auction')) { explicitReferenced.add('traderAuction'); explicitReferenced.add('traderAuctionError'); }
            if ((layout.htmlTemplate ?? '').includes('data-hunter-items')) { explicitReferenced.add('hunterItemsOutput'); explicitReferenced.add('hunterItemsError'); explicitReferenced.add('inventoryMarkups'); }
            const dynamicGlobals = usage.uncertain && /\b(?:this|window|self|globalThis|eval)\b/.test(layout.formulaJavaScript ?? '');
            if (Object.keys(backDarkFormulaObj).length) explicitReferenced.add('backDark');
            const referenced = new Set([...explicitReferenced, ...(dynamicGlobals ? Object.keys(perOverlayValues) : [])]);
            const declaredModules = new Set(layout.dependencies ?? []);
            const moduleIds = new Set((this._builderState.modules ?? []).map(module => module.id));
            const moduleOutputIds = new Set(Object.keys(moduleResults.outputs));
            const hiddenModuleIds = new Set([...moduleOutputIds].filter(id => !declaredModules.has(id) || (scopedModuleIds.has(id) && !Object.prototype.hasOwnProperty.call(overlayOutputs, id))));
            const layoutCommon = Object.fromEntries(Object.entries(commonData).filter(([name]) => name !== '__sharedModuleIds' && !hiddenModuleIds.has(name)));
            const layoutOutputs = Object.fromEntries(Object.entries(overlayOutputs).filter(([name]) => declaredModules.has(name)));
            const layoutInputs = { ...layoutCommon, ...layoutOutputs };
            let scopedSnapshots: Record<string, any> = {};
            if (hasCatalog) {
                const entries = Object.entries(snapshots);
                const projectionKey = JSON.stringify([...declaredModules].sort());
                const cached = snapshotProjections.get(projectionKey);
                if (cached && cached.entries.length === entries.length && entries.every(([id, snapshot], index) => cached.entries[index][0] === id && cached.entries[index][1] === snapshot)) scopedSnapshots = cached.value;
                else {
                    scopedSnapshots = Object.fromEntries(entries.map(([snapshotId, snapshot]) => [snapshotId, scopeLayoutSnapshot(snapshot, declaredModules, moduleOutputIds, legacyDerivedBindings)]));
                    snapshotProjections.set(projectionKey, { entries, value: scopedSnapshots });
                }
            }
            const legacyInputs: StreamRenderObject = {};
            for (const [name, value] of Object.entries(perOverlayValues)) {
                if (legacyDerivedBindings[name] && !declaredModules.has(legacyDerivedBindings[name].module)) continue;
                if (declaredModules.has(name)) continue;
                if (!referenced.has(name) || Object.prototype.hasOwnProperty.call(layoutInputs, name) || Object.prototype.hasOwnProperty.call(state, name)) continue;
                try { legacyInputs[name] = cloneLegacyValue(value); } catch { /* Report unverifiable compatibility inputs as unavailable. */ }
            }
            const legacyTemporal = Object.fromEntries(gameLogStatsKeys.filter(name => Object.prototype.hasOwnProperty.call(legacyInputs, name)).map(name => [name, legacyInputs[name]])) as unknown as Record<string, import('../../common/state').TemporalValue>;
            const hasLegacyFormulaInputs = [...formulaReferences].some(name => Object.prototype.hasOwnProperty.call(legacyInputs, name));
            const useVersionAlias = versionsNeeded && declaredModules.has('layoutVersions') && !declaredModules.has('layoutVersionData') && !Object.prototype.hasOwnProperty.call(layoutInputs, 'layoutVersionData');
            const backComputed = computeFormulas({ ...layoutInputs, ...(scopedModuleIds.size ? { sharedModuleErrors: overlayErrors } : {}), ...(hasLegacyFormulaInputs ? sourceFormulas : {}), ...legacyInputs, conversationData: conversationData as any, ...(versionSourceRequested ? { layoutVersionSource: cloneLegacyValue(layoutVersionSource) } : {}), ...(useVersionAlias ? { layoutVersionData: layoutVersionData as any } : {}), ...(hasCatalog ? { layoutCatalog: catalog as any, layoutSnapshots: scopedSnapshots } : {}), img: imageAssets, ...(!namespaceConflict ? { image: imageAssets } : {}), ...(!Object.prototype.hasOwnProperty.call(commonData, 'overlayBackgroundType') ? { overlayBackgroundType: layout.backgroundType ?? null } : {}), ...backDarkFormulaObj, ...state }, { ...tObj, ...legacyTemporal });
            const failedDependency = layout.dependencies?.find(dependency =>
                !Object.prototype.hasOwnProperty.call(overlayOutputs, dependency))
            reportPhase('inputs')
            const layoutStarted = performance.now()
            const source = layout.formulaJavaScript ?? ''
            const shareable = this.trustedPlainContext && id !== validatingId && !failedDependency &&
                hasCacheableFormulaSyntax(source)
            let key = shareable ? dataSnapshot([state, appearanceRoots.includes('overlayBackgroundType') || dynamicGlobals ? layout.backgroundType ?? null : null, [...scopedModuleIds].map(id => overlayOutputs[id]), namespaceConflict]) : undefined
            const candidate = refreshResults.get(definitionId)
            if (candidate?.optedIn && this.trustedPlainContext && !this.directEvaluation && !failedDependency && !validatingId) key = refreshInputFingerprint(backComputed)
            const previous = key === undefined ? undefined : candidate
            let reused: StreamStateVariable[] | undefined
            if (previous && previous.key === key) {
                try { reused = structuredClone(previous.variables) } catch { /* Recalculate values that cannot be cloned. */ }
            }
            reportPhase('key')
            let layoutVariables = failedDependency
                ? [{ name: '!error', value: `Layout ${layout.name} requires module ${failedDependency}: ${overlayErrors[failedDependency] ?? 'module is missing'}` }]
                : reused ?? await this.getLayoutVariables(backComputed, layout, id === validatingId ? 1000000 : undefined, currentIndex, signal);
            reportPhase('script')
            const initialVariables = layoutVariables
            const optedIn = initialVariables.some(variable => variable.name === '__reuseWithinRefresh' && variable.value === true)
            layoutVariables = layoutVariables.filter(variable => variable.name !== '__reuseWithinRefresh')
            // Evaluate state requests to a fixed point before making any durable write.
            // Previews and validation never own an overlay and cannot write state.
            const overlayId = id.startsWith('overlay:') ? id.slice(8) : undefined;
            const originalOverlay = overlayId ? this._overlayInstances[overlayId] : undefined;
            const originalState = dataSnapshot(originalOverlay?.state);
            const originalSession = overlayId ? this._overlaySessionState.get(overlayId) : undefined;
            let nextSession = { ...originalSession };
            let nextDurable = { ...(originalOverlay?.state ?? state) };
            let stateChanged = false;
            let sessionChanged = false;
            for (let pass = 0; ; pass++) {
                const durableRequest = layoutVariables.find(variable => variable.name === '__stateUpdates');
                const sessionRequest = layoutVariables.find(variable => variable.name === '__sessionStateUpdates');
                layoutVariables = layoutVariables.filter(variable => variable.name !== '__stateUpdates' && variable.name !== '__sessionStateUpdates');
                if (layoutVariables.some(variable => variable.name === '!error')) { stateChanged = false; sessionChanged = false; break; }
                const requests = [durableRequest, sessionRequest].filter(Boolean);
                if (!requests.length) break;
                if (requests.some(request => !request!.value || typeof request!.value !== 'object' || Array.isArray(request!.value) || Object.entries(request!.value).some(([name, value]) => !name || name === '__proto__' || name === 'constructor' || name === 'prototype' || (typeof value !== 'string' && value !== null)))) {
                    layoutVariables = [{ name: '!error', value: 'Invalid layout state updates: expected an object of string or null values.' }];
                    stateChanged = false; sessionChanged = false; break;
                }
                if (!overlayId || validatingId || !originalOverlay || !this._activeOverlays.has(overlayId) || !this._activeRefresh || signal !== this._activeRefresh.signal) break;
                const durableChanges = Object.entries(durableRequest?.value ?? {}).filter(([name, value]) => value === null ? nextDurable[name] != null : nextDurable[name] !== value);
                const sessionChanges = Object.entries(sessionRequest?.value ?? {}).filter(([name, value]) => value === null ? nextSession[name] !== null : nextSession[name] !== value);
                if (!durableChanges.length && !sessionChanges.length) break;
                if (pass >= 8) {
                    layoutVariables = [{ name: '!error', value: 'Layout state updates did not converge.' }];
                    stateChanged = false; sessionChanged = false; break;
                }
                if (durableChanges.length) { nextDurable = { ...nextDurable, ...Object.fromEntries(durableChanges) }; stateChanged = true; }
                if (sessionChanges.length) { nextSession = { ...nextSession, ...Object.fromEntries(sessionChanges) }; sessionChanged = true; }
                layoutVariables = await this.getLayoutVariables({ ...backComputed, ...nextDurable, ...nextSession }, layout, undefined, currentIndex, signal);
                layoutVariables = layoutVariables.filter(variable => variable.name !== '__reuseWithinRefresh');
            }
            if ((stateChanged || sessionChanged) && overlayId && originalOverlay) {
                try {
                    await this.mutateOverlay(async step => {
                        this.throwIfCancelled(signal);
                        const current = this._overlayInstances[overlayId];
                        if (!this._activeOverlays.has(overlayId) || current !== originalOverlay || this._overlaySessionState.get(overlayId) !== originalSession || current.definitionId !== definitionId || dataSnapshot(current.state) !== originalState || (this._builderState.layouts?.[definitionId] ?? this.clientOverlayDefinition(definitionId))?.formulaJavaScript !== source) throw new Error('Layout state update became stale.');
                        if (stateChanged) {
                            if (!this.apiStorage.saveOverlay) throw new Error('Overlay storage is unavailable.');
                            const { layoutActionBusy: _transient, ...persistedState } = nextDurable;
                            const next = { ...current, state: persistedState };
                            await step('overlay-save', () => this.apiStorage.saveOverlay!(overlayId, next));
                            if (signal?.aborted || this.signal?.aborted || this._overlayInstances[overlayId] !== current || !this._activeOverlays.has(overlayId) || this._overlaySessionState.get(overlayId) !== originalSession) {
                                await step('overlay-restore', () => this.apiStorage.saveOverlay!(overlayId, this._overlayInstances[overlayId] ?? current));
                                this.throwIfCancelled(signal);
                                throw new Error('Layout state update became stale.');
                            }
                            this._overlayInstances[overlayId] = next;
                            this._dirty = true;
                        }
                        if (sessionChanged) this._overlaySessionState.set(overlayId, nextSession);
                        state = { ...nextDurable, ...nextSession };
                    }, 'change-state');
                } catch (error) {
                    if (error?.name === 'AbortError') throw error;
                    layoutVariables = [{ name: '!error', value: `Could not save layout state: ${error instanceof Error ? error.message : String(error)}` }];
                }
            }
            if (reused) try { this.timing?.('layout.reuse', 0) } catch { /* Optional diagnostics. */ }
            if (!reused && !layoutVariables.some(variable => variable.name === '!error')) {
                const optedInKey = optedIn && this.trustedPlainContext && !this.directEvaluation && !failedDependency && !validatingId ? refreshInputFingerprint(backComputed) : undefined
                const resultKey = optedIn ? optedInKey : key
                if (resultKey !== undefined) try { refreshResults.set(definitionId, { key: resultKey, variables: structuredClone(optedInKey === undefined ? layoutVariables : initialVariables), optedIn: optedInKey !== undefined }) } catch { /* Recalculate values that cannot be cloned. */ }
            }
            try { this.timing?.('layout.calculate', performance.now() - layoutStarted) } catch { /* Diagnostics are optional. */ }
            try { this.timing?.(`layout.${currentIndex}.total`, performance.now() - layoutStarted) } catch { /* Diagnostics are optional. */ }
            reportPhase('state')
            const layoutObj: StreamRenderObject = {
                ...layoutOutputs,
                ...(scopedModuleIds.size ? { sharedModuleErrors: overlayErrors, __overlayModuleIds: [...scopedModuleIds].filter(id => declaredModules.has(id) && Object.prototype.hasOwnProperty.call(overlayOutputs, id)) } : {}),
                ...(!Object.prototype.hasOwnProperty.call(commonData, 'overlayBackgroundType') ? { overlayBackgroundType: layout.backgroundType ?? null } : {}),
                ...legacyInputs,
                ...(hasLegacyFormulaInputs ? Object.fromEntries(Object.keys(sourceFormulas).map(name => [name, backComputed[name]])) : {}),
                ...Object.fromEntries(layoutVariables.map(v => [v.name, v.value])),
                conversationData: conversationData as any,
                ...(versionSourceRequested ? { layoutVersionSource: cloneLegacyValue(layoutVersionSource) } : {}),
                ...(useVersionAlias ? { layoutVersionData: layoutVersionData as any } : {}),
                ...Object.fromEntries(Object.entries(backComputed).filter(([k]) => Object.keys(backDarkFormulaObj).includes(k))),
                ...state
            };
            layoutObj.__excludedModuleIds = [...hiddenModuleIds];
            if (id.startsWith('overlay:')) { layoutObj.__backgroundType = layout.backgroundType; layoutObj.__definitionId = definitionId; }
            const layoutError = layoutVariables.find(variable => variable.name === '!error')?.value;
            const rootReferences = new Set([...usage.names].map(name => name.split('.')[0]).concat([...formulaReferences]));
            if ((layout.htmlTemplate ?? '').includes('data-trader-auction')) rootReferences.add('traderAuction');
            if ((layout.htmlTemplate ?? '').includes('data-hunter-items')) rootReferences.add('hunterItemsOutput');
            for (const template of [layout.htmlTemplate, layout.cssTemplate]) if (template) {
                try { for (const token of Mustache.parse(template)) if (['name', '&', '{', '#', '^'].includes(token[0])) rootReferences.add(String(token[1]).split('.')[0]); } catch { /* Incomplete templates remain editable. */ }
            }
            const undeclared = [...rootReferences].map(name => {
                const aliasModule = legacyDerivedBindings[name]?.module ?? (name === 'layoutVersionData' ? 'layoutVersions' : undefined);
                const directDeclared = moduleIds.has(name) && declaredModules.has(name);
                const aliasAvailable = aliasModule && declaredModules.has(aliasModule) && !Object.prototype.hasOwnProperty.call(layoutInputs, name);
                const module = directDeclared ? name : aliasAvailable ? aliasModule : moduleOutputIds.has(name) ? name : aliasModule ?? (moduleIds.has(name) ? name : undefined);
                return { name, module };
            })
                .find(({ name, module }) => module && !declaredModules.has(module) && !(name === 'image' && !namespaceConflict) && !Object.prototype.hasOwnProperty.call(state, name) && !layoutVariables.some(variable => variable.name === name) && (moduleOutputIds.has(name) || !Object.prototype.hasOwnProperty.call(commonData, name)));
            const missingLegacy = [...rootReferences].find(name => {
                const binding = legacyDerivedBindings[name];
                if (!binding || declaredModules.has(name) || Object.prototype.hasOwnProperty.call(legacyInputs, name) || Object.prototype.hasOwnProperty.call(layoutInputs, name) || Object.prototype.hasOwnProperty.call(state, name) || layoutVariables.some(variable => variable.name === name)) return false;
                if ((name === 'inventorySourceError' || name === 'traderSourceError') && (overlayOutputs[binding.module] as any)?.[binding.key] === '') return false;
                if (name === 'crafterSourceError' && (overlayOutputs[binding.module] as any)?.[binding.key] === '') return false;
                if (binding.module === 'currentInventory' && (moduleResults.outputs.currentInventory as any)?.inventoryAvailable === false) return false;
                if (binding.module === 'overlayAppearance') return true;
                if (binding.module === 'traderInventory') return Object.prototype.hasOwnProperty.call(commonData, 'inventoryHistory');
                if (binding.module === 'hunterItems') return true;
                if (binding.module === 'crafterStatus') return !!commonData.crafterSourceAttempted;
                if (binding.module === 'variablesCatalog') return catalogDemand;
                if (binding.module === 'layoutNavigation') return Object.prototype.hasOwnProperty.call(commonData, 'layoutSources');
                if (binding.module.startsWith('gameLog')) return !!(commonData.gameLogSource || commonData.gameLogSourceError);
                if (binding.module === 'currentInventory' || binding.module === 'inventoryChanges') return Object.prototype.hasOwnProperty.call(commonData, 'inventoryHistory');
                if (binding.module === 'inventorySettings') return Object.prototype.hasOwnProperty.call(commonData, 'traderItemMetadata');
                return Object.prototype.hasOwnProperty.call(commonData, 'accountStatusSource');
            });
            if (undeclared) {
                layoutObj.__layoutError = `Add the ${undeclared.module} dependency to use ${undeclared.name}.`;
                layoutObj['!error'] = layoutObj.__layoutError;
            } else if (missingLegacy) {
                const moduleId = legacyDerivedBindings[missingLegacy].module;
                const output: any = overlayOutputs[moduleId];
                layoutObj.__layoutError = `Legacy ${missingLegacy} is unavailable: ${overlayErrors[moduleId] ?? output?.error ?? commonData.gameLogSourceError ?? `restore or enable ${moduleId}`}. ${legacyModuleReferences[missingLegacy] ?? ''}`;
                if (!output || overlayErrors[moduleId]) layoutObj['!error'] = layoutObj.__layoutError;
            } else if (layoutError) layoutObj.__layoutError = String(layoutError);
            if (!layoutObj.__layoutError && (layout.dependencies ?? []).includes('variablesCatalog') && (overlayOutputs.variablesCatalog as any)?.available === false) {
                layoutObj.__layoutError = 'Variables catalog source records are unavailable. Check source name conflicts or restore the variablesCatalog module.';
            }
            const imageConflict = namespaceConflict || layoutVariables.some(v => v.name === 'image');
            layoutObj.img = imageAssets;
            if (!imageConflict) layoutObj.image = imageAssets;
            else layoutObj.__imageNamespaceError = 'The name image is already used. Rename that value to use image.name; img.name remains available.';
            if (hasCatalog) { layoutObj.layoutCatalog = catalog as any; layoutObj.layoutSnapshots = scopedSnapshots as any; }
            layoutTuple.push([id, layoutVariables, layoutObj]);
            if (useCatalog && snapshotKeys.has(id)) {
                const snapshotData: Record<string, any> = { ...backComputed, ...layoutObj };
                // Catalogs are inputs, not a nested copy of every prior catalog.
                delete snapshotData.layoutCatalog; delete snapshotData.layoutSnapshots; delete snapshotData.layoutSources;
                if (!explicitReferenced.has('variablesCatalog') && !dynamicGlobals) delete snapshotData.variablesCatalog;
                const inputs = Object.entries(variables.single).filter(([source]) => source !== 'layout' && source !== 'formula').flatMap(([source, entries]) => entries.filter(v => !v.isImage).map(v => ({ source, name: v.name, value: v.name === 'layoutSources' ? backComputed.layoutSources : snapshotData[v.name], description: v.description })));
                for (const name of Object.keys(sourceInputs)) {
                    const metadata = streamVariableMetadata[name];
                    if (metadata && (explicitReferenced.has(name) || dynamicGlobals) && !inputs.some(variable => variable.name === name)) inputs.push({ name, source: metadata.source, value: snapshotData[name], description: metadata.description });
                }
                const compatibility = Object.entries(legacyInputs).map(([name, value]) => ({ source: 'compatibility', name, value, description: legacyModuleReferences[name] ?? 'Legacy game-log value.' }));
                if (useVersionAlias && !Object.prototype.hasOwnProperty.call(state, 'layoutVersionData')) compatibility.push({ source: 'compatibility', name: 'layoutVersionData', value: layoutVersionData, description: 'Legacy layout version comparison output.' });
                if ((explicitReferenced.has('layoutSources') || dynamicGlobals) && !inputs.some(variable => variable.name === 'layoutSources') && Object.prototype.hasOwnProperty.call(sourceInputs, 'layoutSources')) inputs.push({ source: 'layouts', name: 'layoutSources', value: backComputed.layoutSources, description: streamVariableMetadata.layoutSources?.description });
                if (explicitReferenced.has('overlayBackgroundType') && !Object.prototype.hasOwnProperty.call(state, 'overlayBackgroundType')) inputs.push({ source: 'overlay', name: 'overlayBackgroundType', value: backComputed.overlayBackgroundType, description: 'Selected background type for this overlay.' });
                const overlayShared = Object.entries(layoutOutputs).filter(([moduleId]) => moduleId !== 'variablesCatalog' || explicitReferenced.has('variablesCatalog') || dynamicGlobals).flatMap(([moduleId, value]) => [
                    { name: moduleId, value, moduleId },
                    ...(value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).map(([name, nested]) => ({ name: `${moduleId}.${name}`, value: nested, moduleId })) : []),
                ]);
                const locals = layoutVariables.map(v => ({ source: 'local', name: v.name, value: v.value, description: v.description }));
                const snapshotVariables = [...inputs, ...compatibility, ...overlayShared.map(v => ({ source: v.moduleId ? `module:${v.moduleId}` : 'local', name: v.name, value: v.value })), ...locals];
                const recursiveNames = new Set(layoutVariables.filter(v => containsRecursiveOverviewRow(v.value, v.name, this._overviewMetadataMarker)).map(v => v.name));
                const referencedVariables = overviewRows(layout, snapshotData, snapshotVariables, state).map(row => ({
                    ...row, [this._overviewMetadataMarker]: true,
                    ...(row.source === 'local' && recursiveNames.has(row.name) && row.copyValue && row.copyValue.length > 256
                        ? { copyValue: `${row.copyValue.slice(0, 256)}…`, copyValueTruncated: true } : {}),
                }));
                snapshots[id] = { definitionId, data: snapshotData, variables: snapshotVariables, referencedVariables, state };
            }
            reportPhase('output')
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
        await this.prepareLayoutSources({ [id]: candidate }, new Set([id]))
        const { renderData } = await this.getVariablesAndData({ [id]: candidate }, id, new Set([id]))
        const error = renderData.layoutData[id]?.['!error']
        if (error) throw new Error(String(error))
    }

    private async getLayoutVariables(context: any, layout?: StreamSavedLayout, maxSteps?: number, index = 0, signal = this.signal): Promise<StreamStateVariable[]> {
        const jsCode = layout?.formulaJavaScript;
        if (!jsCode?.trim()) return [];
        try {
            this.throwIfCancelled(signal)
            if (this._inventoryOwnership && !isAuditedDirectLayout(jsCode) && this.apiStorage.cacheSafeLayoutSources?.includes(jsCode) !== true && !isInventoryPreservingCustomLayout(jsCode) &&
                (this.directEvaluation || !this.trustedPlainContext || !isPlainInterpreterContext(context))) this._inventoryOwnership.markExposed()
            context = isolateLayoutSourceContext(context, jsCode)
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
            return executeLayoutJavaScript(jsCode, context, maxSteps, this.timing ? (stage, duration) => this.timing?.(`layout.${index}.${stage}`, duration) : undefined, Date.now() < this.profileLayoutFunctionsUntil, this.trustedPlainContext)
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
        const catalogConsumers = new Set<string>()
        // Catalog consumers can project a target change from the last published
        // inputs while the authoritative calculation is being refreshed.
        for (const id of usedLayouts) {
            const source = this._builderState.layouts?.[id]?.formulaJavaScript ?? ''
            if (/\blayoutCatalog\b/.test(source)) { usedVariables.add('layoutCatalog'); catalogConsumers.add(id) }
            if (/\blayoutSnapshots\b/.test(source)) usedVariables.add('layoutSnapshots')
        }
        // The local pending hide projection needs the inputs behind the calculated
        // view, even though its template only references ownedView.
        if (usedLayouts.some(id => {
            const template = data.layouts[id]?.htmlTemplate ?? ''
            return template.includes('data-stream-action="trader-hide-name"') && template.includes('{{#ownedView.rows}}') && template.includes('{{#ownedView.groups}}')
        })) {
            for (const key of ['traderSource', 'traderInventory', 'traderItemMetadata']) usedVariables.add(key)
        }
        const keyTree = buildKeyTree(usedVariables);
        const commonData = filterObject(data.commonData, keyTree);
        commonData.__sharedModuleIds = data.commonData.__sharedModuleIds;
        let sharedDefinitionCatalog: unknown;
        let sharedDefinitionSnapshots: unknown;
        const compactedDefinitionSnapshots = new WeakMap<object, Promise<Record<string, unknown>>>();

        const renderData: StreamRenderData = {
            layouts: Object.fromEntries(Object.entries(data.layouts).map(([id, layout]) => [id, this._layoutStyles[id] ? { ...layout, cssTemplate: `${this._layoutStyles[id]}\n${layout.cssTemplate ?? ''}` } : layout])),
            layoutData: Object.fromEntries(await Promise.all(Object.entries(data.layoutData)
                .filter(([id]) => usedLayouts.includes(id) || (id.startsWith('overlay:') && usedLayouts.includes(this._overlayInstances[id.slice(8)]?.definitionId)))
                .map(async ([id, data]) => {
                    const sourceId = id.startsWith('overlay:') ? this._overlayInstances[id.slice(8)]?.definitionId : id;
                    const usedLayoutVariables = computed[sourceId]?.usedVariables
                    if (!usedLayoutVariables?.length && !(sourceId && catalogConsumers.has(sourceId))) return [id, { __excludedModuleIds: data.__excludedModuleIds, ...(typeof data.__layoutError === 'string' ? { __layoutError: data.__layoutError } : {}), ...(id.startsWith('overlay:') ? { __backgroundType: data.__backgroundType, __definitionId: data.__definitionId } : {}) }]
                    const filtered = filterObject(data, keyTree);
                    filtered.__excludedModuleIds = data.__excludedModuleIds;
                    const state = id.startsWith('overlay:') ? this._overlayInstances[id.slice(8)]?.state : this._builderState.layouts?.[sourceId]?.state
                    const sourceLayout = this._builderState.layouts?.[sourceId];
                    for (const key of ['layoutCatalog', 'layoutSnapshots']) {
                        const referenced = (usedLayoutVariables ?? []).some((value: string) => value === key || value.startsWith(`${key}.`))
                            || new RegExp(`\\b${key}\\b`).test(sourceLayout?.formulaJavaScript ?? '')
                            || Object.prototype.hasOwnProperty.call(state ?? {}, key);
                        if (!referenced) delete filtered[key];
                    }
                    if (sourceId && catalogConsumers.has(sourceId)) {
                        for (const key of Object.keys(state ?? {})) if (Object.prototype.hasOwnProperty.call(data, key)) Object.defineProperty(filtered, key, { value: data[key], enumerable: true, configurable: true, writable: true })
                        if (sourceId && isDefinitionFamily(this._builderState.layouts ?? {}, sourceId) && typeof sourceLayout?.formulaJavaScript === 'string'
                            && isBundledDefinitionFormula(sourceLayout.formulaJavaScript)
                            && sourceLayout.htmlTemplate?.includes('data-action-unit="{{#copyCompressed}}gzip{{/copyCompressed}}"')
                            && !/\blayoutSnapshots\b/.test(`${sourceLayout.htmlTemplate ?? ''} ${sourceLayout.cssTemplate ?? ''}`)
                            && !Object.prototype.hasOwnProperty.call(state ?? {}, 'layoutSnapshots')
                            && filtered.layoutSnapshots && typeof filtered.layoutSnapshots === 'object') {
                            const compactRows = (rows: any[]) => Promise.all(rows.map(async row => {
                                if (typeof row?.copyValue !== 'string') return row;
                                const compact = await compactCopy(row.copyValue);
                                return compact.compressed ? { ...row, copyValue: compact.value, copyCompressed: true } : row;
                            }));
                            const sourceSnapshots = filtered.layoutSnapshots as object;
                            let compacted = compactedDefinitionSnapshots.get(sourceSnapshots);
                            if (!compacted) {
                                compacted = Promise.all(Object.entries(sourceSnapshots).map(async ([key, snapshot]: [string, any]) => [key,
                                    Array.isArray(snapshot?.referencedVariables) ? { definitionId: snapshot.definitionId, referencedVariables: await compactRows(snapshot.referencedVariables) } : snapshot] as const)).then(entries => Object.fromEntries(entries));
                                compactedDefinitionSnapshots.set(sourceSnapshots, compacted);
                            }
                            filtered.layoutSnapshots = await compacted;
                            const omitHidden = typeof sourceLayout.htmlTemplate === 'string' && isBundledDefinitionTemplate(sourceLayout.htmlTemplate) && !Object.prototype.hasOwnProperty.call(state ?? {}, 'sections');
                            if (Array.isArray(filtered.sections)) filtered.sections = await Promise.all(filtered.sections.map(async (section: any) => {
                                if (omitHidden && section?.expanded === false) {
                                    if (section.key === 'variables' && Array.isArray(section.variables?.rows)) return { ...section, variables: { ...section.variables, rows: [] } };
                                    if (['javascript', 'css', 'html'].includes(section.key) && section.source && typeof section.source.highlighted === 'string') return { ...section, source: { ...section.source, highlighted: '' } };
                                }
                                return Array.isArray(section?.variables?.rows) ? { ...section, variables: { ...section.variables, rows: await compactRows(section.variables.rows) } } : section;
                            }));
                            if (!Object.prototype.hasOwnProperty.call(commonData, '__definitionPreviewSnapshots')
                                && ![...usedVariables].some(key => key === '__definitionPreviewSnapshots' || key.startsWith('__definitionPreviewSnapshots.'))
                                && !(usedLayoutVariables ?? []).some((key: string) => key === 'layoutSnapshots' || key.startsWith('layoutSnapshots.'))
                                && (sharedDefinitionSnapshots === undefined || sharedDefinitionSnapshots === filtered.layoutSnapshots)) {
                                sharedDefinitionSnapshots = filtered.layoutSnapshots;
                                delete filtered.layoutSnapshots;
                            }
                        }
                        if (sourceId && isDefinitionFamily(this._builderState.layouts ?? {}, sourceId) && typeof sourceLayout?.formulaJavaScript === 'string' && isBundledDefinitionFormula(sourceLayout.formulaJavaScript) && Array.isArray(filtered.layoutCatalog)
                            && !Object.prototype.hasOwnProperty.call(state ?? {}, 'layoutCatalog')
                            && !Object.prototype.hasOwnProperty.call(commonData, '__definitionPreviewCatalog')
                            && !(usedLayoutVariables ?? []).some((key: string) => key === 'layoutCatalog' || key.startsWith('layoutCatalog.'))
                            && (sharedDefinitionCatalog === undefined || sharedDefinitionCatalog === filtered.layoutCatalog)) {
                            sharedDefinitionCatalog = filtered.layoutCatalog;
                            delete filtered.layoutCatalog;
                        }
                    }
                    if (typeof data.__layoutError === 'string') filtered.__layoutError = data.__layoutError;
                    if (id.startsWith('overlay:')) { filtered.__backgroundType = data.__backgroundType; filtered.__definitionId = data.__definitionId; }
                    return [id, filtered]
                }))),
            commonData,
            roles: this._roles,
            favorites: this._favorites,
        }
        if (sharedDefinitionCatalog !== undefined) (renderData.commonData as any).__definitionPreviewCatalog = sharedDefinitionCatalog
        if (sharedDefinitionSnapshots !== undefined) {
            const canShareCopies = !Object.prototype.hasOwnProperty.call(commonData, '__definitionPreviewCopies')
                && ![...usedVariables].some(key => key === '__definitionPreviewCopies' || key.startsWith('__definitionPreviewCopies.'));
            const shared = canShareCopies ? shareDefinitionCopies(sharedDefinitionSnapshots) : undefined;
            (renderData.commonData as any).__definitionPreviewSnapshots = shared?.snapshots ?? sharedDefinitionSnapshots;
            if (shared) (renderData.commonData as any).__definitionPreviewCopies = shared.copies;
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
    public onDataPublished?: (renderData: StreamRenderData) => void

    public async loop() {
        while (true)
        {
            await this.tick();
            // Yield to browser events even when a calculation takes longer than
            // the temporal refresh interval; otherwise the loop never rests.
            await new Promise(resolve => setTimeout(resolve, 200));
        }
    }

    /** Record how much data a calculation handles, without any of its values. */
    private reportDataSizes(common: any, outputs: any): void {
        if (!this.timing) return
        try {
            const statistics = outputs.gameLogStats?.statistics ?? {}
            this.timing('data.history-snapshots', common.inventoryHistory?.length ?? 0)
            this.timing('data.game-log-events', (common.gameLogSource?.events ?? common.raw)?.length ?? 0)
            this.timing('data.game-log-entries', Object.values(statistics).reduce((total: number, stat: any) => total + (stat?.history?.length ?? 0), 0) as number)
        } catch { /* Diagnostics are optional. */ }
    }

    public async tick(now = Date.now(), actionTiming?: import('../../stream/itemActionTiming').ItemActionTiming): Promise<boolean> {
        if (this._activeRefresh) return false;
        const hasTemporalBuilders = this._temporalVariablesBuilders.length > 0;
        const activeLayouts = this.requestedSourceLayouts();
        for (const id of this._activeOverlays) {
            const overlay = this._overlayInstances[id];
            if (overlay) activeLayouts.add(overlay.definitionId);
        }
        const usesClock = [...activeLayouts].some(id => /\bDate\b/.test(this._builderState.layouts?.[id]?.formulaJavaScript ?? ''));
        const refreshInterval = usesClock ? 200 : 1000;
        // Clock-only refreshes rest as long as the last calculation took, up to the
        // host's limit, so slow calculations never run back to back.
        const rest = Math.min(this._lastCalculation.duration, this.clockRestLimitMs);
        const calculationRested = !rest || now - this._lastCalculation.end >= rest;
        const shouldRefreshTemporal = hasTemporalBuilders && (this._lastTemporalRefresh === -1 || (calculationRested && now - this._lastTemporalRefresh >= refreshInterval));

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
        const started = performance.now();
        try {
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
            if (!refresh.signal.aborted) { this.onDataPublished?.(renderData); this._publishedRevision = Math.max(this._publishedRevision, revision) }
            return true;
        } catch (error) {
            if (error?.name === 'AbortError' && refresh.signal.aborted && !this.signal?.aborted) return false
            throw error
        } finally {
            const duration = performance.now() - started
            this._lastCalculation = { end: now + duration, duration }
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
