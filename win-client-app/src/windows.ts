import { STORE_WINDOW } from "./const";
import { sendInitMessageToWindow } from "./messages";
import { sendMessageToRelay } from "./socket";
import { interpolate } from "./utils";
import { readClientSettings, withInspectorEnabled, type ClientSettings } from "./clientSettings";

const usedLayouts: Record<number, string> = {};
let _gcIntervalId: ReturnType<typeof setInterval>;

function sendUsedLayouts() {
    sendMessageToRelay("used-layouts", Array.from(new Set(Object.values(usedLayouts))));
}

type WindowData = {
    layoutId: string;
    minimized: boolean;
    time: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

async function layoutChanged(pid: number, layoutId: string) {
    usedLayouts[pid] = layoutId;
    sendUsedLayouts();
}

async function openGameWindow(savedSettings?: ClientSettings) {
    const clientSettings = savedSettings ?? await readClientSettings();
    await Neutralino.window.create('/streamView.html', withInspectorEnabled({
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
    } as any, clientSettings)); // use any since the definition is wrong in center, x, y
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
    sendInitMessageToWindow(pid, initData);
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
                    delete usedLayouts[pid];
                    sendUsedLayouts();
                }
            }
        } catch {} // fails when there are no keys
    }, 60000);
}

export {
    openGameWindow,
    openSettingsWindow,
    openLastGameWindows,
    sendUsedLayouts,
    identifyWindow,
    layoutChanged,
    withInspectorEnabled,
    WindowData
}
