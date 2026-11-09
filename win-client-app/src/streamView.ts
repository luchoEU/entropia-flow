import { showPopupError } from './popupDiagnostics';
import { STORE_INIT, STORE_OCR, STORE_SCREENS, STORE_SETTINGS, STORE_STREAM } from "./const";
import { receiveUpdates, sendMessageToMain, setOverlayDirectChannel, flushWindowMessages } from "./messages";
import { DirectOverlayChannel, readDirectRelayCredentials } from './directOverlayChannel';
import { Mouse } from "./mouse";
import { screensChanged } from "./position";
import { editorOpenResultKey } from './editorOpen';
import { streamChanged, settingsChanged, setInitData, ocrResult, setStandaloneMenu, setChooserLayout, closeOverlay, saveOverlayPosition, standaloneAccountChanged, updateLiveStatus } from "./render";
import { respondToOverlaySave } from './overlayLifecycle';
import { recordLayoutTiming, startLayoutTiming, stopLayoutTiming } from './layoutTiming';
import { interpolate } from "./utils";
import { readClientSettings } from "./clientSettings";
import { WindowData } from "./windows";
import { initMacMenu } from './macMenu';

Neutralino.init();
initMacMenu(false, undefined, undefined, () => closeOverlay(true));
if (NL_OS === 'Darwin') Neutralino.events.on('windowClose', () => { void closeOverlay(true).catch(error => console.error('Could not close overlay', error)); });
const _intervalIds: ReturnType<typeof setInterval>[] = [];
const directChannel = new DirectOverlayChannel(readDirectRelayCredentials, url => new WebSocket(url), snapshot => streamChanged(snapshot, 'direct'), () => crypto.randomUUID(), () => flushWindowMessages());
let savingForShutdown = false;
async function respondToSaveRequest(): Promise<void> {
    if (savingForShutdown) return;
    savingForShutdown = true;
    try {
        await respondToOverlaySave(String(NL_PID), {
            read: async key => { try { return await Neutralino.storage.getData(key); } catch { return undefined; } },
            write: (key, value) => Neutralino.storage.setData(key, value),
            remove: key => Neutralino.storage.setData(key, null!),
        }, saveOverlayPosition);
    } catch (error) { console.warn('Could not save overlay position', error); }
    finally { savingForShutdown = false; }
}
let closingForRole = false;
async function respondToRoleClose(): Promise<void> {
    if (closingForRole) return;
    const key = `overlay-role-close-${NL_PID}`;
    let token: string;
    try { token = await Neutralino.storage.getData(key); } catch { return; }
    if (!token || token.startsWith('done:')) return;
    closingForRole = true;
    try {
        await closeOverlay(false, async () => { await Neutralino.storage.setData(key, `done:${token}`); });
    } catch (error) { closingForRole = false; console.warn('Could not close overlay for role switch', error); }
}
Neutralino.events.on('ready', () => {
    setOverlayDirectChannel(directChannel);
    directChannel.start();
    void readClientSettings().then(settings => {
        const standalone = settings.operatingMode === 'standalone';
        setStandaloneMenu(standalone);
        setChooserLayout(settings.chooserLayoutId);
        if (standalone) startLayoutTiming('overlay');
    });
    _intervalIds.push(receiveUpdates(STORE_STREAM, 50, snapshot => streamChanged(snapshot, 'storage'), (read, gap) => {
        recordLayoutTiming('overlay.poll', read);
        recordLayoutTiming('overlay.poll-gap', gap);
    }, (version, snapshot) => directChannel.acceptsStorageSnapshot(version, snapshot), () => !directChannel.ready));
    _intervalIds.push(receiveUpdates(STORE_SCREENS, 5000, screensChanged));
    _intervalIds.push(receiveUpdates(STORE_SETTINGS, 5000, settingsChanged));
    _intervalIds.push(receiveUpdates(STORE_OCR, 200, ocrResult));
    _intervalIds.push(receiveUpdates('standalone-account', 100, standaloneAccountChanged));
    _intervalIds.push(setInterval(updateLiveStatus, 200));
    _intervalIds.push(setInterval(() => { void respondToSaveRequest(); void respondToRoleClose(); }, 250));
});
Mouse.init(() => { void saveOverlayPosition().catch(error => console.warn('Could not save overlay position', error)); });

window.addEventListener('beforeunload', () => {
    setOverlayDirectChannel(); directChannel.stop();
    stopLayoutTiming();
    _intervalIds.forEach(id => clearInterval(id));
});

const initKey = interpolate(STORE_INIT, NL_PID);
sendMessageToMain('identify', { pid: NL_PID, launchId: new URLSearchParams(location.search).get('launch') ?? undefined });
const initInterval = setInterval(async () => {
    try {
        const d = await Neutralino.storage.getData(initKey);
        await Neutralino.storage.setData(initKey, null!);
        console.log('Received init data:', d);
        clearInterval(initInterval);
        if (d.length > 0) {
            const initData: WindowData = JSON.parse(d);
            try { await setInitData(initData); }
            catch (error) {
                if (initData.openRequest) await Neutralino.storage.setData(editorOpenResultKey(initData.openRequest), JSON.stringify({ error: error instanceof Error ? error.message : String(error) })).catch(() => {});
                await showPopupError('Could not open layout', String(error), 'overlay');
            }
        }
    } catch {} // wait until it is there
}, 100);
