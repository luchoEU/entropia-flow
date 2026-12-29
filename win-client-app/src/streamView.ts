import { isNativeUserResize } from "./position";
import { errorDescription, showPopupError } from './popupDiagnostics';
import { STORE_INIT, STORE_OCR, STORE_SCREENS, STORE_SETTINGS, STORE_STREAM } from "./const";
import { receiveUpdates, sendMessageToMain, setOverlayDirectChannel, flushWindowMessages, windowMessageQueueState, windowDiagnosticId, WINDOW_STREAM_POLL_MS } from "./messages";
import { notifyOverlayResultWake } from './overlayInstanceBridge';
import { DirectOverlayChannel, readDirectRelayCredentials } from './directOverlayChannel';
import { Mouse } from "./mouse";
import { screensChanged } from "./position";
import { edgeCursor, edgesAt, EdgeDoubleClick, WindowsResizeGesture } from "./windowsResizeGesture";
import { SkillScannerChannel } from "./skillScannerChannel";
import { editorOpenResultKey } from './editorOpen';
import { streamChanged, settingsChanged, setInitData, ocrResult, setStandaloneMenu, setChooserLayout, closeOverlay, saveOverlayPosition, completeEmptyOverlayInitialization, showSpareOverlay, standaloneAccountChanged, updateLiveStatus, currentCaptureIdentity, currentOverlayVariables, overlayResizeKind, restoreOriginalSize, toggleResizeTarget } from "./render";
import { captureMacWebView, clearExpiredSnapshots, renderedOverlayHtml, respondToMacSnapshot, serializeOverlayVariables } from './overlayScreenshot';
import { DirectOverlaySaveReceiver, respondToOverlaySave, respondToRoleReuse, scheduleIdentificationFallback } from './overlayLifecycle';
import { AdaptiveStoragePoll, InitializationWakeBurst, WindowInitializationPoll, WindowMessagePoll } from './directOverlayCommands';
import { recordLayoutTiming, startLayoutTiming, stopLayoutTiming, summarizePageStartup } from './layoutTiming';
import { interpolate } from "./utils";
import { SPARE_HEARTBEAT_MS, SPARE_RECORD_KEY, spareShownKey, spareWanted } from "./spareWindow";
import { readClientSettings, readDefinitionSelectionFromStorage } from "./clientSettings";
import { WindowData } from "./windows";
import { initMacMenu } from './macMenu';
import { installNativeSocketRecovery } from './nativeSocketRecovery';

const pageClientStarted = performance.now();
installNativeSocketRecovery(globalThis, NL_PORT);
Neutralino.init();
initMacMenu(false, undefined, undefined, () => closeOverlay(true));
if (NL_OS === 'Darwin') Neutralino.events.on('windowClose', () => { void closeOverlay(true).catch(error => console.error('Could not close overlay', error)); });
const _intervalIds: ReturnType<typeof setInterval>[] = [];
const directChannel = new DirectOverlayChannel(readDirectRelayCredentials, url => new WebSocket(url), snapshot => streamChanged(snapshot, 'direct'), () => crypto.randomUUID(), () => flushWindowMessages());
directChannel.configureQueueFence(windowMessageQueueState, windowDiagnosticId);
const launchId = new URLSearchParams(location.search).get('launch') ?? undefined;
directChannel.bindSavePid(String(NL_PID), launchId);
const sendIdentify = () => { void sendMessageToMain('identify', { pid: NL_PID, launchId }).catch(error => console.error('Could not identify overlay', error)); };
let identificationFinished = false;
let cancelIdentifyFallback = launchId ? () => {} : scheduleIdentificationFallback(false, sendIdentify, setTimeout, clearTimeout);
const saveRequestPoll = new WindowMessagePoll(async () => {
    try {
        await respondToOverlaySave(String(NL_PID), {
            read: async key => { try { return await Neutralino.storage.getData(key); } catch { return undefined; } },
            write: (key, value) => Neutralino.storage.setData(key, value),
            remove: key => Neutralino.storage.setData(key, null!),
        }, saveOverlayPosition);
    } catch (error) { console.warn('Could not save overlay position', error); }
});
const screenshotPoll = new WindowMessagePoll(async () => {
    try {
        await respondToMacSnapshot(Number(NL_PID), currentCaptureIdentity, {
            read: async key => { try { return await Neutralino.storage.getData(key); } catch (error) { if ((error as { code?: string })?.code === 'NE_ST_NOSTKEX') return undefined; throw error; } },
            write: (key, value) => Neutralino.storage.setData(key, value as string),
        }, token => captureMacWebView(token, window), Date.now, () => renderedOverlayHtml(document), names => serializeOverlayVariables(currentOverlayVariables(), names));
    } catch { console.warn('Could not process overlay screenshot request.'); }
});
let closingForRole = false;
async function respondToRoleClose(): Promise<void> {
    if (closingForRole) return;
    closingForRole = true;
    const key = `overlay-role-close-${NL_PID}`;
    try {
        let token: string;
        try { token = await Neutralino.storage.getData(key); } catch { closingForRole = false; return; }
        if (!token || token.startsWith('done:')) { closingForRole = false; return; }
        await closeOverlay(false, async () => { await Neutralino.storage.setData(key, `done:${token}`); });
    } catch (error) { closingForRole = false; console.warn('Could not close overlay for role switch', error); }
}
const directSaveReceiver = new DirectOverlaySaveReceiver();
directChannel.onSaveRequest((token, pids) => {
    const pid = String(NL_PID);
    if (pids.includes(pid)) void directSaveReceiver.respond(token, saveOverlayPosition, () => directChannel.acknowledgeSave(token, pid)).catch(error => console.warn('Could not save overlay position', error));
});
const roleClosePoll = new WindowMessagePoll(respondToRoleClose);
const roleReusePoll = new WindowMessagePoll(async () => {
    try {
        await respondToRoleReuse(String(NL_PID), {
            read: async key => { try { return await Neutralino.storage.getData(key); } catch { return undefined; } },
            write: (key, value) => Neutralino.storage.setData(key, value),
            navigate: token => window.location.replace(`/streamView.html?launch=${encodeURIComponent(token)}`),
        });
    } catch (error) { console.warn('Could not reload overlay for role switch', error); }
});
const storageFallback = new AdaptiveStoragePoll();
directChannel.onStorageWake(() => { notifyOverlayResultWake(); void saveRequestPoll.request(); void screenshotPoll.request(); void roleClosePoll.request(); void roleReusePoll.request(); if (!initComplete) { void initPoll.request(); initWakeBurst.start(); } });
directChannel.onInitialization(value => {
    if (initComplete) return;
    initReceiver.acceptCommitted(value);
    void initPoll.request();
});
directChannel.onDefinitionChoiceRequest(token => {
    void readDefinitionSelectionFromStorage().then(choice => {
        if (choice !== undefined) directChannel.respondDefinitionChoice(token, choice);
    }).catch(() => {});
});
Neutralino.events.on('ready', () => {
    const startup = (window as any).__overlayStartup;
    startup?.enableLogging((message: string) => Neutralino.debug.log(message));
    startup?.stage('client ready');
    try { void Neutralino.debug.log(`Overlay page startup: ${JSON.stringify({ windowId: windowDiagnosticId, origin: Math.round(performance.timeOrigin), marks: summarizePageStartup((window as any).__flowPageStartup, pageClientStarted, performance.now()) })}`).catch(() => {}); } catch { /* Optional diagnostics. */ }
    setOverlayDirectChannel(directChannel);
    void Neutralino.storage.getKeys().then(keys => clearExpiredSnapshots(keys, {
        read: async key => { try { return await Neutralino.storage.getData(key); } catch { return undefined; } },
        write: (key, value) => Neutralino.storage.setData(key, value as string),
    }, Date.now())).catch(() => {});
    directChannel.start();
    if (launchId && !identificationFinished) cancelIdentifyFallback = scheduleIdentificationFallback(true, sendIdentify, setTimeout, clearTimeout);
    void readClientSettings().then(settings => {
        const standalone = settings.operatingMode === 'standalone';
        setStandaloneMenu(standalone);
        setChooserLayout(settings.chooserLayoutId);
        if (standalone) startLayoutTiming('overlay');
    });
    _intervalIds.push(receiveUpdates(STORE_STREAM, WINDOW_STREAM_POLL_MS, snapshot => streamChanged(snapshot, 'storage'), (read, gap) => {
        recordLayoutTiming('overlay.poll', read);
        recordLayoutTiming('overlay.poll-gap', gap);
    }, (version, snapshot) => directChannel.acceptsStorageSnapshot(version, snapshot), () => !directChannel.ready));
    _intervalIds.push(receiveUpdates(STORE_SCREENS, 5000, screensChanged));
    _intervalIds.push(receiveUpdates(STORE_SETTINGS, 5000, settingsChanged));
    _intervalIds.push(receiveUpdates(STORE_OCR, 200, ocrResult));
    _intervalIds.push(receiveUpdates('standalone-account', 100, standaloneAccountChanged));
    _intervalIds.push(setInterval(updateLiveStatus, 200));
    _intervalIds.push(setInterval(() => { void screenshotPoll.periodic(); }, 1000));
    _intervalIds.push(setInterval(() => {
        if (storageFallback.due(performance.now(), !!directChannel.visibilityId)) { void saveRequestPoll.periodic(); void roleClosePoll.periodic(); void roleReusePoll.periodic(); }
    }, 250));
});
if (NL_OS === 'Windows') {
    const gesture = new WindowsResizeGesture(() => new SkillScannerChannel(),
        active => window.dispatchEvent(new CustomEvent('flow-native-resize', { detail: active })), Number(NL_PID));
    const edges = (event: PointerEvent) => overlayResizeKind() === 'none' || (event.target as Element | null)?.closest?.('.entropia-flow-client-control') ? '' : edgesAt(event.clientX, event.clientY, window.innerWidth, window.innerHeight);
    const doubleClick = new EdgeDoubleClick();
    // The first press ends a resize that must settle before the window can be sized.
    const toggle = () => {
        if (isNativeUserResize()) { setTimeout(toggle, 50); return; }
        void toggleResizeTarget().catch(error => console.warn('Could not toggle the overlay size', error));
    };
    // Capture first, so an edge press neither moves the window nor reaches the layout.
    window.addEventListener('pointerdown', event => {
        const pressed = event.button === 0 ? edges(event) : '';
        if (!pressed) return;
        event.preventDefault();
        event.stopPropagation();
        if (doubleClick.press(pressed, event.timeStamp, event.clientX, event.clientY)) toggle();
        else gesture.start(pressed, overlayResizeKind() === 'locked');
    }, true);
    window.addEventListener('pointermove', event => { document.documentElement.style.cursor = edgeCursor(edges(event)); }, true);
}
Mouse.init(() => { void saveOverlayPosition().catch(error => console.warn('Could not save overlay position', error)); },
    () => { void restoreOriginalSize().catch(error => console.warn('Could not restore the overlay size', error)); });

window.addEventListener('beforeunload', () => {
    initWakeBurst.stop();
    identificationFinished = true;
    cancelIdentifyFallback();
    setOverlayDirectChannel(); directChannel.stop();
    stopLayoutTiming();
    _intervalIds.forEach(id => clearInterval(id));
});

const initKey = interpolate(STORE_INIT, NL_PID);
let initComplete = false;
const initReceiver = new WindowInitializationPoll(
    () => Neutralino.storage.getData(initKey),
    () => Neutralino.storage.setData(initKey, null!),
    d => {
        (window as any).__overlayStartup?.stage('initialization received');
        identificationFinished = true;
        cancelIdentifyFallback();
        console.log('Received init data:', d);
        if (!d.length) { completeEmptyOverlayInitialization(); return; }
        let initData: WindowData;
        try { initData = JSON.parse(d); } catch { return; }
        if ((initData as { spareShow?: boolean }).spareShow) {
            clearInterval(spareWatch);
            void showSpareOverlay(() => Neutralino.storage.setData(spareShownKey(launchId!), '1'))
                .catch(error => console.error('Could not show the spare overlay', error));
            return;
        }
        void setInitData(initData).catch(async error => {
            if (initData.openRequest) await Neutralino.storage.setData(editorOpenResultKey(initData.openRequest), JSON.stringify({ error: errorDescription(error) })).catch(() => {});
            await showPopupError('Could not open layout', error, 'overlay');
        }).catch(error => console.error('Could not report layout opening failure', error));
    },
);
const initPoll = new WindowMessagePoll(async () => {
    if (initComplete) return;
    try {
        await initReceiver.pass();
        if (initReceiver.complete) { initComplete = true; initWakeBurst.stop(); clearInterval(initInterval); }
    } catch {} // wait until it is there
});
const initInterval = setInterval(() => { void initPoll.periodic(); }, 100);
const initWakeBurst = new InitializationWakeBurst(() => initComplete, () => { void initPoll.request(); });

let spareMissed = 0;
// A hidden spare closes itself once the main client stops listing it, including after a main crash.
const spareWatch = new URLSearchParams(location.search).get('spare') === '1' ? setInterval(() => {
    void Neutralino.storage.getData(SPARE_RECORD_KEY).then(record => {
        spareMissed = spareWanted(record, launchId!, Date.now()) ? 0 : spareMissed + 1;
        if (spareMissed >= 2) return closeOverlay(false);
    }).catch(() => {});
}, SPARE_HEARTBEAT_MS) : undefined;
