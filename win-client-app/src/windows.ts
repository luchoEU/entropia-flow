import { designSystemWindowOptions, designSystemWindowUrl, specificationWindowOptions } from './layoutWindowChrome';
import { STORE_WINDOW } from "./const";
import { sendInitMessageToWindow } from "./messages";
import { sendMessageToRelay } from "./socket";
import { interpolate } from "./utils";
import { readClientSettings, withInspectorEnabled, type ClientSettings } from "./clientSettings";
import { WindowLayoutRegistry } from './windowLayoutRegistry';
import { openMacEditorWindow, openOverlayWindow } from './clientPlatform';

const usedLayouts = new WindowLayoutRegistry(ids => sendMessageToRelay('used-layouts', ids));
let _gcIntervalId: ReturnType<typeof setInterval>;

function sendUsedLayouts() {
    usedLayouts.publish();
}

type WindowData = {
    layoutId: string;
    minimized: boolean;
    time: number;
    x: number;
    y: number;
    width: number;
    height: number;
    userSize?: { width: number; height: number };
}

async function layoutChanged(pid: number, layoutId: string) {
    usedLayouts.set(pid, layoutId);
}

function layoutClosed(pid: number) { usedLayouts.remove(pid); }

async function openGameWindow(savedSettings?: ClientSettings, layoutId?: string) {
    const clientSettings = savedSettings ?? await readClientSettings();
    if (layoutId) _initWindowData.push({ layoutId, minimized: false, time: Date.now(), x: 100, y: 100, width: 400, height: 250 });
    const options = withInspectorEnabled({
        title: 'Entropia Flow Client',
        icon: '/resources/img/appIcon.png',
        minWidth: 30,
        minHeight: 30,
        center: true,
        alwaysOnTop: true,
        transparent: true,
        borderless: true,
        hidden: false,
        exitProcessOnClose: true,
    } as any, clientSettings); // use any since the definition is wrong in center, x, y
    await openOverlayWindow(typeof NL_OS === 'undefined' ? '' : NL_OS, options, openMacEditorWindow,
        (url, windowOptions) => Neutralino.window.create(url, windowOptions));
}

async function openLayoutEditorWindow(id: string, requestId?: string) {
    const settings = await readClientSettings();
    const url = `/layoutEditor.html?id=${encodeURIComponent(id)}${requestId ? `&openRequest=${encodeURIComponent(requestId)}` : ''}`;
    const options = withInspectorEnabled(specificationWindowOptions as any, settings);
    if (typeof NL_OS !== 'undefined' && NL_OS === 'Darwin') await openMacEditorWindow(url, options);
    else await Neutralino.window.create(url, options);
}

async function openLayoutManagerWindow() {
    const settings = await readClientSettings();
    await Neutralino.window.create('/layoutManager.html', withInspectorEnabled({
        title: 'Layouts', icon: '/resources/img/appIcon.png', width: 700, height: 650,
        minWidth: 350, minHeight: 300, center: true, hidden: false, exitProcessOnClose: true,
    } as any, settings));
}

async function openDesignSystemsWindow(id?: string) {
    const settings = await readClientSettings();
    await Neutralino.window.create(designSystemWindowUrl(id), withInspectorEnabled(designSystemWindowOptions as any, settings));
}

async function openSettingsWindow() {
    const clientSettings = await readClientSettings();
    await Neutralino.window.create('/settings.html', withInspectorEnabled({
        title: 'Entropia Flow Client Settings',
        icon: '/resources/img/appIcon.png',
        width: 700,
        height: 470,
        minWidth: 200,
        minHeight: 100,
        center: true,
        hidden: false,
        exitProcessOnClose: true,
    } as any, clientSettings)); // use any since the definition is wrong in center, x, y
}

let _initWindowData: WindowData[] = [];
async function identifyWindow(pid: number) {
    const initData = _initWindowData.pop();
    usedLayouts.restore(pid, initData);
    await sendInitMessageToWindow(pid, initData);
}

async function openLastGameWindows() {
    // restore windows from last time
    const storeWindowKeyStart = interpolate(STORE_WINDOW, '');
    const [winKeys, clientSettings] = await Promise.all([
        Neutralino.storage.getKeys(),
        readClientSettings(),
    ]);
    _initWindowData = (await Promise.all(winKeys.filter(key => key.startsWith(storeWindowKeyStart))
        .map(async key => {
            const data = await Neutralino.storage.getData(key);
            await Neutralino.storage.setData(key, null!);
            const parsed: WindowData = JSON.parse(data);
            return parsed;
        })))
        .sort((a, b) => a.time - b.time);

    if (_initWindowData.length > 0) {
        _initWindowData = _initWindowData
            .filter(d => d.time > _initWindowData[0].time - 60000)  // open last 60 seconds, they send keep alive every 40 seconds
            .slice(-5);                                             // open up to 5, in case there was a problem in last run that opened too many windows
    }
    if (_initWindowData.length === 0) {
        openGameWindow(clientSettings);
    } else {
        _initWindowData.forEach(() => { void openGameWindow(clientSettings); });
    }

    // garbage collect old windows every 60 seconds
    _gcIntervalId = window.setInterval(async () => {
        try {
            const winKeys = await Neutralino.storage.getKeys();
            const windowKeys = winKeys.filter(key => key.startsWith(storeWindowKeyStart));
            for (const key of windowKeys) {
                const data = await Neutralino.storage.getData(key);
                const parsed: WindowData = JSON.parse(data);
                if (Date.now() - parsed.time > 60000) {
                    await Neutralino.storage.setData(key, null!);
                    const pid = parseInt(key.split('-')[1]);
                    usedLayouts.remove(pid);
                }
            }
        } catch {} // fails when there are no keys
    }, 60000);
}

export {
    openGameWindow,
    openLayoutEditorWindow,
    openLayoutManagerWindow,
    openDesignSystemsWindow,
    openSettingsWindow,
    openLastGameWindows,
    sendUsedLayouts,
    identifyWindow,
    layoutChanged,
    layoutClosed,
    withInspectorEnabled,
    WindowData
}
