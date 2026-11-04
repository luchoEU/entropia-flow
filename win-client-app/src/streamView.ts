import { STORE_INIT, STORE_OCR, STORE_SCREENS, STORE_SETTINGS, STORE_STREAM } from "./const";
import { receiveUpdates, sendMessageToMain } from "./messages";
import { Mouse } from "./mouse";
import { screensChanged } from "./position";
import { streamChanged, settingsChanged, setInitData, ocrResult, setStandaloneMenu, closeOverlay, standaloneAccountChanged, updateLiveStatus } from "./render";
import { recordLayoutTiming, startLayoutTiming, stopLayoutTiming } from './layoutTiming';
import { interpolate } from "./utils";
import { readClientSettings } from "./clientSettings";
import { WindowData } from "./windows";
import { initMacMenu } from './macMenu';

Neutralino.init();
initMacMenu(false);
if (NL_OS === 'Darwin') Neutralino.events.on('windowClose', () => { void closeOverlay(true).catch(error => console.error('Could not close overlay', error)); });
const _intervalIds: ReturnType<typeof setInterval>[] = [];
Neutralino.events.on('ready', () => {
    void readClientSettings().then(settings => {
        const standalone = settings.operatingMode === 'standalone';
        setStandaloneMenu(standalone);
        if (standalone) startLayoutTiming('overlay');
    });
    _intervalIds.push(receiveUpdates(STORE_STREAM, 50, streamChanged, (read, gap) => {
        recordLayoutTiming('overlay.poll', read);
        recordLayoutTiming('overlay.poll-gap', gap);
    }));
    _intervalIds.push(receiveUpdates(STORE_SCREENS, 5000, screensChanged));
    _intervalIds.push(receiveUpdates(STORE_SETTINGS, 5000, settingsChanged));
    _intervalIds.push(receiveUpdates(STORE_OCR, 200, ocrResult));
    _intervalIds.push(receiveUpdates('standalone-account', 100, standaloneAccountChanged));
    _intervalIds.push(setInterval(updateLiveStatus, 200));
});
Mouse.init();

window.addEventListener('beforeunload', () => {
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
            setInitData(initData);
        }
    } catch {} // wait until it is there
}, 100);
