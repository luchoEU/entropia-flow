import { recordConversationDelivery } from './conversationDeliveryTiming';
import { markItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';
import type { OverviewVariable } from '../../chrome-extension/src/stream/overviewVariables';
import { readClientSettings } from './clientSettings';
import { updateRequestDebug, clearConversationDebug } from './layoutDebug';
import type { StreamSavedLayout } from '../../chrome-extension/src/stream/data';
import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { StandaloneDesignAgent, type GenerateDesign } from './standaloneDesignAgent';
import type { OverlayDesignSystems } from './overlayDesignSystems';
import { StandaloneLayoutAgent, type GenerateLayout } from './standaloneLayoutAgent';
import { decodeHTML } from '../../chrome-extension/src/common/html';
import { recordLayoutTiming, LogEventTiming, type LogTimingEvent } from './layoutTiming';
import type { CountdownState } from './accountRefreshCountdown';
type StandaloneAccountStatus = CountdownState & { message?: string };

/** Classify failures without persisting arbitrary error messages or user data. */
function streamFailureDiagnostic(error: unknown): string {
    const name = error instanceof Error && ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError'].includes(error.name) ? error.name : 'Error';
    const message = error instanceof Error ? error.message : '';
    const cause = /circular|cyclic/i.test(message) ? 'circular data'
        : /maximum call stack|recursion|stack overflow/i.test(message) ? 'stack overflow'
        : /quota|storage full/i.test(message) ? 'storage limit'
        : /out of memory|allocation failed/i.test(message) ? 'memory limit'
        : /clone|serializ/i.test(message) ? 'data serialization'
        : 'unclassified';
    return `${name}: ${cause}`;
}

interface StreamPublisher {
    initialize(): Promise<void>;
    setAccountState?(state: StandaloneAccountStatus): void;
    tick(now?: number, timing?: import('../../chrome-extension/src/stream/itemActionTiming').ItemActionTiming): Promise<boolean>;
    refreshLayouts(): Promise<void>;
    refreshItems(): Promise<void>;
    refreshLast(): Promise<void>;
    refreshTrader?(): Promise<void>;
    refreshCrafter?(): Promise<void>;
    setLayoutStyles(styles: Record<string, string>): void;
    setDesignSystemData?(data: Record<string, unknown>): void;
    invalidateConversationData?(target?: string): Promise<void> | void;
    describeVariables(layoutId: string): Promise<string>;
    overviewData(layoutId: string, overlayId?: string): Record<string, any> | undefined;
    overviewVariables?(layoutId: string, overlayId?: string): OverviewVariable[] | undefined;
    definitionPreview?(definitionId: string, targetId: string, originId: string | undefined, initialState: Record<string, string>): Record<string, unknown> | undefined;
    overviewState?(layoutId: string, overlayId?: string): Record<string, unknown> | undefined;
    validateLayout(id: string, layout: StreamSavedLayout): Promise<void>;
    setUsedLayouts(ids: string[]): void;
    setOverviewLayouts?(ids: string[]): void;
    toggleFavorite(role: string, layoutId: string): Promise<void>;
    setBackground(layoutId: string, backgroundType: number): Promise<void>;
    changeState(layoutId: string, key: string, value: unknown): Promise<void>;
    registerOverlay?(id: string, definitionId: string, initialState?: Record<string, string>): Promise<void>;
    prepareOverlay?(id: string, definitionId: string): Promise<void>;
    setOverlayActionBusy?(id: string, busy: boolean): void;
    initializeOverlay?(id: string, definitionId: string, sourceId?: string, snapshotId?: string): Promise<void>;
    rememberOverlay?(id: string, definitionId: string, snapshotId: string): Promise<void>;
    unregisterOverlay?(id: string): void;
    confirmOverlayState?(id: string, definitionId: string, key: string, value: unknown): Promise<void>;
    changeOverlayState?(id: string, key: string, value: unknown, timing?: import('../../chrome-extension/src/stream/itemActionTiming').ItemActionTiming, localOnly?: boolean): Promise<void>;
    setOverlaySaveFailure?(handler: (error: unknown) => void): void;
    flushOverlayWrites?(): Promise<void>;
    setOverlayBackground?(id: string, background: number): Promise<void>;
    resetSession(): Promise<void>;
    recordMiningAttempt?(attempt: import('../../chrome-extension/src/stream/miningSession').MiningAttempt): Promise<void>;
    resetHunterSession?(owner: string): Promise<void>;
    selectInventorySessionStart?(value: unknown): Promise<void>;
    flushCraftingGroups?(): Promise<void>;
    undoHunterSession?(owner: string): Promise<void>;
    onGameLog(message: string, receivedAt?: number): Promise<boolean | void>;
}

interface StreamLibrary {
    createStandaloneStream(api: StandaloneStreamStorage, inventory: StandaloneStorage, send: (delta: any, timing?: import('../../chrome-extension/src/stream/itemActionTiming').ItemActionTiming) => Promise<void>, manager?: unknown, viewSettings?: unknown, timing?: (stage: string, duration: number) => void, operation?: (stage: string, event: string, index: number) => void, signal?: AbortSignal, directEvaluation?: boolean): StreamPublisher;
}

function loadStreamLibrary(): Promise<StreamLibrary> {
    const existing = (window as any).StandaloneStream as StreamLibrary | undefined;
    if (existing?.createStandaloneStream) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/stream/standaloneStream.js';
        script.onload = () => {
            const library = (window as any).StandaloneStream as StreamLibrary | undefined;
            if (library?.createStandaloneStream) resolve(library);
            else reject(new Error('Standalone stream library is unavailable'));
        };
        script.onerror = () => reject(new Error('Could not load standalone stream library'));
        document.head.appendChild(script);
    });
}

/** Hold restored commands even before the first runtime has been constructed. */
class StandaloneRuntimeGate<T> {
    private pending = false;
    private promise!: Promise<T | undefined>;
    private resolve!: (value: T | undefined) => void;
    constructor() { this.begin(); }
    begin(): void {
        if (this.pending) return;
        this.pending = true;
        this.promise = new Promise(resolve => { this.resolve = resolve; });
    }
    wait(): Promise<T | undefined> { return this.promise; }
    available(value: T): void { if (this.pending) { this.pending = false; this.resolve(value); } }
    fail(): void { if (this.pending) { this.pending = false; this.resolve(undefined); } }
}

class StandaloneStreamRuntime {
    private publisher?: StreamPublisher;
    private timer?: ReturnType<typeof setInterval>;
    private tickPending?: Promise<void>;
    private calculationDeferrals = 0;
    private calculationGate?: Promise<void>;
    private releaseCalculationGate?: () => void;
    private refreshPending?: Promise<void>;
    private refreshRequested = false;
    private refreshTiming?: import('../../chrome-extension/src/stream/itemActionTiming').ItemActionTiming;
    private logCalculation?: Promise<void>;
    private logRevision = 0;
    private readonly logTiming = new LogEventTiming();
    private calculationEvents: LogTimingEvent[] = [];
    private resettingSession = false;
    private active = false;
    private generation = 0;
    private abort?: AbortController;
    private firstPublished = false;
    private accountState: StandaloneAccountStatus = { status: 'signed-out', monitoring: true };
    private statusReady = false;
    private initialization?: Promise<void>;
    private releaseInitialization?: () => void;
    private initialized = false;
    private readonly layoutAgents = new Map<string, StandaloneLayoutAgent>();
    private readonly conversationTiming = new Map<string, any>();
    private readonly conversationEpoch = new Map<string, number>();
    private readonly voiceEdits = new Map<string, { sessionId: string }>();
    private readonly designAgents = new Map<string, StandaloneDesignAgent>();
    private readonly voiceQuestions = new Map<string, AbortController>();
    private readonly overviewConsumers = new Map<number, string>();

    constructor(
        private readonly load: () => Promise<StreamLibrary>,
        private readonly api: StandaloneStreamStorage,
        private readonly inventory: StandaloneStorage,
        private readonly publish: (delta: any, events?: LogTimingEvent[], timing?: import('../../chrome-extension/src/stream/itemActionTiming').ItemActionTiming) => Promise<void>,
        private readonly inventoryManager?: unknown,
        private readonly generateLayout?: GenerateLayout,
        private readonly designSystems?: OverlayDesignSystems,
        private readonly generateDesign?: GenerateDesign,
        private readonly viewSettings?: unknown,
        private readonly onStage?: (stage: string) => void,
        private readonly onFailure?: (stage: string, diagnostic?: string) => void,
        private readonly onOperation?: (stage: string, event: string, index: number) => void,
        private readonly answerLayoutQuestion?: (id: string, layout: StreamSavedLayout, question: string, signal: AbortSignal) => Promise<string>,
        private readonly onOverlaySaveFailure?: (diagnostic: string) => void,
        private readonly onTick?: (event: 'started' | 'finished', calculated?: boolean) => void,
    ) {}

    async start(): Promise<void> {
        let release!: () => void;
        this.initialized = false;
        this.initialization = new Promise<void>(resolve => { release = resolve; });
        this.releaseInitialization = release;
        try { await this.startStream(release); } finally { release(); }
    }

    private async startStream(release: () => void): Promise<void> {
        const generation = ++this.generation;
        this.active = true;
        this.statusReady = false;
        this.firstPublished = false;
        this.abort = new AbortController();
        this.onStage?.('Loading stream library');
        const library = await this.load();
        if (!this.active || generation !== this.generation) return;
        this.publisher = library.createStandaloneStream(this.api, this.inventory, async (delta, timing) => {
            if (!this.active || generation !== this.generation) return;
            const events = this.calculationEvents;
            await this.publish(delta, events, timing);
            this.logTiming.published(events);
            this.calculationEvents = [];
            if (this.active && generation === this.generation) this.firstPublished = true;
        }, this.inventoryManager, this.viewSettings, (stage, duration) => {
            if (this.active && generation === this.generation) recordLayoutTiming(stage, duration);
        }, this.onOperation, this.abort.signal, true);
        let crafterRefreshPending = false, crafterRefreshDirty = false;
        const refreshCrafterQueue = () => {
            crafterRefreshDirty = true;
            if (crafterRefreshPending) return;
            crafterRefreshPending = true;
            void Promise.resolve().then(async () => {
                while (crafterRefreshDirty && this.active && generation === this.generation) {
                    crafterRefreshDirty = false;
                    await this.publisher?.refreshCrafter?.();
                    await this.tick(true);
                }
            }).catch(error => { crafterRefreshDirty = false; console.error('Could not refresh recipe queue', error); }).finally(() => {
                crafterRefreshPending = false;
                if (crafterRefreshDirty && this.active && generation === this.generation) refreshCrafterQueue();
            });
        };
        this.api.setCrafterQueueChanged?.(refreshCrafterQueue);
        this.publisher.setOverlaySaveFailure?.(error => this.onOverlaySaveFailure?.(streamFailureDiagnostic(error)));
        this.publisher.setAccountState?.(this.accountState);
        this.onStage?.('Loading saved layouts, favorites, and game log');
        await this.publisher.initialize();
        if (!this.active || generation !== this.generation) return;
        this.initialized = true;
        release();
        this.statusReady = true;
        for (const id of Object.keys((await this.api.loadStream()).layouts)) {
            if (!this.active || generation !== this.generation) return;
            if ((await this.api.loadLayoutAgentStatus(id)).state === 'updating') await this.api.setLayoutAgentStatus(id, { state: 'ready' });
        }
        if (!this.active || generation !== this.generation) return;
        if (this.designSystems && await this.designSystems.notice() === 'Updating…') await this.designSystems.setNotice('');
        if (!this.active || generation !== this.generation) return;
        this.onStage?.('Preparing layout styles');
        await this.refreshDesignStyles();
        if (!this.active || generation !== this.generation) return;
        this.onStage?.('Calculating and publishing stream data');
        await this.tick(true, true, true);
        if (!this.active || generation !== this.generation) return;
        this.timer = setInterval(() => { if (!this.calculationDeferrals) void this.tick(); }, 200);
    }

    /** Defer new calculations until all transition holders release the gate. */
    deferCalculations(): () => void {
        if (!this.calculationDeferrals++) this.calculationGate = new Promise<void>(resolve => { this.releaseCalculationGate = resolve; });
        let released = false;
        return () => {
            if (released) return;
            released = true;
            if (--this.calculationDeferrals === 0) {
                const release = this.releaseCalculationGate;
                this.calculationGate = undefined; this.releaseCalculationGate = undefined;
                release?.();
            }
        };
    }

    setAccountState(state: StandaloneAccountStatus): void {
        this.accountState = { ...state };
        this.publisher?.setAccountState?.(this.accountState);
        if (this.active && this.statusReady) void this.tick();
    }

    /** Share refresh work while allowing mutation acknowledgements to complete. */
    private requestRefresh(timing?: import('../../chrome-extension/src/stream/itemActionTiming').ItemActionTiming): void {
        this.refreshRequested = true;
        if (timing) this.refreshTiming = timing;
        if (this.refreshPending) return;
        const pending = Promise.resolve().then(async () => {
            while (this.active && this.refreshRequested) {
                this.refreshRequested = false;
                const nextTiming = this.refreshTiming; this.refreshTiming = undefined;
                await this.tick(true, false, false, nextTiming);
            }
        });
        this.refreshPending = pending;
        void pending.catch(error => console.error('Standalone refresh scheduling failed', error)).finally(() => {
            if (this.refreshPending === pending) this.refreshPending = undefined;
            if (this.active && this.refreshRequested) this.requestRefresh();
        });
    }

    async command(type: string, payload: any, receivedAt = Date.now()): Promise<boolean> {
        if (['change-state', 'register-overlay', 'initialize-overlay', 'remember-overlay', 'set-background', 'used-layouts'].includes(type) && this.initialization) {
            const initialization = this.initialization;
            await initialization;
            if (!this.initialized || this.initialization !== initialization) return false;
        }
        if (!this.active || !this.publisher) return false;
        const commandStarted = performance.now();
        let refreshScheduled = false;
        if (type === 'change-state') markItemActionTiming(payload?.timing, 'delivery');
        switch (type) {
            case 'layout-agent-message':
            case 'voice-layout-edit':
            case 'voice-layout-record': {
                if (!this.generateLayout || typeof payload?.id !== 'string' || typeof payload?.input !== 'string') throw new Error('Layout agent is unavailable');
                if (type === 'layout-agent-message') { this.conversationTiming.set(payload.id, payload); recordConversationDelivery(payload, 'agent-entry', { at: receivedAt }); }
                else this.conversationTiming.delete(payload.id);
                let agent = this.layoutAgents.get(payload.id);
                if (!agent) {
                    const id = payload.id;
                    let statusWrites = Promise.resolve();
                    let startedAt = 0;
                    agent = new StandaloneLayoutAgent(id, this.api, this.generateLayout,
                        (state, detail, failure) => {
                            if (state === 'updating' && (detail === 'loading' || !startedAt)) startedAt = Date.now();
                            const requestStartedAt = state === 'updating' ? startedAt : undefined;
                            if (state !== 'updating') startedAt = 0;
                            const correlation = this.conversationTiming.get(id);
                            const statusStage = state === 'updating' && ['loading', 'request', 'validation', 'saving'].includes(detail ?? '') ? detail! : state;
                            if (correlation) recordConversationDelivery(correlation, `status-${statusStage}-queued`);
                            statusWrites = statusWrites.then(async () => { await this.api.setLayoutAgentStatus(id, { state, detail, failure, startedAt: requestStartedAt, requestId: correlation?.timing?.requestId }); if (correlation) recordConversationDelivery(correlation, `status-${statusStage}-persisted`); await this.publisher?.invalidateConversationData?.(id); if (correlation && this.publisher?.invalidateConversationData) recordConversationDelivery(correlation, `status-${statusStage}-invalidated`); }).catch(error => { if (correlation) recordConversationDelivery(correlation, `status-${statusStage}-failed`, { outcome: 'failed' }); console.error('Layout agent status could not be saved', error); });
                        },
                        async () => { await this.publisher?.refreshLayouts(); await this.tick(); },
                        async (layoutId, layout) => { if (!this.publisher) throw new Error('Standalone stream is unavailable'); await this.publisher.validateLayout(layoutId, layout); });
                    this.layoutAgents.set(id, agent);
                }
                if (type === 'voice-layout-record') {
                    if (payload.role !== 'user' && payload.role !== 'assistant') throw new Error('Invalid voice message');
                    await agent.record({ role: payload.role, text: payload.input });
                } else if (type === 'voice-layout-edit') {
                    const key = `layout:${payload.id}`; const token = { sessionId: payload.sessionId }; this.voiceEdits.set(key, token);
                    try {
                        const result = await agent.send(payload.input);
                        if (!result) throw new Error('The editing agent did not complete the request.');
                        payload.respond(result.explanation);
                    } finally { if (this.voiceEdits.get(key) === token) this.voiceEdits.delete(key); }
                } else {
                    this.voiceEdits.delete(`layout:${payload.id}`);
                    const epoch = this.conversationEpoch.get(payload.id) ?? 0;
                    const timing = { requestId: typeof payload.timing?.requestId === 'string' ? payload.timing.requestId : crypto.randomUUID(), submittedAt: typeof payload.timing?.submittedAt === 'number' ? payload.timing.submittedAt : receivedAt, receivedAt, retry: payload.retry === true, stages: {} as Record<string, number>, outcome: undefined as string | undefined, action: undefined as string | undefined };
                    void (async () => {
                        const request = agent!.send(payload.input, payload.retry === true, timing).then(result => ({ result, finishedAt: Date.now() }));
                        void request.then(({ finishedAt }) => {
                            if ((this.conversationEpoch.get(payload.id) ?? 0) !== epoch) return;
                            return updateRequestDebug(payload.id, timing.requestId, 'main', 'timing', { ...timing, finishedAt, deliveryMs: Math.max(0, timing.receivedAt - timing.submittedAt), processingTotalMs: finishedAt - timing.receivedAt }, timing.submittedAt).catch(() => {});
                        });
                        const settings = await readClientSettings();
                        const secret = (settings.chatProvider === 'openai' ? settings.openaiApiKey : settings.geminiApiKey) ?? '';
                        await updateRequestDebug(payload.id, timing.requestId, 'main', 'request', { input: payload.input, time: receivedAt }, timing.submittedAt, secret).catch(() => {});
                        const { result } = await request;
                        if ((this.conversationEpoch.get(payload.id) ?? 0) !== epoch) return;
                        await updateRequestDebug(payload.id, timing.requestId, 'main', 'outcome', { status: result ? 'completed' : 'failed or interrupted', result: result?.explanation }, timing.submittedAt, secret).catch(() => {});
                    })();
                }
                return true;
            }
            case 'voice-layout-question': {
                if (!this.answerLayoutQuestion || typeof payload?.id !== 'string' || typeof payload?.input !== 'string' || !payload.input.trim() || typeof payload.sessionId !== 'string') throw new Error('Layout questions are unavailable.');
                const controller = new AbortController();
                const key = `${payload.sessionId}:${crypto.randomUUID()}`; this.voiceQuestions.set(key, controller);
                try {
                    const layout = (await this.api.loadStream()).layouts[payload.id];
                    if (!layout) throw new Error('This layout is no longer available.');
                    if (controller.signal.aborted || !this.active) throw new Error('The question was interrupted.');
                    const snapshot = JSON.stringify(layout);
                    const answer = await this.answerLayoutQuestion(payload.id, structuredClone(layout), payload.input, controller.signal);
                    if (controller.signal.aborted || !this.active) throw new Error('The question was interrupted.');
                    const current = (await this.api.loadStream()).layouts[payload.id];
                    if (!current || JSON.stringify(current) !== snapshot) throw new Error('The layout changed while answering. Please retry.');
                    payload.respond(answer);
                } finally { this.voiceQuestions.delete(key); }
                return true;
            }
            case 'voice-layout-cancel': { for (const [request, controller] of this.voiceQuestions) if (request.startsWith(`${payload.sessionId}:`)) { controller.abort(); this.voiceQuestions.delete(request); } const key = `layout:${payload.id}`; if (this.voiceEdits.get(key)?.sessionId === payload.sessionId) { this.voiceEdits.delete(key); this.layoutAgents.get(payload.id)?.cancel(); } return true; }
            case 'voice-design-cancel': { const key = `design:${payload.id}`; if (this.voiceEdits.get(key)?.sessionId === payload.sessionId) { this.voiceEdits.delete(key); this.designAgents.get(payload.id)?.cancel(); } return true; }
            case 'clear-layout-conversation':
                this.conversationEpoch.set(payload.id, (this.conversationEpoch.get(payload.id) ?? 0) + 1);
                this.layoutAgents.get(payload.id)?.cancel();
                await this.api.saveLayoutConversation(payload.id, []);
                if ((await this.api.loadLayoutAgentStatus(payload.id)).state === 'error') await this.api.setLayoutAgentStatus(payload.id, { state: 'ready' });
                await clearConversationDebug(payload.id);
                await this.publisher.invalidateConversationData?.(payload.id);
                break;
            case 'used-layouts': this.publisher.setUsedLayouts(payload); break;
            case 'mining-attempt':
                if (!this.publisher.recordMiningAttempt) throw new Error('Mining tracking is unavailable');
                await this.publisher.recordMiningAttempt(payload);
                this.requestRefresh(); refreshScheduled = true; break;
            case 'unregister-overlay': this.publisher.unregisterOverlay?.(payload.overlayId); break;
            case 'register-overlay':
                if (payload.prepared) {
                    if (!this.publisher.prepareOverlay) throw new Error('Overlay preparation is unavailable');
                    await this.publisher.prepareOverlay(payload.overlayId, payload.layoutId); break;
                }
                if (!this.publisher.registerOverlay) throw new Error('Overlay registration is unavailable');
                await this.publisher.registerOverlay(payload.overlayId, payload.layoutId, payload.initialState); break;
            case 'initialize-overlay':
                if (!this.publisher.initializeOverlay) throw new Error('Overlay initialization is unavailable');
                await this.publisher.initializeOverlay(payload.overlayId, payload.layoutId, payload.sourceOverlayId, payload.snapshotId); break;
            case 'remember-overlay':
                if (!this.publisher.rememberOverlay) throw new Error('Overlay persistence is unavailable');
                await this.publisher.rememberOverlay(payload.overlayId, payload.layoutId, payload.snapshotId); break;
            case 'toggle-favorite': await this.publisher.toggleFavorite(payload.role, payload.layoutId); break;
            case 'set-background':
                if (typeof payload.overlayId === 'string') {
                    if (!this.publisher.registerOverlay || !this.publisher.setOverlayBackground) throw new Error('Overlay background is unavailable');
                    await this.publisher.registerOverlay(payload.overlayId, payload.layoutId);
                    await this.publisher.setOverlayBackground(payload.overlayId, payload.backgroundType);
                } else await this.publisher.setBackground(payload.layoutId, payload.backgroundType);
                await this.refreshDesignStyles(); break;
            case 'hunter-item-action':
                if (payload.type === 'inventory-session-start') {
                    if (!this.publisher.selectInventorySessionStart) throw new Error('Session start selection is unavailable');
                    await this.publisher.selectInventorySessionStart(payload.value); break;
                }
                if (typeof payload.type === 'string' && (payload.type === 'markup' || payload.type.startsWith('crafter-'))) await this.publisher.flushCraftingGroups?.();
                if (payload.type === 'session-reset' || payload.type === 'session-undo') {
                    const action = payload.type === 'session-reset' ? this.publisher.resetHunterSession : this.publisher.undoHunterSession;
                    if (!action) throw new Error('Session reset is unavailable');
                    await action.call(this.publisher, String(payload.name ?? '')); break;
                }
                if (payload.type === 'markup') { await this.api.saveHunterMarkup(payload.name, payload.value, payload.unit); await this.publisher.refreshItems(); }
                else if (payload.type === 'include' || payload.type === 'exclude') { await this.api.saveHunterInclusion(payload.name, payload.type === 'include'); await this.publisher.refreshLast(); }
                else if (payload.type === 'favorite' || payload.type === 'unfavorite') { await this.api.saveTraderFavorite(payload.name, payload.type === 'favorite'); if (!this.publisher.refreshTrader) throw new Error('Item favorites are unavailable'); await this.publisher.refreshTrader(); }
                else if (payload.type === 'crafter-markup') { if (typeof payload.value !== 'string' || (payload.value.trim() && (!Number.isFinite(Number(payload.value)) || Number(payload.value) < 0))) throw new Error('Enter a non-negative markup.'); await this.api.saveHunterMarkup(payload.name, payload.value.trim(), payload.unit); await this.publisher.refreshItems(); }
                else if (payload.type === 'crafter-material-load') { if (payload.unit !== 'item' && payload.unit !== 'rawMaterials' && payload.unit !== 'usage') throw new Error('Invalid material request'); try { await this.api.loadCrafterMaterial(payload.name, payload.unit); } finally { await this.publisher.refreshItems(); } }
                else if (payload.type === 'crafter-item-override' || payload.type === 'crafter-item-reset') { await this.api.saveCrafterItemAction(payload); await this.publisher.refreshItems(); }
                else if (typeof payload.type === 'string' && payload.type.startsWith('crafter-')) { if (!this.publisher.refreshCrafter) throw new Error('Crafter actions are unavailable'); try { await this.api.saveCrafterAction(payload); } finally { await this.publisher.refreshCrafter(); if (payload.type === 'crafter-recipe-load') await this.publisher.refreshItems(); } }
                else if (typeof payload.type === 'string' && payload.type.startsWith('trader-')) { await this.api.saveTraderAction(payload); markItemActionTiming(payload.timing, 'refresh-start'); if (payload.type === 'trader-reserve' || payload.type === 'trader-notes') await this.publisher.refreshItems(); else { if (!this.publisher.refreshTrader) throw new Error('Trader settings are unavailable'); await this.publisher.refreshTrader(); } }
                else throw new Error('Invalid Hunter item action');
                break;
            case 'refined-markup': await this.api.saveRefinedMarkup(payload.name, payload.value, payload.unit); await this.publisher.refreshItems(); break;
            case 'select-conversation-target': {
                const { overlayId, layoutId, target, allowReadonly } = payload ?? {};
                if (typeof overlayId !== 'string' || !overlayId || typeof layoutId !== 'string' || !layoutId || typeof target !== 'string') throw new Error('Invalid conversation selection.');
                if (target) {
                    const layout = (await this.api.loadStream()).layouts[target];
                    if (!layout || (layout.readonly && allowReadonly !== true)) throw new Error('The selected layout is unavailable or read-only.');
                }
                if (!this.publisher.confirmOverlayState) throw new Error('Confirmed overlay state is unavailable.');
                await this.publisher.confirmOverlayState(overlayId, layoutId, 'conversationTarget', target);
                break;
            }
            case 'change-state':
                if (typeof payload?.layoutId !== 'string') throw new Error('Layout is unavailable');
                if (typeof payload.overlayId === 'string') {
                    if (!this.publisher.registerOverlay || !this.publisher.changeOverlayState) throw new Error('Overlay state is unavailable');
                    await this.publisher.registerOverlay(payload.overlayId, payload.layoutId);
                    if (payload.transient === true && payload.key === 'layoutActionBusy' && (payload.value === '1' || payload.value === '') && this.publisher.setOverlayActionBusy) {
                        this.publisher.setOverlayActionBusy(payload.overlayId, payload.value === '1');
                        this.requestRefresh(); refreshScheduled = true;
                        break;
                    }
                    const saved = this.publisher.changeOverlayState(payload.overlayId, payload.key, payload.value, payload.timing, payload.localOnly === true);
                    if (payload.localOnly !== true) {
                        const timing = payload.timing && typeof payload.key?.ownedEditField === 'string' ? { ...payload.timing, editorTarget: { overlayId: payload.overlayId, field: payload.key.ownedEditField } } : payload.timing;
                        this.requestRefresh(timing); refreshScheduled = true;
                    }
                    await saved;
                    if (payload.localOnly !== true) this.requestRefresh();
                } else {
                    markItemActionTiming(payload?.timing, 'save-start');
                    await this.publisher.changeState(payload.layoutId, payload.key, payload.value);
                    markItemActionTiming(payload?.timing, 'save-end');
                }
                break;
            case 'dispatch':
                if (payload !== 'flowSetLast') throw new Error(`Unsupported layout action: ${String(payload)}`);
                if (this.resettingSession) throw new Error('A session reset is already in progress');
                this.resettingSession = true;
                try { await this.tickPending; await this.publisher.resetSession(); }
                finally { this.resettingSession = false; }
                break;
            case 'log': {
                const id = this.logTiming.received(receivedAt);
                try {
                    if (await this.publisher.onGameLog(decodeHTML(payload), receivedAt) !== false) {
                        this.logTiming.processed(id);
                        await this.calculateLogEvents();
                    }
                    else this.logTiming.discard(id);
                } catch (error) { this.logTiming.discard(id); throw error; }
                return true;
            }
            case 'create-layout': {
                await this.api.createLayout(payload.id, { ...payload.layout, author: this.accountState.avatar?.trim() || '' });
                await this.publisher.refreshLayouts(); break;
            }
            case 'save-module': {
                const variables = this.publisher.overviewData('entropiaflow.modules')?.moduleManagerInfo?.variables;
                if (payload.module?.id !== payload.originalId && Array.isArray(variables) && variables.some((item: { name?: string }) => item.name === payload.module?.id)) throw new Error('Module ID conflicts with a source variable.');
                await this.api.saveModule(payload.originalId, payload.module); await this.publisher.refreshLayouts(); break;
            }
            case 'delete-module': await this.api.deleteModule(payload.id); await this.publisher.refreshLayouts(); break;
            case 'import-layout': await this.api.importLayout(payload.id, payload.content); await this.publisher.refreshLayouts(); break;
            case 'clone-layout': await this.api.cloneLayout(payload.sourceId, payload.id, payload.name, this.accountState.avatar?.trim() || '', payload.lastModified); await this.publisher.refreshLayouts(); break;
            case 'delete-layout': await this.api.deleteLayout(payload.id); await this.publisher.refreshLayouts(); break;
            case 'restore-layout': await this.api.restoreLayout(payload.id); await this.publisher.refreshLayouts(); break;
            case 'permanently-delete-layout': await this.api.permanentlyDeleteLayout(payload.id); await this.publisher.refreshLayouts(); break;
            case 'assign-layout-author': {
                const avatar = this.accountState.avatar?.trim();
                if (!avatar || ['signed-out', 'signing-in', 'sign-in-required'].includes(this.accountState.status)) throw new Error('Sign in to assign your avatar as author.');
                await this.api.applyLayoutResult(payload.id, { author: avatar }, undefined, 'Update author');
                await this.publisher.refreshLayouts(); break;
            }
            case 'apply-layout-result': await this.api.applyLayoutResult(payload.id, payload.changes, undefined, Object.keys(payload.changes).includes('name') ? 'Rename layout' : 'Update layout settings'); await this.publisher.refreshLayouts(); break;
            case 'apply-layout-settings': await this.api.applyLayoutSettings(payload.id, payload.changes, payload.rawValue); await this.publisher.refreshLayouts(); break;
            case 'undo-layout':
            case 'redo-layout':
                try {
                    if (type === 'undo-layout') await this.api.undoLayout(payload.id); else await this.api.redoLayout(payload.id);
                    await this.publisher.refreshLayouts();
                    await this.api.setLayoutAgentStatus(payload.id, { state: 'ready' });
                    await this.publisher.invalidateConversationData?.(payload.id);
                } catch (error) {
                    await this.api.setLayoutAgentStatus(payload.id, { state: 'error', detail: error instanceof Error ? error.message : String(error) });
                    await this.publisher.invalidateConversationData?.(payload.id);
                    throw error;
                }
                break;
            case 'design-agent-message':
            case 'voice-design-edit':
            case 'voice-design-record': {
                if (!this.designSystems || !this.generateDesign || typeof payload?.id !== 'string' || typeof payload?.input !== 'string') throw new Error('Design agent is unavailable');
                let agent = this.designAgents.get(payload.id);
                if (!agent) {
                    const id = payload.id; let statusWrites = Promise.resolve();
                    agent = new StandaloneDesignAgent(id, this.designSystems, this.generateDesign,
                        (state, detail) => { statusWrites = statusWrites.then(() => this.designSystems!.setNotice(state === 'error' ? `Error: ${detail}` : state === 'updating' ? 'Updating…' : 'Ready')).catch(error => console.error('Design status could not be saved', error)); },
                        async () => { await this.refreshDesignStyles(); await this.tick(); });
                    this.designAgents.set(id, agent);
                }
                if (type === 'voice-design-record') {
                    if (payload.role !== 'user' && payload.role !== 'assistant') throw new Error('Invalid voice message');
                    await agent.record({ role: payload.role, text: payload.input });
                } else if (type === 'voice-design-edit') {
                    const key = `design:${payload.id}`; const token = { sessionId: payload.sessionId }; this.voiceEdits.set(key, token);
                    try {
                        const result = await agent.send(payload.input);
                        if (!result) throw new Error('The editing agent did not complete the request.');
                        payload.respond(result.explanation);
                    } finally { if (this.voiceEdits.get(key) === token) this.voiceEdits.delete(key); }
                } else { this.voiceEdits.delete(`design:${payload.id}`); void agent.send(payload.input); }
                return true;
            }
            case 'clear-design-conversation':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.saveConversation(payload.id, []); break;
            case 'create-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.create(payload.id, payload.name); break;
            case 'clone-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.clone(payload.sourceId, payload.id, payload.name); break;
            case 'import-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.import(payload.id, payload.content); break;
            case 'delete-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.setNotice((await this.designSystems.remove(payload.id, (await this.api.loadStream()).layouts)).join(' '));
                await this.refreshDesignStyles(); break;
            case 'restore-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.restore(payload.id); break;
            case 'permanently-delete-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.permanentlyDelete(payload.id); break;
            case 'undo-design-system':
            case 'redo-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.moveHistory(payload.id, type === 'undo-design-system' ? 'undo' : 'redo');
                await this.refreshDesignStyles(); break;
            case 'select-design-system':
                if (!this.designSystems) throw new Error('Design systems are unavailable');
                await this.designSystems.setNotice((await this.designSystems.select(payload.id, (await this.api.loadStream()).layouts)).join(' '));
                await this.refreshDesignStyles(); break;
            case 'refresh-design-systems': await this.refreshDesignStyles(); break;
            case 'refresh-layouts': await this.publisher.refreshLayouts(); await this.refreshDesignStyles(); break;
            default: return false;
        }
        if (type === 'change-state' && payload?.localOnly === true) return true;
        if (['create-layout', 'import-layout', 'clone-layout', 'delete-layout', 'restore-layout', 'permanently-delete-layout', 'create-design-system', 'clone-design-system', 'import-design-system', 'restore-design-system', 'permanently-delete-design-system'].includes(type)) await this.refreshDesignStyles();
        const actionTiming = type === 'change-state' && payload?.timing && typeof payload.overlayId === 'string' && typeof payload.key?.ownedEditField === 'string'
            ? { ...payload.timing, editorTarget: { overlayId: payload.overlayId, field: payload.key.ownedEditField } }
            : type === 'hunter-item-action' ? payload?.timing : undefined;
        if (['initialize-overlay', 'register-overlay', 'unregister-overlay', 'used-layouts'].includes(type) || (type === 'change-state' && typeof payload?.overlayId === 'string')) {
            if (!refreshScheduled) this.requestRefresh(actionTiming);
            return true;
        }
        const refreshStarted = performance.now();
        const traceCommand = ['register-overlay', 'unregister-overlay', 'change-state'].includes(type);
        const report = (state: 'pending' | 'complete' | 'failed') => {
            if (!traceCommand) return;
            try { void Neutralino.debug?.log?.(`Backend command refresh: ${JSON.stringify({ type, state, mutationMs: Math.round(refreshStarted - commandStarted), refreshMs: Math.round(performance.now() - refreshStarted) })}`).catch(() => {}); } catch { /* Optional diagnostics. */ }
        };
        const timer = traceCommand ? setTimeout(() => report('pending'), 5000) : undefined;
        try { await this.tick(true, false, false, actionTiming); if (performance.now() - refreshStarted >= 1000) report('complete'); }
        catch (error) { report('failed'); throw error; }
        finally { if (timer) clearTimeout(timer); }
        return true;
    }

    async traderHidden(name: string): Promise<boolean> {
        if (!name || typeof name !== 'string') throw new Error('Item name is required');
        const state = await this.api.loadTraderState();
        return state.hidden.name.includes(name);
    }

    async describeVariables(layoutId: string): Promise<string> {
        if (!this.active || !this.publisher) throw new Error('Standalone stream is unavailable');
        return this.publisher.describeVariables(layoutId);
    }

    definitionPreview(definitionId: string, targetId: string, originId: string | undefined, initialState: Record<string, string>): Record<string, unknown> | undefined {
        return this.active ? this.publisher?.definitionPreview?.(definitionId, targetId, originId, initialState) : undefined;
    }

    overviewData(layoutId: string, consumerId = 0, overlayId?: string): Record<string, any> | undefined {
        if (!this.active || !this.publisher) return undefined;
        if (this.overviewConsumers.get(consumerId) !== layoutId) {
            this.overviewConsumers.set(consumerId, layoutId);
            this.publisher.setOverviewLayouts?.([...new Set(this.overviewConsumers.values())]);
        }
        return this.publisher.overviewData(layoutId, overlayId);
    }

    overviewVariables(layoutId: string, overlayId?: string): OverviewVariable[] | undefined {
        return this.active ? this.publisher?.overviewVariables?.(layoutId, overlayId) : undefined;
    }

    overviewState(layoutId: string, overlayId?: string): Record<string, unknown> | undefined {
        return this.active ? this.publisher?.overviewState?.(layoutId, overlayId) : undefined;
    }

    closeOverview(consumerId: number): void {
        if (!this.overviewConsumers.delete(consumerId)) return;
        this.publisher?.setOverviewLayouts?.([...new Set(this.overviewConsumers.values())]);
    }

    private async refreshDesignStyles(): Promise<void> {
        if (!this.designSystems || !this.publisher) return;
        const layouts = (await this.api.loadStream()).layouts;
        const { styles, notices } = await this.designSystems.styles(layouts);
        this.publisher.setLayoutStyles(styles);
        const state = await this.designSystems.load();
        this.publisher.setDesignSystemData?.({ systems: Object.entries(state.systems).map(([id, system]) => ({ id, name: system.name, readonly: !!system.readonly })), trash: Object.entries(state.trash).map(([id, system]) => ({ id, name: system.name })), selectedId: state.selectedId, notice: await this.designSystems.notice() });
        if (notices.length) await this.designSystems.setNotice(notices.join(' '));
    }

    private async calculateLogEvents(): Promise<void> {
        this.logRevision++;
        if (!this.logCalculation) {
            const run = async () => {
                let calculated = 0;
                while (this.active && calculated < this.logRevision) {
                    while (this.active && this.tickPending) {
                        try { await this.tickPending; } catch { /* The normal tick path reports calculation failures. */ }
                    }
                    if (!this.active) break;
                    const revision = this.logRevision;
                    await this.tick(true);
                    calculated = revision;
                }
            };
            const pending = run();
            this.logCalculation = pending;
            void pending.finally(() => { if (this.logCalculation === pending) this.logCalculation = undefined; }).catch(() => {});
        }
        await this.logCalculation;
    }

    private async tick(waitForPending = false, propagateFailure = false, acceptFirstPublication = false, itemTiming?: import('../../chrome-extension/src/stream/itemActionTiming').ItemActionTiming): Promise<void> {
        markItemActionTiming(itemTiming, 'refresh-start');
        while (this.calculationGate) await this.calculationGate;
        if (waitForPending) {
            while (this.tickPending) {
                try { await this.tickPending; }
                catch (error) { if (propagateFailure) throw error; }
                if (acceptFirstPublication && this.firstPublished) return;
            }
        }
        while (this.calculationGate) await this.calculationGate;
        if (acceptFirstPublication && this.firstPublished) return;
        if (!this.active || !this.publisher || this.tickPending || this.resettingSession) return;
        const publisher = this.publisher;
        this.calculationEvents = this.logTiming.beginCalculation();
        const pending = (async () => {
            this.onTick?.('started');
            let calculated: boolean;
            try { calculated = await publisher.tick(undefined, itemTiming); }
            catch (error) { this.onTick?.('finished', false); throw error; }
            this.onTick?.('finished', calculated);
            if (calculated) { markItemActionTiming(itemTiming, 'publication'); this.logTiming.published(this.calculationEvents); this.calculationEvents = []; }
        })();
        this.tickPending = pending;
        try { await pending; }
        catch (error) { if (!this.active) return; console.error('Standalone stream update failed', error); if (propagateFailure) throw error; this.onFailure?.('Stream calculation failed', streamFailureDiagnostic(error)); }
        finally { if (this.tickPending === pending) this.tickPending = undefined; }
    }

    async stop(): Promise<void> {
        const publisher = this.publisher;
        this.api.setCrafterQueueChanged?.(() => {});
        this.active = false;
        this.initialized = false;
        this.releaseInitialization?.();
        this.releaseInitialization = undefined;
        this.statusReady = false;
        this.abort?.abort();
        for (const controller of this.voiceQuestions.values()) controller.abort();
        this.voiceQuestions.clear();
        for (const agent of this.layoutAgents.values()) agent.cancel();
        for (const agent of this.designAgents.values()) agent.cancel();
        this.designAgents.clear();
        this.overviewConsumers.clear();
        this.layoutAgents.clear();
        ++this.generation;
        if (this.timer !== undefined) clearInterval(this.timer);
        this.timer = undefined;
        // A calculation may never settle. Its publication callback checks active,
        // so it cannot publish after this runtime has been stopped.
        try { await publisher?.flushOverlayWrites?.(); }
        catch (error) { this.onOverlaySaveFailure?.(streamFailureDiagnostic(error)); throw error; }
        if (this.publisher === publisher) this.publisher = undefined;
    }
}

export { StandaloneRuntimeGate, StandaloneStreamRuntime, loadStreamLibrary, streamFailureDiagnostic };
