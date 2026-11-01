// use storage for communication since Neutralino.events.broadcast does not work

import { STORE_INIT, STORE_MESSAGE, STORE_VER } from "./const";
import { interpolate } from "./utils";

function receiveUpdates(key: string, interval: number, callback: (data: any) => void, timing?: (readMs: number, gapMs: number) => void): ReturnType<typeof setInterval> {
    let ver: string | null = null;
    let processing = false;
    let previousPoll: number | undefined;
    return setInterval(async () => {
        if (processing) return;
        const started = performance.now();
        const gap = previousPoll === undefined ? 0 : started - previousPoll;
        previousPoll = started;
        processing = true;
        try {
            const newVer = await Neutralino.storage.getData(interpolate(STORE_VER, key));
            if (ver !== newVer) {
                const data = await Neutralino.storage.getData(key);
                callback(JSON.parse(data));
                ver = newVer ?? null;
            }
        } catch {
            // fails when key doesn't exist yet
        }
        try { timing?.(performance.now() - started, gap); } catch { /* Diagnostics are optional. */ }
        processing = false;
    }, interval);
}

function sendMessageToMain(type: string, payload: any, to: string = 'entropia-flow-client'): Promise<void> {
    return Neutralino.storage.setData(interpolate(STORE_MESSAGE, Math.floor(Math.random() * 1000000).toString()), JSON.stringify({ type, payload, to }));
}

function sendInitMessageToWindow(pid: number, payload?: any) {
    Neutralino.storage.setData(interpolate(STORE_INIT, pid.toString()), payload ? JSON.stringify(payload) : '');
}

export {
    receiveUpdates,
    sendMessageToMain,
    sendInitMessageToWindow
}
