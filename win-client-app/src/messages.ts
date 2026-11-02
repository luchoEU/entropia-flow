// Storage is the durable queue; a relay signal wakes the Mac client immediately.

import { STORE_INIT, STORE_MESSAGE, STORE_VER } from "./const";
import { interpolate } from "./utils";
import { WindowWake } from './windowWake';

const windowWake = new WindowWake(async () => {
    try {
        const port = Number(await Neutralino.storage.getData('wsPort'));
        return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 16522;
    } catch { return 16522; }
}, url => new WebSocket(url));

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

let messageWrites: Promise<void> = Promise.resolve();
let messageSequence = 0;
function sendMessageToMain(type: string, payload: any, to: string = 'entropia-flow-client'): Promise<void> {
    const key = `${Date.now().toString().padStart(13, '0')}-${String(++messageSequence).padStart(10, '0')}-${Math.floor(Math.random() * 1000000)}`;
    const write = messageWrites.then(async () => {
        const prefix = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' && type === 'mac-menu-command' ? 'mac-command-' : 'message-';
        await Neutralino.storage.setData(prefix + key, JSON.stringify({ type, payload, to }));
        if (typeof NL_OS !== 'undefined' && NL_OS === 'Darwin') void windowWake.notify().catch(() => {});
    });
    messageWrites = write.catch(() => {});
    return write;
}

function sendOverviewRequest(id: string, pid: number, session?: string, originPid?: number): Promise<void> {
    if (typeof NL_OS === 'undefined' || NL_OS !== 'Darwin') return sendMessageToMain('overview-data', { id, pid, originPid });
    return Neutralino.storage.setData(`overview-request-${pid}`, JSON.stringify({ type: 'overview-data', payload: { id, pid, session, originPid, time: Date.now() }, to: 'entropia-flow-client' }));
}

function sendInitMessageToWindow(pid: number, payload?: any) {
    Neutralino.storage.setData(interpolate(STORE_INIT, pid.toString()), payload ? JSON.stringify(payload) : '');
}

function flushWindowMessages(): Promise<void> { return messageWrites; }

export {
    receiveUpdates,
    sendMessageToMain,
    sendOverviewRequest,
    sendInitMessageToWindow,
    flushWindowMessages
}
