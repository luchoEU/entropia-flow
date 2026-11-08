// Storage is the durable queue; a relay signal wakes the Mac client immediately.

import { STORE_INIT, STORE_MESSAGE, STORE_VER } from "./const";
import { interpolate } from "./utils";
import { WindowWake } from './windowWake';
import { markItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';
import type { DirectOverlayChannel } from './directOverlayChannel';
import { isDirectOverlayCommand } from './directOverlayCommands';

let overlayDirectChannel: DirectOverlayChannel | undefined;
export function getOverlayDirectId(): string | undefined { return overlayDirectChannel?.visibilityId; }
export function getOverlayConnectionDiagnostic(): { step: string; failure?: string } { return overlayDirectChannel?.connectionDiagnostic ?? { step: 'channel-not-initialized', failure: 'channel-unavailable' }; }
function setOverlayDirectChannel(channel?: DirectOverlayChannel): void { overlayDirectChannel = channel; }

const windowWake = new WindowWake(async () => {
    try {
        const port = Number(await Neutralino.storage.getData('wsPort'));
        return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 16522;
    } catch { return 16522; }
}, url => new WebSocket(url));

function receiveUpdates(key: string, interval: number, callback: (data: any) => void, timing?: (readMs: number, gapMs: number) => void, accept?: (version: string | null, data: any) => boolean | Promise<boolean>, enabled?: () => boolean): ReturnType<typeof setInterval> {
    let ver: string | null = null;
    let processing = false;
    let previousPoll: number | undefined;
    return setInterval(async () => {
        if (processing || (enabled && !enabled())) return;
        const started = performance.now();
        const gap = previousPoll === undefined ? 0 : started - previousPoll;
        previousPoll = started;
        processing = true;
        try {
            const newVer = await Neutralino.storage.getData(interpolate(STORE_VER, key));
            if (ver !== newVer) {
                const data = await Neutralino.storage.getData(key);
                const parsed = JSON.parse(data);
                if ((!accept || await accept(newVer, parsed)) && (!enabled || enabled())) { callback(parsed); ver = newVer ?? null; }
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
    let write: Promise<void>;
    write = messageWrites.then(async () => {
        if (overlayDirectChannel?.transitioning) await overlayDirectChannel.waitForTransition();
        if (isDirectOverlayCommand(type, to)) {
            const direct = overlayDirectChannel?.send(type, payload, to);
            if (direct) { await direct; return; }
        }
        if (overlayDirectChannel?.outcomeUnknown) throw new Error('A previous direct command has an unknown outcome. Reconnect before making another change.');
        if (type === 'change-state') markItemActionTiming(payload?.timing, 'message-write-start');
        const prefix = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' && type === 'mac-menu-command' ? 'mac-command-' : 'message-';
        await Neutralino.storage.setData(prefix + key, JSON.stringify({ type, payload, to }));
        if (type === 'change-state') markItemActionTiming(payload?.timing, 'message-write-end');
        if (typeof NL_OS !== 'undefined' && NL_OS === 'Darwin') void windowWake.notify().catch(() => {});
        overlayDirectChannel?.resynchronizeAfter(write);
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
    setOverlayDirectChannel,
    sendMessageToMain,
    sendOverviewRequest,
    sendInitMessageToWindow,
    flushWindowMessages
}
