import { ANGLER_LAYOUT_ID, AnglerHistory, AnglerTracker } from './angler';
import { layoutSettingChange } from './layoutManagementActions';
import { MINING_RESOURCES_ID, MiningLootTracker } from './miningResources';
import { MAP_LAYOUT_ID } from './miningMap';
import { MiningObservationDelivery } from './miningObservationDelivery';
import { MiningSessionObserver } from './miningSessionObserver';
import { recordConversationDelivery } from './conversationDeliveryTiming';
import { rememberCurrentOverlay, prepareAndInitializeOverlay } from './overlayLifecycle';
import { errorDescription, showPopupError } from './popupDiagnostics';
import { LAYOUT_DIFF_ID } from './layoutDiffLayout';
import { markItemActionTiming, markPublicationTiming, type ItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';
import { overlayFocusKey } from './overviewClone';
import { OverlayCommandQueue } from '../../chrome-extension/src/stream/overlayCommandQueue';
import { itemActionError, itemActionResultKey } from '../../chrome-extension/src/stream/traderFavorites';
import { RecoverySnapshotSchedule, StreamPublicationAuthority, StreamPublicationTicker, WindowDataPublisher, publishContinuousStream } from './windowDataPublisher';
import { NativeStreamRecovery } from './nativeSocketRecovery';
import { VoiceRequestOrder } from './voiceRequestOrder';
import { RelayRecovery } from './relayRecovery';
import { applyDelta } from '../../chrome-extension/src/stream/delta';
import { clientId, clientVersion, STORE_OCR, STORE_SETTINGS, STORE_STREAM, STORE_VER, STORE_WINDOW, STORE_WS_PORT } from './const';
import { Updater } from './updater';
import { ScreenData, SettingsData, StreamData } from './data';
import { switchOverlayRole, identifyWindow, isInitializedOverlayLaunch, layoutChanged, layoutClosed, overlayFocused, findOverlayForLayout, overlayForOrigin, openGameWindow, openLayoutDiffWindow, openLayoutEditorWindow, openLayoutManagerWindow, openDesignSystemsWindow, sendUsedLayouts, snapshotOverlayWindows, captureOpenOverlay, inspectOpenOverlay, inspectOpenOverlayVariables, prepareOverlayOpening, rememberOverlayGeometry } from './windows';
import { getLocalIpAddress, interpolate } from "./utils";
import { readClientSettings, type OperatingMode } from './clientSettings';
import { acceptRelayMessage, allowRelayDestination } from './modeRouting';
import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { OverlayDesignSystems } from './overlayDesignSystems';
import { createDesignGenerator } from './standaloneDesignGemini';
import { createLayoutGenerator, answerLayoutQuestion } from './standaloneLayoutGemini';
import { clientDataPaths } from './clientDataPaths';
import { StandaloneRuntimeGate, StandaloneStreamRuntime, loadStreamLibrary, streamFailureDiagnostic } from './standaloneStreamRuntime';
import { StandaloneAccountController, StandaloneAccountWorker, StandaloneBackend } from './standaloneAccountController';
import { Tray } from './tray';
import { dispatchMacMenuCommand, macSession, selectWindowMessages, validMenuSession, validOverviewRequest } from './macMenu';
import { OpeningOperationBatch, recordLayoutTiming, recordStreamOperation, flushStreamOperations, startLayoutTiming, stopLayoutTiming } from './layoutTiming';
import { platform } from './clientPlatform';
import { definitionRequestExpired, editorOpenResultKey, layoutWindowData } from './editorOpen';
import { StreamStartup } from './streamAvailability';
import { refinedMarkupResultKey } from './refinedMarkupBridge';
import { saveRefinedFailure, DirectRelayMain, DirectUnavailable, UnknownDirectOutcome } from './directRelayMain';
import { readDirectRelayCredentials } from './directOverlayChannel';
import { StatePublicationGate } from './statePublicationGate';
import { WindowStoragePoll, DuplicateStoredMessages, EventLoopDelay, RoleSwitchDispatcher, WindowDispatchQueue, WindowMessagePoll, confirmedIdentificationKey, dispatchDirectWindowCommand, drainStoredWindowMessages } from './directOverlayCommands';

const DEBUG = false;
const SCREEN_REFRESH_INTERVAL = 5000;
(globalThis as any).__flowQueueDiagnostic = (record: import('../../chrome-extension/src/stream/queueDiagnostics').QueueRecord) => {
    try { void Neutralino.debug.log(`Backend queue timing: ${JSON.stringify(record)}`).catch(() => {}); } catch { /* Diagnostics cannot interrupt the client. */ }
};

// A global variable to hold our WebSocket connection
let ws: WebSocket;
const relayRecovery = new RelayRecovery();
let relayStartFailure = false;
const RELAY_START_ERROR = 'Relay could not start. Check the installation and restart the client.';
let exiting = false;
let operatingMode: OperatingMode = 'extension';
let extensionDirectCapable = false;
let extensionNeedsReconnect = false;
let standaloneStream: StandaloneStreamRuntime | undefined;
const standaloneRuntimeGate = new StandaloneRuntimeGate<StandaloneStreamRuntime>();
const nativeStreamRecovery = new NativeStreamRecovery();
const pendingOverlayBackend = new Map<string, { resolve(): void; reject(error: Error): void }>();
const pendingDirectState = new StatePublicationGate(() => {
    // A late extension write must not be overtaken by a speculative resync.
    extensionDirectCapable = false;
    extensionNeedsReconnect = true;
    directRelay.suspend();
    return new UnknownDirectOutcome();
});
function rejectPendingDirectStates(): void {
    pendingDirectState.rejectAll();
}
const standaloneOverlayCommands = new OverlayCommandQueue();
const miningObservationDelivery = new MiningObservationDelivery((requestId, attempt) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('The extension is disconnected');
    sendMessageToRelay('mining-attempt', { requestId, attempt });
});
const anglerHistory = new AnglerHistory();
const anglerTracker = new AnglerTracker(anglerHistory);
const miningLootTracker = new MiningLootTracker((id, time) => miningSessionObserver.claim(id, time));
const miningSessionObserver = new MiningSessionObserver(async attempt => {
    if (operatingMode === 'extension') {
        await miningObservationDelivery.deliver(attempt);
        return;
    }
    const stream = await standaloneRuntimeGate.wait();
    if (!stream || !await stream.command('mining-attempt', attempt)) throw new Error('Mining session is unavailable');
}, undefined, undefined, undefined, undefined, reading => { miningLootTracker.reading(reading); anglerTracker.reading(reading); });
const openingTraces = new Map<string, { traceId: string; layoutId: string; started: number; published: boolean; tickCount: number; tickActive: boolean; operations: OpeningOperationBatch; registrationObserved: boolean }>();
function openingTraceLog(traceId: string, event: string, elapsedMs: number): void {
    void Neutralino.debug.log(`Layout opening backend: ${JSON.stringify({ traceId, event, elapsedMs: Math.round(elapsedMs) })}`).catch(() => {});
}
function targetDispatchTrace(type: unknown, payload: any, transport: 'direct' | 'storage'): () => void {
    const traceId = type === 'layout-changed' && typeof payload?.openingTraceId === 'string' && /^[0-9a-f-]{36}$/i.test(payload.openingTraceId) ? payload.openingTraceId : undefined;
    if (!traceId) return () => {};
    const started = performance.now();
    const report = (state: 'pending' | 'started') => { void Neutralino.debug.log(`Layout target dispatch: ${JSON.stringify({ traceId, transport, state, waitMs: Math.round(performance.now() - started) })}`).catch(() => {}); };
    const timer = setTimeout(() => report('pending'), 5000);
    return () => { clearTimeout(timer); report('started'); };
}

async function requestOverlayBackend(action: 'initialize-overlay' | 'remember-overlay', payload: { overlayId: string; layoutId: string; sourceOverlayId?: string; snapshotId?: string }): Promise<void> {
    if (operatingMode === 'standalone') {
        await standaloneOverlayCommands.run(action, async () => {
            const stream = await standaloneRuntimeGate.wait();
            if (!stream || !await stream.command(action, payload)) throw new Error('Overlay backend is unavailable.');
        }, payload.overlayId, payload.sourceOverlayId ? [payload.sourceOverlayId] : []);
        return;
    }
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('The extension is disconnected.');
    const requestId = crypto.randomUUID();
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { pendingOverlayBackend.delete(requestId); reject(new Error('The extension did not confirm the overlay operation.')); }, 10000);
        pendingOverlayBackend.set(requestId, {
            resolve: () => { clearTimeout(timer); resolve(); },
            reject: error => { clearTimeout(timer); reject(error); },
        });
        try { sendMessageToRelay(action, { ...payload, requestId }); }
        catch (error) { pendingOverlayBackend.delete(requestId); clearTimeout(timer); reject(error); }
    });
}
let standaloneAccount: StandaloneAccountController | undefined;
let streamGeneration = 0;

const nativeStorage = {
    getData: (key: string) => Neutralino.storage.getData(key),
    setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string),
    getKeys: () => Neutralino.storage.getKeys(),
};

const windowDataPublisher = new WindowDataPublisher((key, value) => Neutralino.storage.setData(key, value));
function sendDataToWindow(name: string, version: number, data: any, timing?: ItemActionTiming): Promise<void> {
    const published = name === 'stream' && Number.isSafeInteger(version) && directRelay ? directRelay.publish(version, data, timing) : undefined;
    return windowDataPublisher.send(name, version, published?.snapshot ?? data, timing, published?.serializedSnapshot);
}

void sendDataToWindow('screens', 0, {});

let wsData: { port: number, uri: string };
async function initializeWebSocketData() {
    let port = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? 16522 : 6522;
    try {
        port = parseInt(await Neutralino.storage.getData(STORE_WS_PORT));
    } catch { } // may not exist
    const ip = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? '127.0.0.1' : await getLocalIpAddress()
    wsData = { port, uri: `ws://${ip ?? 'localhost'}:${port}` };
}

function parseAndLogMessage(json: string, from = 'server') {
    const message = JSON.parse(json);
    if (DEBUG && message.type !== 'overview-data') {
        console.log(`Message from ${from}:`, message.type, message.data ?? message.payload);
    }
    return message;
}

let _screensVer = 0;
let _screensData: ScreenData = {};
let _ocrVer = 0;
let _settingsVer = 0;
let _accountVer = 0;
let _settingsData: SettingsData = {};
let _streamVer = 0;
let _streamData: StreamData = {};
const directRelay = new DirectRelayMain(async () => {
    if (await Neutralino.storage.getData('direct-current-epoch') !== directRelay.epochId) throw new Error('The main-client session has been superseded');
    const credentials = await readDirectRelayCredentials();
    if (await Neutralino.storage.getData('direct-current-epoch') !== directRelay.epochId) throw new Error('The main-client session has been superseded');
    return credentials;
}, url => new WebSocket(url),
    () => ({ sequence: _streamVer, snapshot: _streamData }),
    async (type, payload, destination, id, originChoice) => {
      const started = performance.now();
      if (type === 'layout-agent-message') recordConversationDelivery(payload, 'main-direct-received', { path: 'direct' });
      const dispatchStarted = targetDispatchTrace(type, payload, 'direct');
      let phase = 'queued';
      const report = (state: string) => { void Neutralino.debug.log(`Direct command wait: ${JSON.stringify({ id, type, state, elapsedMs: Math.round(performance.now() - started) })}`).catch(() => {}); };
      const timer = setTimeout(() => report(phase), 5000);
      let deferred: Promise<void> | undefined;
      try { await dispatchDirectWindowCommand(_windowDispatch, type, destination, payload, async () => {
        dispatchStarted();
        if (type === 'layout-agent-message') recordConversationDelivery(payload, 'main-dispatch-start', { path: 'direct' });
        phase = 'executing';
        if (destination === clientId) {
            await processWindowMessage({ type, payload, to: destination }, 'direct', originChoice);
        } else if (!allowRelayDestination(operatingMode, destination)) {
            phase = 'backend-queued';
            const overlayId = (payload as { overlayId?: unknown })?.overlayId;
            if (type === 'layout-agent-message') recordConversationDelivery(payload, 'main-backend-queued', { path: 'direct' });
            const execute = () => standaloneOverlayCommands.run(type, async () => {
                if (type === 'layout-agent-message') recordConversationDelivery(payload, 'main-backend-start', { path: 'direct' });
                phase = 'backend-executing';
                const stream = await standaloneRuntimeGate.wait();
                if (!stream || !await stream.command(type, payload)) throw new Error('Standalone stream is unavailable');
            }, typeof overlayId === 'string' ? overlayId : undefined);
            if (type === 'change-state' && typeof overlayId === 'string') deferred = execute();
            else await execute();
        } else {
            if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('The relay is disconnected');
            if (type === 'change-state') {
                if (!extensionDirectCapable) throw new DirectUnavailable();
                await forwardDirectState(payload);
            }
            else sendMessageToRelay(type, payload, destination);
        }
      }); if (deferred) await deferred; } finally { clearTimeout(timer); if (performance.now() - started >= 5000) report('finished'); }
    },
    async mark => {
        if (operatingMode === 'extension' && !extensionDirectCapable) throw new DirectUnavailable();
        mark?.('poll-start');
        await pollWindowMessages();
        mark?.('poll-complete');
        mark?.('overlay-drain-start');
        await standaloneOverlayCommands.drain();
        mark?.('overlay-drain-complete');
        if (operatingMode === 'extension' && !extensionDirectCapable) throw new DirectUnavailable();
    }, async (type, payload, error) => {
        const id = (payload as any)?.layoutId;
        const layout = (_streamData as any).layouts?.[id];
        if (type === 'change-state' && (id === 'entropiaflow.refined' || layout?.htmlTemplate?.includes('data-refined-calculator'))) return saveRefinedFailure('value', error);
        return undefined;
    }, (pid, launchId) => identifyWindow(pid, launchId, true));
let streamArguments: [string?, unknown?, unknown?] = [];
let accountInitialized = false;
const streamStartup = new StreamStartup((stage, failed) => {
    void Neutralino.debug.log(`Standalone stream ${failed ? 'stalled' : 'stage'}: ${stage}`).catch(() => {});
    _settingsData.streamStage = stage;
    _settingsData.streamError = failed ? `${stage} is taking too long. Retry the stream or restart the client.` : undefined;
    void sendDataToWindow('settings', ++_settingsVer, _settingsData);
    if (failed) {
        nativeStreamRecovery.failed();
        standaloneRuntimeGate.fail();
        flushStreamOperations();
        console.error(`Standalone stream stalled: ${stage}`);
        ++streamGeneration;
        void standaloneStream?.stop().catch(() => {});
        _streamData = {};
        void sendDataToWindow('stream', ++_streamVer, _streamData);
    }
});

function streamFailed(stage: string, diagnostic?: string): void {
    nativeStreamRecovery.failed();
    standaloneRuntimeGate.fail();
    if (diagnostic) void Neutralino.debug.log(`Standalone stream failure cause: ${diagnostic}`).catch(() => {});
    flushStreamOperations();
    streamStartup.dispose();
    ++streamGeneration;
    void standaloneStream?.stop().catch(() => {});
    _settingsData.streamStage = stage;
    _settingsData.streamError = `${stage}. Retry the stream or restart the client.`;
    console.error(`Standalone stream failure: ${stage}`);
    void sendDataToWindow('settings', ++_settingsVer, _settingsData);
    _streamData = {};
    void sendDataToWindow('stream', ++_streamVer, _streamData);
}

async function setStandaloneStream(avatar?: string, manager?: unknown, viewSettings?: unknown): Promise<void> {
    standaloneRuntimeGate.begin();
    streamArguments = [avatar, manager, viewSettings];
    const generation = ++streamGeneration;
    const attempt = streamStartup.begin('Stopping previous stream');
    await standaloneStream?.stop();
    if (exiting || generation !== streamGeneration) return;
    _streamData = {};
    await sendDataToWindow('stream', ++_streamVer, _streamData);
    if (exiting || generation !== streamGeneration) return;
    const designSystems = new OverlayDesignSystems(new StandaloneStorage(nativeStorage, 'design-systems'));
    const streamStorage = new StandaloneStreamStorage(new StandaloneStorage(nativeStorage, 'stream'));
    streamStorage.setCatalogCheck(layoutId => directRelay.catalogContains(layoutId));
    const stream: StandaloneStreamRuntime = new StandaloneStreamRuntime(
        loadStreamLibrary,
        streamStorage,
        new StandaloneStorage(nativeStorage, avatar ?? 'signed-out'),
        async (delta, events, timing) => {
            if (exiting || generation !== streamGeneration) return;
            const snapshotStarted = performance.now();
            _streamData = applyDelta(_streamData, delta);
            for (const [overlayId, trace] of openingTraces) {
                if (performance.now() - trace.started > 120000) { trace.operations.close(); openingTraces.delete(overlayId); continue; }
                if (!trace.published && (_streamData as any).layoutData?.[`overlay:${overlayId}`]?.__definitionId === trace.layoutId) {
                    trace.published = true;
                    trace.operations.close();
                    openingTraceLog(trace.traceId, 'matching-snapshot-publication', performance.now() - trace.started);
                }
            }
            if (events?.length) (_streamData as any).__logTiming = { generation, events };
            markPublicationTiming(timing, 'client-snapshot', performance.now() - snapshotStarted);
            const started = performance.now();
            try {
                const publication = sendDataToWindow('stream', ++_streamVer, _streamData, timing);
                if (directRelay.ready) void publication.catch(error => console.error('Stream recovery snapshot failed', error));
                else await publication;
            }
            finally { recordLayoutTiming('stream.publish', performance.now() - started); }
        },
        manager,
        async (layout, conversation, input, signal, layoutId, requestId) => {
            const settings = await readClientSettings();
            const provider = settings.chatProvider ?? 'gemini';
            const apiKey = provider === 'openai' ? settings.openaiApiKey : settings.geminiApiKey;
            const model = provider === 'openai' ? settings.openaiModel : settings.geminiModel;
            if (!apiKey) throw new Error(`Set an ${provider === 'openai' ? 'OpenAI' : 'Gemini'} API key in client settings.`);
            if (!model) throw new Error('Select a chat and editing model in client settings.');
            const types = '';
            const designs = await designSystems.load();
            return createLayoutGenerator(apiKey, model, types, designs.systems[designs.selectedId], { stream: () => streamStorage.loadStream(), designs: () => designSystems.load(), variables: () => stream.describeVariables(layoutId), capture: captureOpenOverlay, rendered: inspectOpenOverlay, liveVariables: inspectOpenOverlayVariables }, provider)(layout, conversation, input, signal, layoutId, requestId);
        },
        designSystems,
        async (system, messages, input, signal) => {
            const settings = await readClientSettings();
            const provider = settings.chatProvider ?? 'gemini';
            const apiKey = provider === 'openai' ? settings.openaiApiKey : settings.geminiApiKey;
            const model = provider === 'openai' ? settings.openaiModel : settings.geminiModel;
            if (!apiKey) throw new Error(`Set an ${provider === 'openai' ? 'OpenAI' : 'Gemini'} API key in client settings.`);
            if (!model) throw new Error('Select a chat and editing model in client settings.');
            return createDesignGenerator(apiKey, model, provider)(system, messages, input, signal);
        },
        viewSettings,
        stage => { if (generation === streamGeneration) streamStartup.stage(attempt, stage, stage !== 'Calculating and publishing stream data'); },
        (stage, diagnostic) => { if (generation === streamGeneration) streamFailed(stage, diagnostic); },
        (stage, event, index) => {
            if (generation !== streamGeneration) return;
            recordStreamOperation(stage, event, index);
            if (!['builder', 'temporal', 'common', 'module', 'layout', 'publish'].includes(stage) || !['start', 'complete'].includes(event) || !Number.isSafeInteger(index) || index < 0 || index > 10000) return;
            for (const trace of openingTraces.values()) {
                if (trace.published || performance.now() - trace.started > 120000) continue;
                trace.operations.add(stage, event, index, performance.now() - trace.started);
            }
        },
        async (layoutId, layout, question, signal) => {
            const settings = await readClientSettings();
            const provider = settings.chatProvider ?? 'gemini';
            const apiKey = provider === 'openai' ? settings.openaiApiKey : settings.geminiApiKey;
            const model = provider === 'openai' ? settings.openaiModel : settings.geminiModel;
            if (!apiKey) throw new Error(`Set an ${provider === 'openai' ? 'OpenAI' : 'Gemini'} API key in client settings.`);
            if (!model) throw new Error('Select a chat and editing model in client settings.');
            const types = '';
            const designs = await designSystems.load();
            return answerLayoutQuestion(apiKey, model, layout, types, designs.systems[designs.selectedId], question, signal, { stream: () => streamStorage.loadStream(), designs: () => designSystems.load(), variables: () => stream.describeVariables(layoutId) }, layoutId, provider);
        },
        diagnostic => {
            if (generation !== streamGeneration) return;
            void Neutralino.debug.log(`Overlay state save failed: ${diagnostic}`).catch(() => {});
            _settingsData.streamError = 'Overlay state could not be saved. Changes remain in memory; retry or check storage.';
            void sendDataToWindow('settings', ++_settingsVer, _settingsData);
        },
        (event, calculated) => {
            for (const [overlayId, trace] of openingTraces) {
                if (performance.now() - trace.started > 120000) { trace.operations.close(); openingTraces.delete(overlayId); continue; }
                if (event === 'started' && !trace.published && trace.tickCount < 4) { trace.tickCount++; trace.tickActive = true; }
                else if (event === 'started' || !trace.tickActive) continue;
                openingTraceLog(trace.traceId, event === 'started' ? 'shared-tick-started' : calculated ? 'shared-tick-finished-calculated' : 'shared-tick-finished-no-calculation', performance.now() - trace.started);
                if (event === 'finished') trace.tickActive = false;
            }
        },
    );
    standaloneStream = stream;
    standaloneRuntimeGate.available(stream);
    if (_settingsData.account) stream.setAccountState(_settingsData.account);
    try { await stream.start(); }
    catch (error) {
        console.error('Standalone stream could not start', error);
        if (generation === streamGeneration) streamFailed(`${_settingsData.streamStage ?? 'Stream initialization'} failed`, streamFailureDiagnostic(error));
        return;
    }
    if (exiting || generation !== streamGeneration) { await stream.stop(); return; }
    streamStartup.finish(attempt);
    _settingsData.streamStage = undefined;
    _settingsData.streamError = undefined;
    void sendDataToWindow('settings', ++_settingsVer, _settingsData);
    sendUsedLayouts();
}

async function retryStandaloneStream(): Promise<void> {
    standaloneRuntimeGate.begin();
    if (!accountInitialized) {
        const generation = ++streamGeneration;
        const attempt = streamStartup.begin('Loading account settings');
        try { await standaloneAccount?.initialize(); }
        catch (error) { console.error('Account settings could not load', error); if (generation === streamGeneration) streamFailed('Loading account settings failed'); return; }
        accountInitialized = true;
        if (generation !== streamGeneration || exiting) return;
        streamStartup.finish(attempt);
    }
    await setStandaloneStream(...streamArguments);
}

// Function to establish and manage the WebSocket connection
let closeWebSocket: () => void;
let _reconnectTimeoutId: ReturnType<typeof setTimeout> | null = null;
let _screenRefreshIntervalId: ReturnType<typeof setInterval> | null = null;

function requestScreens() {
    sendMessageToRelay("get_screens", null, "screens");
}

async function connectWebSocket() {
    if (exiting) return;
    await initializeWebSocketData();
    if (exiting) return;

    // Close existing WebSocket without triggering reconnect
    if (ws && ws.readyState !== WebSocket.CLOSED) {
        rejectPendingDirectStates();
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
    }

    // Clear any pending reconnect
    if (_reconnectTimeoutId !== null) {
        clearTimeout(_reconnectTimeoutId);
        _reconnectTimeoutId = null;
    }

    ws = new WebSocket(wsData.uri);
    closeWebSocket = () => ws.close();

    _settingsVer++;
    _settingsData.ws = { ...wsData, clientStatus: relayStartFailure ? RELAY_START_ERROR : 'Connecting', extensionStatus: 'Unknown' };
    sendDataToWindow('settings', _settingsVer, _settingsData);
    
    /**
     * 1. ON CONNECTION: The 'onopen' event fires once the connection is successful.
     * We must immediately identify our app to the relay server.
     */
    ws.onopen = () => {
        relayStartFailure = false;
        relayRecovery.connected();
        console.log('Connected to WebSocket relay server!');
        // Identify this client so the server knows who we are
        ws.send(JSON.stringify({
            type: 'identify',
            from: clientId, // Our unique identifier
            to: null, // 'to' is not needed for identification
            payload: { status: 'online', client: 'Neutralino' }
        }));

        _settingsVer++;
        _settingsData.ws = { ...wsData, clientStatus: 'Connected', extensionStatus: 'Unknown' };
        sendDataToWindow('settings', _settingsVer, _settingsData);

        sendMessageToRelay("version", clientVersion); // this will request all data for layouts
        if (operatingMode === 'extension') sendMessageToRelay('client-layout-platform', NL_OS);
        void sendDesktopPaths();
        requestScreens();
        sendMessageToRelay("start", { mode: operatingMode }, "logwatcher");
        sendUsedLayouts();
    };

    /**
     * 2. ON MESSAGE: This is the core of your question.
     * The 'onmessage' event fires EVERY time the server sends a message to this client.
     */
    ws.onmessage = (event) => {
        const message = parseAndLogMessage(event.data);
        if (!acceptRelayMessage(operatingMode, message)) return;
        switch (message.type) {
            case 'overlay-state-capabilities':
                if (message.from === 'chrome-extension' && !extensionNeedsReconnect) {
                    extensionDirectCapable = Array.isArray(message.data?.capabilities) && message.data.capabilities.includes('overlay-state-ack-v1');
                    if (extensionDirectCapable) directRelay.announceAvailable();
                }
                break;
            case 'window-messages-ready':
                void pollWindowMessages().catch(error => console.error('Window message polling failed', error));
                break;
            case 'mining-attempt-result': {
                if (message.from !== 'chrome-extension') break;
                const { requestId, error } = message.data ?? {};
                if (typeof requestId === 'string') miningObservationDelivery.acknowledge(requestId, typeof error === 'string' ? error : undefined);
                break;
            }
            case 'overlay-state-result': {
                const { requestId, error } = message.data ?? {};
                if (typeof requestId !== 'string') break;
                pendingDirectState.acknowledged(requestId, typeof error === 'string' ? error : undefined);
                break;
            }
            case 'hunter-item-action-result': {
                const { requestId, error, hidden } = message.data ?? {};
                if (typeof requestId === 'string' && /^[a-f0-9-]{36}$/.test(requestId))
                    void Neutralino.storage.setData(itemActionResultKey(requestId), JSON.stringify(error ? { error } : { ok: true, ...(typeof hidden === 'boolean' ? { hidden } : {}) }));
                break;
            }
            case 'refined-markup-result': {
                const { requestId, error } = message.data ?? {};
                if (typeof requestId === 'string' && /^[a-f0-9-]{36}$/.test(requestId))
                    void Neutralino.storage.setData(refinedMarkupResultKey(requestId), JSON.stringify(error ? { error } : { ok: true }));
                break;
            }
            case 'overlay-instance-result': {
                const { requestId, error } = message.data ?? {};
                if (typeof requestId !== 'string') break;
                const pending = pendingOverlayBackend.get(requestId);
                if (!pending) break;
                pendingOverlayBackend.delete(requestId);
                if (error) pending.reject(new Error(String(error))); else pending.resolve();
                break;
            }
            case "version":
                sendMessageToRelay("version", clientVersion); // reply with client version
                if (operatingMode === 'extension') sendMessageToRelay('client-layout-platform', NL_OS);
                void sendDesktopPaths();
                sendUsedLayouts();
                break;
            case "screens_response":
                _screensVer++;
                _screensData = message.data;
                sendDataToWindow('screens', _screensVer, _screensData);
                break;
            case "logwatcher_status":
                _settingsVer++;
                _settingsData.log = {
                    path: message.data.filePath,
                    status: message.data.status === 'Error' ? `Error - ${message.data.error}` : message.data.status
                };
                sendDataToWindow('settings', _settingsVer, _settingsData);
                break;
            case 'mining-log':
                if (Array.isArray(message.data)) { miningLootTracker.receive(message.data); anglerTracker.receive(message.data); }
                break;
            case 'log':
                if (operatingMode === 'standalone' && typeof message.data === 'string') {
                    recordLayoutTiming('log.received', 0);
                    void standaloneStream?.command('log', message.data, Date.now())
                        .catch(error => console.error('Standalone game log processing failed', error));
                }
                break;
            case "stream":
                if (typeof message.data?.__overlayStatePublication?.requestId === 'string') {
                    pendingDirectState.published(message.data.__overlayStatePublication.requestId);
                    break;
                }
                _streamVer++;
                _streamData = applyDelta(_streamData, message.data);
                sendDataToWindow('stream', _streamVer, _streamData);
                break;
            case "server-status":
                if (operatingMode === 'extension' && Array.isArray(message.data?.connectedClients) && !message.data.connectedClients.includes('chrome-extension')) {
                    miningObservationDelivery.disconnect();
                    if (extensionDirectCapable) { rejectPendingDirectStates(); directRelay.suspend(); }
                    extensionDirectCapable = false; extensionNeedsReconnect = false;
                    if ('layouts' in _streamData) { _streamData = {}; void sendDataToWindow('stream', ++_streamVer, _streamData); }
                }
                if (_settingsData.ws) {
                    _settingsVer++;
                    _settingsData.ws.extensionStatus = operatingMode === 'standalone' ? 'Not used in standalone mode' : message.data.connectedClients.includes('chrome-extension') ? 'Connected' : 'Disconnected';
                    sendDataToWindow('settings', _settingsVer, _settingsData);
                }
                break;
            case "ocr_response":
                sendDataToWindow(STORE_OCR, ++_ocrVer, message.data);
                break;
            case "layout-action-error":
                void showPopupError('Layout action failed', message.data?.error ?? 'The action could not be completed.', 'main');
                break;
            case "disconnect":
                if (operatingMode === 'extension') { extensionDirectCapable = false; rejectPendingDirectStates(); directRelay.suspend(); }
                _streamVer++;
                _streamData = {};
                sendDataToWindow('stream', _streamVer, _streamData);
                break;
            default:
                console.error(`Unknown message type ${message.type}`);
                break;
        }
    };

    /**
     * 3. ON CLOSE: This event fires if the connection is lost.
     * We'll implement a simple auto-reconnect logic.
     */
    ws.onclose = (event) => {
        miningObservationDelivery.disconnect();
        extensionDirectCapable = false;
        rejectPendingDirectStates();
        if (operatingMode === 'extension') {
            directRelay.suspend();
            if ('layouts' in _streamData) { _streamData = {}; void sendDataToWindow('stream', ++_streamVer, _streamData); }
        }
        console.log(`Disconnected from WebSocket server (code: ${event.code}). Reconnecting in 3 seconds...`);
        if (exiting) return;
        const restartRelay = relayRecovery.connectionFailed();
        // Clear any existing reconnect before scheduling a new one
        if (_reconnectTimeoutId !== null) clearTimeout(_reconnectTimeoutId);
        _reconnectTimeoutId = setTimeout(async () => {
            _reconnectTimeoutId = null;
            if (exiting) return;
            try {
                if (restartRelay) {
                    _settingsVer++;
                    _settingsData.ws = { ...wsData, clientStatus: 'Restarting relay after 3 failed connections', extensionStatus: 'Unknown' };
                    await sendDataToWindow('settings', _settingsVer, _settingsData);
                    await killRelay();
                    if (exiting) return;
                    await startRelayIfNotRunning();
                }
            } catch (error) {
                console.error('Relay recovery failed:', error);
            } finally {
                await connectWebSocket();
            }
        }, 3000);

        if (relayStartFailure) {
            _settingsData.ws = { ...wsData, clientStatus: RELAY_START_ERROR, extensionStatus: 'Unknown' };
        } else if (event.wasClean) {
            _settingsData.ws = { ...wsData, clientStatus: 'Disconnected', extensionStatus: 'Unknown' };
        } else if (event.code === 1006) {
            _settingsData.ws = { ...wsData, clientStatus: 'Error - Connection refused or server not responding', extensionStatus: 'Unknown' };
        } else {
            _settingsData.ws = { ...wsData, clientStatus: `Error - Code ${event.code}`, extensionStatus: 'Unknown' };
        }
        _settingsVer++;
        sendDataToWindow('settings', _settingsVer, _settingsData);
    };

    /**
     * 4. ON ERROR: Handle any connection errors.
     */
    ws.onerror = () => {
        // Closing the socket will trigger the 'onclose' event, which handles reconnection.
        ws.close();
    };
}

async function sendDesktopPaths(): Promise<void> {
    if (operatingMode !== 'extension') return;
    try {
        if (NL_OS !== 'Darwin' && NL_OS !== 'Windows') { sendMessageToRelay('desktop-paths', null); return; }
        const paths = await clientDataPaths();
        sendMessageToRelay('desktop-paths', { storage: paths.storage, diagnostics: paths.diagnostics });
    } catch { sendMessageToRelay('desktop-paths', null); }
}

// A helper function to send data TO the extension
// This is the "sender" part of the loop
function sendMessageToRelay(type: string, payload: any, to = "chrome-extension") {
    if (type === 'used-layouts' && Array.isArray(payload)) {
        const trackSession = payload.includes('entropiaflow.mining') || payload.includes('entropiaflow.client.mining');
        const trackAngler = payload.includes(ANGLER_LAYOUT_ID);
        anglerTracker.setActive(trackAngler);
        miningSessionObserver.setActive(trackSession || trackAngler || payload.includes(MAP_LAYOUT_ID) || payload.includes(MINING_RESOURCES_ID), trackSession);
    }
    if (!allowRelayDestination(operatingMode, to)) {
        const candidate = type === 'register-overlay' ? openingTraces.get(payload?.overlayId) : undefined;
        const trace = candidate && !candidate.registrationObserved && candidate.layoutId === payload?.layoutId ? candidate : undefined;
        if (trace) trace.registrationObserved = true;
        const registrationStarted = performance.now();
        if (trace) openingTraceLog(trace.traceId, 'registration-queued', registrationStarted - trace.started);
        if (type === 'layout-agent-message') recordConversationDelivery(payload, 'main-backend-queued', { path: 'storage' });
        void standaloneOverlayCommands.run(type, async () => {
            if (type === 'layout-agent-message') recordConversationDelivery(payload, 'main-backend-start', { path: 'storage' });
            if (trace) openingTraceLog(trace.traceId, 'registration-started', performance.now() - trace.started);
            const stream = await standaloneRuntimeGate.wait();
            const handled = await stream?.command(type, payload);
            if (trace) openingTraceLog(trace.traceId, 'registration-finished', performance.now() - trace.started);
            if ((type === 'dispatch' || type === 'change-state' || type === 'set-background') && !handled) throw new Error('Standalone stream is unavailable');
        }, typeof payload?.overlayId === 'string' ? payload.overlayId : undefined).catch(error => {
            console.error('Standalone stream action failed', error);
            const message = `Error: ${errorDescription(error)}`;
            if (type.includes('design')) void new OverlayDesignSystems(new StandaloneStorage(nativeStorage, 'design-systems')).setNotice(message);
            else if (type.includes('layout')) void new StandaloneStreamStorage(new StandaloneStorage(nativeStorage, 'stream')).setLayoutManagerNotice(message);
            else if (type === 'dispatch' || type === 'change-state' || type === 'set-background') {
                if (NL_OS === 'Darwin') void Neutralino.os.showNotification('Layout action failed', message).catch(() => {});
                else void showPopupError('Layout action failed', message, 'main', 'OK' as Neutralino.os.MessageBoxChoice, 'ERROR' as Neutralino.os.Icon);
            }
        });
        return;
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
        const message = {
            type: type,
            from: clientId,
            to: to,
            data: payload
        };
        ws.send(JSON.stringify(message));
        if (DEBUG) console.log(`Sent '${type}' to '${to}':`, payload);
    } else {
        console.error('WebSocket is not open.');
        if (type === 'change-state' || type === 'set-background') void showPopupError('Layout action failed', 'The extension is disconnected.', 'main');
    }
}

function forwardDirectState(payload: unknown): Promise<void> {
    const directRequestId = crypto.randomUUID();
    const pending = pendingDirectState.wait(directRequestId);
    if ((payload as { localOnly?: unknown })?.localOnly === true) pendingDirectState.published(directRequestId);
    try {
        if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('The extension is disconnected');
        ws.send(JSON.stringify({ type: 'change-state', from: clientId, to: 'chrome-extension', data: { ...(payload as object), directRequestId } }));
    } catch (error) { pendingDirectState.reject(directRequestId, error instanceof Error ? error : new Error('The extension is disconnected')); }
    return pending;
}

async function processWindowMessage(message: any, key: string, originChoice?: Promise<string | undefined>): Promise<void> {
            if (message.to === clientId) {
                switch (message.type) {
                    case 'manage-module': {
                        const { requestId, action, id, module } = message.payload ?? {};
                        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        try {
                            if (operatingMode !== 'standalone' || !['save', 'delete'].includes(action) || typeof id !== 'string') throw new Error('Module management is unavailable.');
                            const stream = await standaloneRuntimeGate.wait();
                            if (!stream || !await stream.command(action === 'save' ? 'save-module' : 'delete-module', action === 'save' ? { originalId: id, module } : { id })) throw new Error('Module management is unavailable.');
                            await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ ok: true }));
                        } catch (error) { await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ error: error instanceof Error ? error.message : 'Module action failed.' })); }
                        break;
                    }
                    case 'overlay-role-request': {
                        const { requestId, role, pid } = message.payload ?? {};
                        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        const resultKey = `or-r-${requestId.replace(/-/g, '')}`;
                        roleSwitchDispatcher.schedule(async () => {
                        const releaseCalculations = operatingMode === 'standalone' ? standaloneStream?.deferCalculations() : undefined;
                        try {
                            if (typeof role !== 'string') throw new Error('Invalid role request.');
                            await switchOverlayRole(role, pid);
                            await Neutralino.storage.setData(resultKey, JSON.stringify({ ok: true }));
                        } catch (error) { await Neutralino.storage.setData(resultKey, JSON.stringify({ error: error instanceof Error ? error.message : 'Role switch failed.' })); }
                        finally { releaseCalculations?.(); }
                        });
                        break;
                    }
                    case 'overlay-instance-request': {
                        const { requestId, action, overlayId, layoutId, sourceOverlayId, snapshotId } = message.payload ?? {};
                        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        const key = `oi-r-${requestId.replace(/-/g, '')}`;
                        void (async () => { try {
                            if (action !== 'initialize-overlay' || typeof overlayId !== 'string' || !overlayId || typeof layoutId !== 'string' || !layoutId || (sourceOverlayId !== undefined && typeof sourceOverlayId !== 'string') || (snapshotId !== undefined && (typeof snapshotId !== 'string' || !/^[a-f0-9-]{36}$/.test(snapshotId)))) throw new Error('Invalid overlay request.');
                            await requestOverlayBackend(action, { overlayId, layoutId, sourceOverlayId, snapshotId });
                            await Neutralino.storage.setData(key, JSON.stringify({ ok: true }));
                        } catch (error) { await Neutralino.storage.setData(key, JSON.stringify({ error: errorDescription(error) })); } })().catch(error => console.error('Could not report overlay initialization', error));
                        break;
                    }
                    case 'conversation-target-request': {
                        const { requestId, overlayId, layoutId, target, allowReadonly } = message.payload ?? {};
                        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        const resultKey = `ct-r-${requestId.replace(/-/g, '')}`;
                        const pending = standaloneOverlayCommands.run('change-state', async () => {
                            if (operatingMode !== 'standalone' || !standaloneStream || !await standaloneStream.command('select-conversation-target', { overlayId, layoutId, target, allowReadonly })) throw new Error('Conversation selection is unavailable.');
                        }, typeof overlayId === 'string' ? overlayId : undefined);
                        void pending.then(
                            () => Neutralino.storage.setData(resultKey, JSON.stringify({ ok: true })),
                            error => Neutralino.storage.setData(resultKey, JSON.stringify({ error: error instanceof Error ? error.message : 'Could not save the selection.' })),
                        ).catch(error => console.error('Could not report conversation selection', error));
                        break;
                    }
                    case 'overlay-geometry-request': {
                        const { requestId, action, layoutId, pid, chooserPosition, geometry, overlayId, openingTraceId } = message.payload ?? {};
                        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        const key = `og-r-${requestId.replace(/-/g, '')}`;
                        let progressTimer: ReturnType<typeof setInterval> | undefined;
                        let progressWrite: Promise<void> = Promise.resolve();
                        let progress = 0;
                        const stopProgress = async () => { if (progressTimer) clearInterval(progressTimer); await progressWrite; };
                        void (async () => { try {
                            if (typeof layoutId !== 'string' || !layoutId || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('Invalid overlay request.');
                            let result: unknown;
                            if (action === 'prepare' || action === 'prepare-and-initialize') {
                                if (!chooserPosition || !Number.isFinite(chooserPosition.x) || !Number.isFinite(chooserPosition.y)) throw new Error('Invalid chooser position.');
                                if (action === 'prepare') result = await prepareOverlayOpening(layoutId, pid, chooserPosition);
                                else {
                                    if (typeof overlayId !== 'string' || !overlayId) throw new Error('Invalid overlay request.');
                                    const started = performance.now();
                                    let geometryMs = 0;
                                    result = await prepareAndInitializeOverlay(async () => {
                                        const prepared = await prepareOverlayOpening(layoutId, pid, chooserPosition);
                                        geometryMs = performance.now() - started;
                                        return prepared;
                                    }, prepared => requestOverlayBackend('initialize-overlay', { overlayId, layoutId, sourceOverlayId: prepared.sourceOverlayId, snapshotId: prepared.snapshotId }));
                                    if (typeof openingTraceId === 'string' && /^[a-f0-9-]{36}$/i.test(openingTraceId)) try {
                                        void Neutralino.debug?.log?.(`Overlay opening preparation: ${JSON.stringify({ traceId: openingTraceId, geometryMs: Math.round(geometryMs), initializationMs: Math.round(performance.now() - started - geometryMs) })}`).catch(() => {});
                                    } catch { /* Diagnostics are optional. */ }
                                }
                            } else if (action === 'remember') {
                                if (!geometry || typeof overlayId !== 'string' || !overlayId) throw new Error('Invalid overlay request.');
                                const publishProgress = () => {
                                    const pending = progress++;
                                    progressWrite = progressWrite.then(() => Neutralino.storage.setData(key, JSON.stringify({ pending }))).catch(() => {});
                                };
                                publishProgress();
                                progressTimer = setInterval(publishProgress, 2000);
                                const logClose = (stage: string) => { try { void Neutralino.debug?.log?.(`Overlay close: ${stage}`).catch(() => {}); } catch { /* Optional diagnostics. */ } };
                                logClose('request received');
                                const timer = setTimeout(() => logClose('persistence pending'), 5000);
                                try {
                                    await rememberCurrentOverlay(overlayId, overlayForOrigin(pid, layoutId), () => rememberOverlayGeometry(layoutId, geometry, async snapshotId => {
                                        logClose('backend persistence started');
                                        await requestOverlayBackend('remember-overlay', { overlayId, layoutId, snapshotId });
                                        logClose('backend persistence complete');
                                    }));
                                    logClose('geometry persistence complete');
                                } finally { clearTimeout(timer); }
                            } else throw new Error('Invalid overlay request.');
                            await stopProgress();
                            await Neutralino.storage.setData(key, JSON.stringify({ ok: true, result }));
                            directRelay.wakeOverlayStorageFor(pid);
                            if (action === 'remember') { try { void Neutralino.debug?.log?.('Overlay close: acknowledgement written').catch(() => {}); } catch { /* Optional diagnostics. */ } }
                        } catch (error) { await stopProgress(); await Neutralino.storage.setData(key, JSON.stringify({ error: errorDescription(error) })); directRelay.wakeOverlayStorageFor(pid); } })().catch(error => console.error('Could not report overlay geometry', error));
                        break;
                    }
                    case 'mac-menu-command':
                        if (validMenuSession(message.payload?.session, macSession())) await dispatchMacMenuCommand(NL_OS, message.payload?.command, Tray.command);
                        break;
                    case 'hunter-item-action-request': {
                        const { requestId, action } = message.payload ?? {};
                        markItemActionTiming(action?.timing, 'delivery');
                        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        const key = itemActionResultKey(requestId);
                        if (operatingMode === 'standalone') {
                            if (action?.type === 'crafter-recipe-load' || action?.type === 'crafter-recipe-ensure') {
                                void (async () => {
                                    try {
                                        if (!standaloneStream || !await standaloneStream.command('hunter-item-action', action)) throw new Error('Backend is unavailable');
                                        await Neutralino.storage.setData(key, JSON.stringify({ ok: true }));
                                    } catch (error) { await Neutralino.storage.setData(key, JSON.stringify({ error: itemActionError(error) })); }
                                })().catch(error => console.error('Could not report recipe action', error));
                                break;
                            }
                            try {
                                markItemActionTiming(action?.timing, 'queue-start');
                                if (!standaloneStream || !await standaloneStream.command('hunter-item-action', action)) throw new Error('Backend is unavailable');
                                const hidden = action.type === 'trader-refresh' ? await standaloneStream.traderHidden(action.name) : undefined;
                                await Neutralino.storage.setData(key, JSON.stringify({ ok: true, ...(hidden !== undefined ? { hidden } : {}) }));
                            } catch (error) { await Neutralino.storage.setData(key, JSON.stringify({ error: itemActionError(error) })); }
                        } else if (ws?.readyState === WebSocket.OPEN) sendMessageToRelay('hunter-item-action', { requestId, action });
                        else await Neutralino.storage.setData(key, JSON.stringify({ error: 'Backend is not connected' }));
                        break;
                    }
                    case 'refined-markup-request': {
                        const { requestId, name, value, unit } = message.payload ?? {};
                        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        const resultKey = refinedMarkupResultKey(requestId);
                        if (operatingMode === 'standalone') {
                            try {
                                if (!standaloneStream || !await standaloneStream.command('refined-markup', { name, value, unit })) throw new Error('Backend is unavailable');
                                await Neutralino.storage.setData(resultKey, JSON.stringify({ ok: true }));
                            } catch (error) {
                                await Neutralino.storage.setData(resultKey, JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
                            }
                        } else if (ws?.readyState === WebSocket.OPEN) {
                            sendMessageToRelay('refined-markup', { requestId, name, value, unit });
                        } else {
                            await Neutralino.storage.setData(resultKey, JSON.stringify({ error: 'Backend is not connected' }));
                        }
                        break;
                    }
                    case 'angler-delete-request': {
                        const { requestId, id } = message.payload ?? {};
                        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId) || typeof id !== 'string' || !id) break;
                        const key = itemActionResultKey(requestId);
                        try { await anglerHistory.delete(id); await Neutralino.storage.setData(key, JSON.stringify({ ok: true })); }
                        catch (error) { await Neutralino.storage.setData(key, JSON.stringify({ error: errorDescription(error) })); }
                        break;
                    }
                    case 'voice-request': {
                        const { id, kind, action, input, role, requestId, sessionId, sequence } = message.payload ?? {};
                        if (operatingMode !== 'standalone' || !standaloneStream || typeof id !== 'string' ||
                            !['layout', 'design'].includes(kind) || !['edit', 'record', 'cancel', 'question'].includes(action) ||
                            (action === 'question' && kind !== 'layout') || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId) ||
                            typeof sessionId !== 'string' || !/^[a-f0-9-]{36}$/.test(sessionId) || !Number.isSafeInteger(sequence) || sequence < 1) break;
                        const runtime = standaloneStream;
                        void (async () => {
                            let answer = 'Saved.';
                            try {
                                if (action === 'edit' && !voiceRequestOrder.begin(sessionId, sequence)) throw new Error('Voice edit was cancelled');
                                const shouldCancel = action !== 'cancel' || voiceRequestOrder.cancel(sessionId, sequence);
                                const handled = !shouldCancel || await runtime.command(`voice-${kind}-${action}`, { id, input, role, sessionId, respond: (value: string) => { answer = value; } });
                                if (!handled) throw new Error('Voice agent unavailable');
                                await Neutralino.storage.setData(`voice-result-${requestId}`, JSON.stringify({ result: answer }));
                            } catch {
                                await Neutralino.storage.setData(`voice-result-${requestId}`, JSON.stringify({ error: action === 'question' ? 'Could not answer with current layout details. Please retry.' : 'The editing request could not be completed.' }));
                            } finally { if (action === 'edit') voiceRequestOrder.finish(sessionId, sequence); }
                        })();
                        break;
                    }
                    case 'open-layout-manager':
                        if (operatingMode === 'standalone') await openLayoutManagerWindow();
                        break;
                    case 'open-design-system':
                        if (operatingMode === 'standalone' && typeof message.payload?.id === 'string') await openDesignSystemsWindow(message.payload.id);
                        break;
                    case 'create-design-system-editor':
                        if (operatingMode === 'standalone') {
                            try {
                                if (!standaloneStream) throw new Error('Design systems are unavailable');
                                const id = crypto.randomUUID();
                                if (!await standaloneStream.command('create-design-system', { id, name: 'New design system' })) throw new Error('Design systems are unavailable');
                                await openDesignSystemsWindow(id);
                            } catch (error) {
                                const detail = error instanceof Error ? error.message : String(error);
                                await new OverlayDesignSystems(new StandaloneStorage(nativeStorage, 'design-systems')).setNotice(`Error: ${detail}`);
                            }
                        }
                        break;
                    case 'create-layout-editor':
                        if (operatingMode === 'standalone' && standaloneStream) {
                            const id = crypto.randomUUID();
                            await standaloneStream.command('create-layout', { id, layout: { name: 'Untitled layout', author: '', lastModified: Date.now(), backgroundType: 0 } });
                            await openLayoutEditorWindow(id);
                        }
                        break;
                    case 'edit-layout':
                    case 'open-layout-chat':
                        if (typeof message.payload?.requestId === 'string' && /^[a-f0-9-]{36}$/.test(message.payload.requestId)) {
                            const { id, requestId, originPid, requestedAt } = message.payload;
                            if (message.type === 'edit-layout' && definitionRequestExpired(requestedAt)) break;
                            void (async () => {
                                try {
                                    if (operatingMode !== 'standalone' || typeof id !== 'string') throw new Error('The layout editor is unavailable');
                                    await openLayoutEditorWindow(id, requestId, originPid, message.type === 'open-layout-chat' ? 'chat' : undefined, (_streamData as any).layouts, requestedAt, originChoice);
                                } catch (error) {
                                    const detail = error instanceof Error ? error.message : 'Could not open the layout editor';
                                    await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ error: detail }));
                                }
                            })();
                        } else if (operatingMode === 'standalone' && typeof message.payload?.id === 'string') await openLayoutEditorWindow(message.payload.id, undefined, message.payload.originPid, message.type === 'open-layout-chat' ? 'chat' : undefined);
                        break;
                    case 'assign-layout-author': {
                        const { id, requestId } = message.payload ?? {};
                        if (typeof id !== 'string' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        void (async () => {
                            try {
                                if (operatingMode !== 'standalone' || !standaloneStream) throw new Error('Layout editing is unavailable.');
                                if (!await standaloneStream.command('assign-layout-author', { id })) throw new Error('Layout editing is unavailable.');
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ ok: true }));
                            } catch (error) {
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ error: error instanceof Error ? error.message : 'Could not assign author.' }));
                            }
                        })();
                        break;
                    }
                    case 'set-layout-settings': {
                        const { id, field, value, requestId } = message.payload ?? {};
                        if (typeof id !== 'string' || typeof field !== 'string' || typeof value !== 'string' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        void (async () => {
                            try {
                                if (operatingMode !== 'standalone' || !standaloneStream) throw new Error('Layout editing is unavailable.');
                                const changes = layoutSettingChange(field, value);
                                if (!await standaloneStream.command('apply-layout-settings', { id, changes, rawValue:value })) throw new Error('Layout editing is unavailable.');
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ ok: true }));
                            } catch (error) { await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ error: error instanceof Error ? error.message : 'Could not save layout setting.' })); }
                        })();
                        break;
                    }
                    case 'set-layout-purpose': {
                        const { id, purpose, requestId } = message.payload ?? {};
                        if (typeof id !== 'string' || typeof purpose !== 'string' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        void (async () => {
                            try {
                                if (operatingMode !== 'standalone' || !standaloneStream) throw new Error('Layout editing is unavailable.');
                                if (!['normal', 'chooser', 'customization-chat', 'layout-definition'].includes(purpose)) throw new Error('Invalid layout purpose.');
                                if (!await standaloneStream.command('apply-layout-result', { id, changes: { purpose } })) throw new Error('Layout editing is unavailable.');
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ ok: true }));
                            } catch (error) { await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ error: error instanceof Error ? error.message : 'Could not change layout purpose.' })); }
                        })();
                        break;
                    }
                    case 'set-layout-specification': {
                        const { id, specification, requestId } = message.payload ?? {};
                        if (typeof id !== 'string' || typeof specification !== 'string' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        void (async () => {
                            try {
                                if (operatingMode !== 'standalone' || !standaloneStream) throw new Error('Layout editing is unavailable.');
                                if (!await standaloneStream.command('apply-layout-result', { id, changes: { layoutSpecification: specification } })) throw new Error('Layout editing is unavailable.');
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ ok: true }));
                            } catch (error) { await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ error: error instanceof Error ? error.message : 'Could not save specification.' })); }
                        })();
                        break;
                    }
                    case 'rename-layout-from-overview': {
                        const { id, name, requestId } = message.payload ?? {};
                        if (typeof id !== 'string' || typeof name !== 'string' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        void (async () => {
                            try {
                                if (operatingMode !== 'standalone' || !standaloneStream) throw new Error('Layout editing is unavailable.');
                                if (!await standaloneStream.command('apply-layout-result', { id, changes: { name } })) throw new Error('Layout editing is unavailable.');
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ ok: true }));
                            } catch (error) {
                                const detail = error instanceof Error ? error.message : 'Could not rename the layout.';
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ error: detail }));
                            }
                        })();
                        break;
                    }
                    case 'clone-layout-from-overview': {
                        const { sourceId, id, requestId } = message.payload ?? {};
                        if (typeof sourceId !== 'string' || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        void (async () => {
                            let cloned = false;
                            let writeMayHaveOccurred = false;
                            const storage = new StandaloneStreamStorage(new StandaloneStorage(nativeStorage, 'stream'));
                            try {
                                if (operatingMode !== 'standalone' || !standaloneStream) throw new Error('Layout cloning is unavailable');
                                const stream = await storage.loadStream();
                                const source = stream.layouts[sourceId];
                                if (!source) throw new Error('The layout is no longer available');
                                if (stream.layouts[id] || stream.trashLayouts?.[id]) throw new Error('The copy ID is already in use');
                                writeMayHaveOccurred = true;
                                cloned = await standaloneStream.command('clone-layout', { sourceId, id, name: `${source.name || 'Layout'} copy`, lastModified: Date.now() });
                                if (!cloned) throw new Error('Layout cloning is unavailable');
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ ok: true }));
                            } catch (error) {
                                try { if (writeMayHaveOccurred) cloned = !!(await storage.loadStream()).layouts[id]; } catch { /* Report the original failure. */ }
                                const detail = error instanceof Error ? error.message : 'Could not clone the layout';
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify(cloned ? { ok: true } : { error: detail }));
                            }
                        })();
                        break;
                    }
                    case 'open-layout-diff': {
                        const { id, requestId, first, second, comparison, requestedAt } = message.payload ?? {};
                        if (typeof id !== 'string' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        void (async () => {
                            try {
                                if (operatingMode !== 'standalone') throw new Error('Layout comparison is unavailable.');
                                const state = { layoutDiffTarget: id, layoutDiffFirst: typeof first === 'string' ? first : '', layoutDiffSecond: typeof second === 'string' ? second : '' };
                                const preview = comparison && typeof comparison === 'object' && !Array.isArray(comparison) ? { ...state, layoutVersionData: comparison, layoutVersions: comparison, __definitionId: LAYOUT_DIFF_ID } : undefined;
                                await openLayoutDiffWindow({ ...layoutWindowData(LAYOUT_DIFF_ID, state, requestId), overlayId: crypto.randomUUID(), ...(preview ? { definitionPreview: preview } : {}), ...(Number.isSafeInteger(requestedAt) && requestedAt > 0 ? { requestedAt } : {}) });
                            } catch (error) { await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ error: error instanceof Error ? error.message : String(error) })); }
                        })();
                        break;
                    }
                    case 'open-new-layout-overlay':
                    case 'focus-or-open-layout-overlay': {
                        const { id, requestId, originPid } = message.payload ?? {};
                        if (typeof id !== 'string' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        void (async () => {
                            try {
                                if (message.type === 'open-new-layout-overlay') {
                                    const origin = Number.isSafeInteger(originPid) && originPid > 0
                                        ? JSON.parse(await Neutralino.storage.getData(interpolate(STORE_WINDOW, String(originPid)))) as { x: number; y: number }
                                        : undefined;
                                    await openGameWindow(undefined, undefined, { ...layoutWindowData(id, {}, requestId, undefined, 400), height: 250, ...(origin && Number.isFinite(origin.x) && Number.isFinite(origin.y) ? { x: origin.x, y: origin.y } : {}) });
                                    return; // The new overlay confirms readiness using the request ID.
                                }
                                if (operatingMode !== 'standalone') throw new Error('The overlay is unavailable.');
                                const pid = findOverlayForLayout(id, Number.isSafeInteger(originPid) ? originPid : undefined);
                                if (pid !== undefined) {
                                    await Neutralino.storage.setData(overlayFocusKey(pid), JSON.stringify({ id, requestId }));
                                    return; // The target confirms focus itself.
                                }
                                await openGameWindow(undefined, id);
                                const deadline = Date.now() + 14000;
                                while (Date.now() < deadline && findOverlayForLayout(id) === undefined) await new Promise(resolve => setTimeout(resolve, 100));
                                if (findOverlayForLayout(id) === undefined) throw new Error('The overlay did not confirm it opened.');
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ ok: true }));
                            } catch (error) {
                                const detail = error instanceof Error ? error.message : 'Could not open or focus the overlay.';
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ error: detail }));
                            }
                        })();
                        break;
                    }
                    case 'delete-layout-from-overview': {
                        const { id, requestId } = message.payload ?? {};
                        if (typeof id !== 'string' || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) break;
                        void (async () => {
                            try {
                                if (operatingMode !== 'standalone' || !standaloneStream) throw new Error('Layout management is unavailable.');
                                if (!await standaloneStream.command('delete-layout', { id })) throw new Error('Layout management is unavailable.');
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify({ ok: true }));
                            } catch (error) {
                                let moved = false;
                                try {
                                    const storage = new StandaloneStreamStorage(new StandaloneStorage(nativeStorage, 'stream'));
                                    const stream = await storage.loadStream();
                                    moved = !stream.layouts[id] && !!stream.trashLayouts?.[id];
                                } catch { /* Report the original failure if state cannot be checked. */ }
                                const detail = error instanceof Error ? error.message : 'Could not move the layout to trash.';
                                await Neutralino.storage.setData(editorOpenResultKey(requestId), JSON.stringify(moved ? { ok: true } : { error: detail }));
                            }
                        })();
                        break;
                    }
                    case 'open-layout-overlay':
                        if (operatingMode === 'standalone' && typeof message.payload?.id === 'string') await openGameWindow(undefined, message.payload.id);
                        break;
                    case 'overview-data':
                        if (NL_OS === 'Darwin' && (!key.startsWith('overview-request-') || !validOverviewRequest(message.payload, macSession(), Date.now()))) break;
                        if (operatingMode === 'standalone' && standaloneStream && typeof message.payload?.id === 'string' && Number.isSafeInteger(message.payload?.pid) && message.payload.pid > 0) {
                            const originPid = message.payload.originPid;
                            const overlayId = Number.isSafeInteger(originPid) && originPid > 0 ? overlayForOrigin(originPid, message.payload.id) : undefined;
                            const data = standaloneStream.overviewData(message.payload.id, message.payload.pid, overlayId);
                            const state = data ? standaloneStream.overviewState(message.payload.id, overlayId) : undefined;
                            await Neutralino.storage.setData(`overview-${message.payload.pid}`, JSON.stringify({ id: message.payload.id, data, state, associated: overlayId !== undefined && state !== undefined, variables: standaloneStream.overviewVariables(message.payload.id, overlayId) }));
                        }
                        break;
                    case 'overview-closed':
                        if (operatingMode === 'standalone' && Number.isSafeInteger(message.payload?.pid) && message.payload.pid > 0) standaloneStream?.closeOverview(message.payload.pid);
                        if (typeof message.payload?.requestId === 'string' && /^[a-f0-9-]{36}$/.test(message.payload.requestId)) await Neutralino.storage.setData(editorOpenResultKey(message.payload.requestId), JSON.stringify({ ok: true }));
                        break;
                    case "menu":
                        if (waitingForIdentify) {
                            console.log('Waiting for identify, skipping menu');
                            return;
                        }
                        waitingForIdentify = true;
                        openGameWindow();
                        break;
                    case 'identify':
                        void identifyWindow(message.payload.pid, typeof message.payload.launchId === 'string' ? message.payload.launchId : undefined).catch(error => console.error('Could not initialize overlay', error));
                        waitingForIdentify = false;
                        break;
                    case 'overlay-focused':
                        if (Number.isSafeInteger(message.payload?.pid) && message.payload.pid > 0) overlayFocused(message.payload.pid);
                        break;
                    case 'layout-changed':
                        if (typeof message.payload?.openingTraceId === 'string' && /^[0-9a-f-]{36}$/i.test(message.payload.openingTraceId) && typeof message.payload.overlayId === 'string' && typeof message.payload.layoutId === 'string' && openingTraces.get(message.payload.overlayId)?.traceId !== message.payload.openingTraceId) {
                            if (openingTraces.size >= 256) { const oldest = openingTraces.keys().next().value!; openingTraces.get(oldest)?.operations.close(); openingTraces.delete(oldest); }
                            openingTraces.get(message.payload.overlayId)?.operations.close();
                            const traceId = message.payload.openingTraceId;
                            const operations = new OpeningOperationBatch(items => { try { void Neutralino.debug.log(`Layout opening operations: ${JSON.stringify({ traceId, operations: items })}`).catch(() => {}); } catch { /* Optional diagnostics. */ } });
                            openingTraces.set(message.payload.overlayId, { traceId, layoutId: message.payload.layoutId, started: performance.now(), published: false, tickCount: 0, tickActive: false, operations, registrationObserved: false });
                            openingTraceLog(message.payload.openingTraceId, 'target-dispatched', 0);
                        }
                        layoutChanged(message.payload.pid, message.payload.layoutId, message.payload.overlayId);
                        break;
                    case 'overlay-close-request': {
                        const { pid, overlayId, layoutId, geometry } = message.payload ?? {};
                        if (!Number.isSafeInteger(pid) || pid <= 0 || typeof overlayId !== 'string' || !overlayId || typeof layoutId !== 'string' || !layoutId) break;
                        const recognized = overlayForOrigin(pid, layoutId) === overlayId;
                        const save = recognized && geometry ? rememberOverlayGeometry(layoutId, geometry, snapshotId =>
                            requestOverlayBackend('remember-overlay', { overlayId, layoutId, snapshotId })) : Promise.resolve();
                        layoutClosed(pid);
                        void save.catch(error => console.error('Could not remember closed overlay', error)).finally(() => {
                            sendMessageToRelay('unregister-overlay', { overlayId });
                        });
                        break;
                    }
                    case 'layout-closed':
                        if (Number.isSafeInteger(message.payload?.pid) && message.payload.pid > 0) layoutClosed(message.payload.pid);
                        if (typeof message.payload?.overlayId === 'string') sendMessageToRelay('unregister-overlay', { overlayId: message.payload.overlayId });
                        break;
                    case "set-auto-update":
                        if (NL_OS !== 'Windows') break;
                        if (message.payload.enabled) {
                            Updater.startPeriodicChecks();
                        } else {
                            Updater.stopPeriodicChecks();
                        }
                        break;
                    case "set-dev-manifest-url":
                        Updater.setDevManifestUrl(message.payload.url);
                        break;
                    case 'restart-for-mode':
                        await Socket.exit();
                        await Neutralino.app.restartProcess();
                        await Neutralino.app.exit();
                        break;
                    case 'account-sign-in':
                        if (operatingMode === 'standalone') void standaloneAccount?.signIn();
                        break;
                    case 'retry-standalone-stream':
                        if (operatingMode === 'standalone') void retryStandaloneStream();
                        break;
                    case 'account-sign-out':
                        if (operatingMode === 'standalone') void standaloneAccount?.signOut().catch(() => standaloneAccount?.reportError());
                        break;
                    case 'account-refresh':
                        if (operatingMode === 'standalone') void standaloneAccount?.refresh().catch(() => standaloneAccount?.reportError());
                        break;
                    case 'account-monitoring':
                        if (operatingMode === 'standalone') await standaloneAccount?.setMonitoring(message.payload.enabled === true).catch(() => standaloneAccount?.reportError());
                        break;
                    case 'account-interval':
                        if (operatingMode === 'standalone') await standaloneAccount?.setInterval(Number(message.payload.seconds)).catch(() => standaloneAccount?.reportError());
                        break;
                    case "set-settings":
                        const logPath = message.payload.logPath;
                        if (logPath !== '' && _settingsData.log) {
                            if (_settingsData.log.path !== logPath) {
                                sendMessageToRelay("set-path", { filePath: logPath }, 'logwatcher');
                            } else if (_settingsData.log.status.startsWith('Error')) {
                                sendMessageToRelay("start", { mode: operatingMode }, 'logwatcher');
                            }
                        }
                        const wsPort = parseInt(message.payload.wsPort);
                        if (!isNaN(wsPort) && _settingsData.ws && _settingsData.ws.port !== wsPort) {
                            sendMessageToRelay("set-port", { port: wsPort }, 'server-node');
                            await Neutralino.storage.setData(STORE_WS_PORT, wsPort.toString());

                            // restart relay
                            ws.onclose = null;
                            ws.onerror = null;
                            if (_reconnectTimeoutId !== null) {
                                clearTimeout(_reconnectTimeoutId);
                                _reconnectTimeoutId = null;
                            }
                            relayRecovery.connected();
                            closeWebSocket();
                            await killRelay();
                            await startRelayIfNotRunning();
                            await connectWebSocket();
                        }
                        break;
                    default:
                        console.error(`Unknown message type ${message.type}`);
                        break;
                }
            } else {
                if (operatingMode === 'extension' && extensionDirectCapable && message.to === 'chrome-extension' && message.type === 'change-state') await forwardDirectState(message.payload);
                else sendMessageToRelay(message.type, message.payload, message.to);
            }
}

let waitingForIdentify = false;
const voiceRequestOrder = new VoiceRequestOrder();
const _windowDispatch = new WindowDispatchQueue();
const roleSwitchDispatcher = new RoleSwitchDispatcher();
function runWindowDispatch<T>(operation: () => Promise<T>): Promise<T> { return _windowDispatch.run(operation); }
let pollDiagnosticReports = 0;
const duplicateWindowMessages = new DuplicateStoredMessages();
const windowMessagePoll = new WindowMessagePoll(async () => {
        const started = performance.now(), id = crypto.randomUUID();
        const eventLoopDelay = new EventLoopDelay(50, started);
        const eventLoopTimer = setInterval(() => eventLoopDelay.observe(performance.now()), 50);
        const totals: Record<string, number> = {}, counts: Record<string, number> = {};
        let phase = 'list';
        const report = (state: string) => {
            if (pollDiagnosticReports++ >= 2048) return;
            eventLoopDelay.observe(performance.now());
            try { void Neutralino.debug.log(`Window poll timing: ${JSON.stringify({ id, state, phase, elapsedMs: Math.round(performance.now() - started), eventLoopDelayMs: eventLoopDelay.maximumMs, totals, counts })}`).catch(() => {}); } catch { /* Diagnostics are optional. */ }
        };
        const step = async <T>(name: string, action: () => Promise<T>): Promise<T> => {
            phase = name; const at = performance.now();
            try { return await action(); } finally { totals[name] = (totals[name] ?? 0) + Math.round(performance.now() - at); }
        };
        const timer = setTimeout(() => report('pending'), 5000);
        try {
        const pollStartedAt = Date.now();
        const msgKeys = await step('list', () => Neutralino.storage.getKeys());
        const discoveredAt = Date.now();
        const deliveryTimes = new Map<string, Record<string, number>>();
        const messageKeys = selectWindowMessages(msgKeys, NL_OS === 'Darwin').filter(key => !duplicateWindowMessages.has(key));
        counts.messages = messageKeys.length;
        await drainStoredWindowMessages(messageKeys,
            key => { const times: Record<string, number> = { 'main-poll-start': pollStartedAt, 'main-discovered': discoveredAt, 'main-read-start': Date.now() }; deliveryTimes.set(key, times); return step('read', () => Neutralino.storage.getData(key)).then(value => { times['main-read-complete'] = Date.now(); return value; }); },
            key => { const times = deliveryTimes.get(key); if (times) times['main-remove-start'] = Date.now(); return step('delete', () => Neutralino.storage.setData(key, null!)).then(() => { if (times) times['main-remove-complete'] = Date.now(); }); },
            async (messageJson, key) => {
            const message = parseAndLogMessage(messageJson, 'window');
            if (message.type === 'layout-agent-message') { for (const [event, at] of Object.entries(deliveryTimes.get(key) ?? {})) recordConversationDelivery(message.payload, event, { path: 'storage', at }); recordConversationDelivery(message.payload, 'main-dispatch-queued', { path: 'storage' }); }
            deliveryTimes.delete(key);
            const category = ['identify', 'layout-changed', 'change-state', 'dispatch', 'overlay-instance-request', 'overlay-geometry-request'].includes(message.type) ? message.type : 'other';
            counts[category] = (counts[category] ?? 0) + 1;
            const dispatchStarted = targetDispatchTrace(message.type, message.payload, 'storage');
            await step('dispatch', () => runWindowDispatch(() => { dispatchStarted(); if (message.type === 'layout-agent-message') recordConversationDelivery(message.payload, 'main-dispatch-start', { path: 'storage' }); return processWindowMessage(message, key); }));
        }, (messageJson, key) => {
            let message: any;
            try { message = JSON.parse(messageJson); } catch { return false; }
            if (message?.to !== clientId || message?.type !== 'identify' || !isInitializedOverlayLaunch(message.payload?.pid, message.payload?.launchId)) return false;
            counts['identify-duplicate'] = (counts['identify-duplicate'] ?? 0) + 1;
            return duplicateWindowMessages.discard(key, async duplicateKey => { await Neutralino.storage.setData(duplicateKey, null!); });
        }, (key, remove) => {
            if (!confirmedIdentificationKey(key, isInitializedOverlayLaunch)) return false;
            counts['identify-duplicate-key'] = (counts['identify-duplicate-key'] ?? 0) + 1;
            return duplicateWindowMessages.discard(key, remove);
        });
        phase = 'complete'; if (performance.now() - started >= 100) report('complete');
        } catch (error) { report('failed'); throw error; }
        finally { clearTimeout(timer); clearInterval(eventLoopTimer); }
});
function pollWindowMessages(): Promise<void> { return windowMessagePoll.request(); }
const mainStoragePoll = new WindowStoragePoll();
const _pollIntervalId = setInterval(() => {
    if (!mainStoragePoll.due(Date.now(), typeof NL_OS === 'undefined' ? '' : NL_OS, directRelay.ready)) return;
    void windowMessagePoll.periodic().catch(error => console.error('Window message polling failed', error));
}, 200);

async function startRelayIfNotRunning() {
    await initializeWebSocketData();
    try {
        await platform.start(wsData.port);
        relayStartFailure = false;
    } catch (err) {
        relayStartFailure = true;
        console.error(RELAY_START_ERROR);
        _settingsVer++;
        _settingsData.ws = { ...wsData, clientStatus: RELAY_START_ERROR, extensionStatus: 'Unknown' };
        await sendDataToWindow('settings', _settingsVer, _settingsData);
        if (NL_OS === 'Darwin') throw err;
    }
}

async function killRelay() {
    try {
        console.log("Terminating relay process...");        
        await platform.stop();
    } catch (err) {
        console.warn("Relay termination failed or was already closed.");
    }
}

const streamPublicationAuthority = new StreamPublicationAuthority(
    () => Neutralino.storage.getData('direct-current-epoch'), directRelay.epochId,
    () => { void Neutralino.debug.log('Main publication session superseded').catch(() => {}); streamPublicationTicker.stop(); directRelay.stop(); },
);
let previousPublicationTick: number | undefined
const recoverySnapshotSchedule = new RecoverySnapshotSchedule();
const streamPublicationTicker = new StreamPublicationTicker(() => {
    if (exiting) return;
    const now = performance.now();
    if (previousPublicationTick !== undefined) recordLayoutTiming('stream.ticker.gap', now - previousPublicationTick);
    previousPublicationTick = now;
    streamPublicationAuthority.check();
    // Keep relay cadence independent of storage. Skip expendable recovery
    // copies while any earlier stream write is pending, so a stalled disk
    // cannot build an unbounded queue or delay an actual update.
    publishContinuousStream(++_streamVer, _streamData, directRelay, windowDataPublisher, error => console.error('Stream recovery snapshot failed', error), recoverySnapshotSchedule);
});
// The Mac host drives this wakeup when WebKit throttles hidden-window timers.
// The ticker itself checks that the current publication session is active.
if (typeof window !== 'undefined') (window as any).__flowNativePublicationTick = () => streamPublicationTicker.nativePulse();

const Socket = {
    nativeDisconnected: () => { nativeStreamRecovery.disconnected(); },
    nativeReconnected: () => {
        const retry = nativeStreamRecovery.reconnected();
        if (retry && !exiting && operatingMode === 'standalone') void retryStandaloneStream().catch(error => console.error('Could not recover the standalone stream', error));
    },
    signIn: () => {
        if (operatingMode === 'standalone') void standaloneAccount?.signIn();
    },
    init: async () => {
        operatingMode = (await readClientSettings()).operatingMode ?? 'extension';
        if (operatingMode === 'standalone') startLayoutTiming('main');
        // Public fencing marker: fallback readers reject snapshots from superseded main sessions.
        await Neutralino.storage.setData('direct-current-epoch', directRelay.epochId);
        streamPublicationAuthority.start();
        // Replace a previous exit signal before publishing the new stream.
        // Await the reset so it cannot erase a newer standalone snapshot.
        await sendDataToWindow(STORE_STREAM, ++_streamVer, {});
        await Neutralino.storage.setData(STORE_SETTINGS, null!);
        if (operatingMode === 'standalone') {
            try {
                standaloneAccount = new StandaloneAccountController({
                    settings: new StandaloneStorage(nativeStorage, 'account-settings'),
                    makeWorker: () => new StandaloneAccountWorker(),
                    makeBackend: (avatar, worker, onStatus, onInventory, onInventorySummary) => new StandaloneBackend({
                        avatarName: avatar, storage: nativeStorage, request: worker.request, onStatus, onInventory, onInventorySummary,
                    }),
                    setStream: setStandaloneStream,
                    onState: state => {
                        _settingsData.account = state;
                        standaloneStream?.setAccountState(state);
                        Tray.setAccountState(state);
                        const { status, monitoring, avatar, nextRefreshAt, message } = state;
                        void sendDataToWindow('standalone-account', ++_accountVer, { status, monitoring, avatar, nextRefreshAt, message });
                        void sendDataToWindow('settings', ++_settingsVer, _settingsData);
                    },
                });
                void retryStandaloneStream();
            } catch (error) {
                console.error('Standalone stream could not start', error);
                _settingsData.streamError = 'Standalone stream could not start. Please restart the client or check its logs.';
                await sendDataToWindow('settings', ++_settingsVer, _settingsData);
            }
        }
        if (exiting) return;
        await startRelayIfNotRunning();
        directRelay.start();
        streamPublicationTicker.start();
        await connectWebSocket();
        _screenRefreshIntervalId = setInterval(requestScreens, SCREEN_REFRESH_INTERVAL);
    },
    exit: async () => {
        const exitStage = (stage: string) => { void Neutralino.debug.log(`Main shutdown stage: ${stage}`).catch(() => {}); };
        exitStage('started');
        standaloneRuntimeGate.fail();
        await snapshotOverlayWindows();
        exitStage('overlay-snapshot-complete');
        stopLayoutTiming();
        exiting = true;
        streamStartup.dispose();
        try {
            await standaloneAccount?.stop();
            exitStage('account-stopped');
            await standaloneStream?.stop();
            exitStage('stream-stopped');
        } catch (error) {
            exiting = false;
            throw error;
        }
        ++streamGeneration;
        streamPublicationTicker.stop();
        streamPublicationAuthority.stop();
        // stop polling, reconnect, and update timers
        clearInterval(_pollIntervalId);
        if (_screenRefreshIntervalId !== null) {
            clearInterval(_screenRefreshIntervalId);
            _screenRefreshIntervalId = null;
        }
        Updater.stopPeriodicChecks();
        if (_reconnectTimeoutId !== null) {
            clearTimeout(_reconnectTimeoutId);
            _reconnectTimeoutId = null;
        }
        // send kill signal
        directRelay.publish(++_streamVer, { kill: true });
        directRelay.stop();
        await sendDataToWindow(STORE_STREAM, _streamVer, { kill: true });
        await sendDataToWindow(STORE_SETTINGS, Infinity, { kill: true });
        closeWebSocket?.();
        await killRelay();
    }
}

export const currentDefinitionPreview = (definitionId: string, targetId: string, originId: string | undefined, initialState: Record<string, string>) => standaloneStream?.definitionPreview(definitionId, targetId, originId, initialState);
export const hasReadyOverlay = (pid: number) => directRelay.hasReadyOverlay(pid);
export const wakeOverlayStorage = () => directRelay.wakeOverlayStorage();
export const requestDirectOverlaySaves = (pids: string[], token: string) => directRelay.requestDirectOverlaySaves(pids, token);

export {
    Socket,
    sendMessageToRelay
}
