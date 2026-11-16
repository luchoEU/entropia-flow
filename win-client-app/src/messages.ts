import { recordConversationDelivery } from './conversationDeliveryTiming';
// Storage is the durable queue; a relay signal wakes the Mac client immediately.

import { STORE_INIT, STORE_MESSAGE, STORE_VER } from "./const";
import { interpolate } from "./utils";
import { WindowWake } from './windowWake';
import { markItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';
import type { DirectOverlayChannel } from './directOverlayChannel';
import { compactIdentificationKey, isDirectOverlayCommand } from './directOverlayCommands';
import { readDefinitionSelectionFromStorage } from './clientSettings';

let overlayDirectChannel: DirectOverlayChannel | undefined;
export const WINDOW_STREAM_POLL_MS = 200;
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
let queuedMessages = 0;
let activeMessageType: string | undefined;
let activeMessageSequence: number | undefined;
let activeFocusDirectChannel: DirectOverlayChannel | undefined;
let pipelinedFocusCount = 0;
let messageDiagnosticCount = 0;
const diagnosticMessageCategories = new Set(['identify', 'layout-changed', 'change-state', 'dispatch', 'overlay-instance-request', 'overlay-geometry-request', 'overlay-role-request', 'overlay-focused', 'refined-markup-request']);
export const windowDiagnosticId = crypto.randomUUID();
export function windowMessageQueueState(): { lastEnqueued: number; active?: number; pending: number } { return { lastEnqueued: messageSequence, active: activeMessageSequence, pending: queuedMessages }; }
type MessageTimingEvent = 'target-queue-started' | 'target-transition-complete' | 'target-direct-send' | 'target-storage-write-start' | 'target-storage-write-complete' | 'target-send-failed';
function sendMessageToMain(type: string, payload: any, to: string = 'entropia-flow-client', timing?: (event: MessageTimingEvent) => void): Promise<void> {
    const mark = (event: MessageTimingEvent) => { try { timing?.(event); } catch { /* Optional diagnostics. */ } };
    const traceId = type === 'layout-changed' && typeof payload?.openingTraceId === 'string' && /^[a-f0-9-]{36}$/i.test(payload.openingTraceId) ? payload.openingTraceId : undefined;
    const requestId = type === 'refined-markup-request' && typeof payload?.requestId === 'string' && /^[a-f0-9-]{36}$/i.test(payload.requestId) ? payload.requestId : undefined;
    const queuedAt = performance.now(), pendingAhead = queuedMessages;
    const delivery = (event: string, details: { path?: 'direct' | 'storage'; count?: number; outcome?: string } = {}) => { if (type === 'layout-agent-message') recordConversationDelivery(payload, event, details); };
    delivery('sender-enqueued', { count: pendingAhead });
    const blockedBy = activeMessageType && diagnosticMessageCategories.has(activeMessageType) ? activeMessageType : activeMessageType ? 'other' : undefined;
    queuedMessages++;
    const sequence = ++messageSequence;
    const category = diagnosticMessageCategories.has(type) ? type : 'other';
    const stages: Record<string, number> = { enqueued: 0 };
    let phase = 'queued';
    const stage = (name: string) => { phase = name; stages[name] = Math.round(performance.now() - queuedAt); };
    const report = (state: string) => {
        if (messageDiagnosticCount++ >= 2048) return;
        try { void Neutralino.debug?.log?.(`Window message timing: ${JSON.stringify({ windowId: windowDiagnosticId, sequence, category, state, phase, elapsedMs: Math.round(performance.now() - queuedAt), pendingAhead, stages, ...(requestId ? { requestId } : {}) })}`).catch(() => {}); } catch { /* Diagnostics never affect messages. */ }
    };
    const diagnosticTimer = setTimeout(() => report('pending'), 5000);
    const key = `${Date.now().toString().padStart(13, '0')}-${String(sequence).padStart(10, '0')}-${Math.floor(Math.random() * 1000000)}`;
    // Once focus is on the ordered direct connection, further focus messages
    // and the role request can follow without waiting for acknowledgements.
    // Keep the normal queue barrier until both commands have settled.
    let earlyDirect: Promise<void> | undefined;
    const channel = overlayDirectChannel;
    if ((type === 'overlay-role-request' || type === 'overlay-focused') && to === 'entropia-flow-client' && pendingAhead === 1 + pipelinedFocusCount &&
        activeMessageType === 'overlay-focused' && channel && channel === activeFocusDirectChannel && !channel.transitioning && !channel.outcomeUnknown) {
        try { earlyDirect = channel.send(type, payload, to, () => stage('direct-pipelined')); }
        catch (error) { earlyDirect = Promise.reject(error); }
        if (earlyDirect && type === 'overlay-focused') pipelinedFocusCount++;
        if (earlyDirect) void earlyDirect.catch(() => {});
    }
    let write: Promise<void>;
    write = messageWrites.then(async () => {
        activeMessageType = type;
        activeMessageSequence = sequence;
        stage('queue-start'); delivery('sender-queue-start');
        if (traceId) {
            try { void Neutralino.debug?.log?.(`Layout target sender: ${JSON.stringify({ traceId, event: 'queue-started', waitMs: Math.round(performance.now() - queuedAt), pendingAhead, blockedBy })}`).catch(() => {}); } catch { /* Optional diagnostics. */ }
        }
        mark('target-queue-started');
        if (earlyDirect) { await earlyDirect; stage('acknowledged'); return; }
        if (overlayDirectChannel?.outcomeUnknown && overlayDirectChannel.waitForRecovery) {
            stage('recovery-wait');
            await overlayDirectChannel.waitForRecovery();
        }
        const beforeFence = overlayDirectChannel?.isBeforeTransitionFence?.(sequence) ?? false;
        const identifyFallback = type === 'identify' && to === 'entropia-flow-client' && !!overlayDirectChannel?.transitioning;
        if (overlayDirectChannel?.transitioning && !beforeFence && !identifyFallback) { stage('transition-wait'); delivery('sender-transition-wait'); overlayDirectChannel.noteTransitionWait?.(sequence, traceId); await overlayDirectChannel.waitForTransition(); }
        stage('transition-complete'); delivery('sender-transition-complete');
        mark('target-transition-complete');
        if (!beforeFence && !identifyFallback && isDirectOverlayCommand(type, to)) {
            const direct = overlayDirectChannel?.send(type, payload, to, () => { stage('direct-send'); delivery('sender-direct-send', { path: 'direct' }); mark('target-direct-send'); if (type === 'overlay-focused') activeFocusDirectChannel = overlayDirectChannel; });
            if (direct) { await direct; stage('acknowledged'); return; }
        }
        if (overlayDirectChannel?.outcomeUnknown) throw new Error('A previous direct command has an unknown outcome. Reconnect before making another change.');
        if (type === 'change-state') markItemActionTiming(payload?.timing, 'message-write-start');
        const prefix = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' && type === 'mac-menu-command' ? 'mac-command-' : 'message-';
        mark('target-storage-write-start');
        stage('storage-start'); delivery('sender-storage-start', { path: 'storage' });
        const storageKey = type === 'identify' && to === 'entropia-flow-client' ? compactIdentificationKey(prefix + key, sequence, payload?.pid, payload?.launchId) : prefix + key;
        await Neutralino.storage.setData(storageKey, JSON.stringify({ type, payload, to }));
        stage('storage-complete'); delivery('sender-storage-complete', { path: 'storage' });
        mark('target-storage-write-complete');
        if (type === 'change-state') markItemActionTiming(payload?.timing, 'message-write-end');
        if (typeof NL_OS !== 'undefined' && NL_OS === 'Darwin') {
            if (type === 'layout-agent-message') { delivery('sender-wake-requested', { path: 'storage' }); void windowWake.notify(outcome => delivery('sender-wake-result', { path: 'storage', outcome })).catch(() => {}); }
            else void windowWake.notify().catch(() => {});
        }
        overlayDirectChannel?.resynchronizeAfter(write);
    }).then(() => { stage('complete'); delivery('sender-complete'); report('complete'); }, error => { delivery('sender-failed', { outcome: 'failed' }); mark('target-send-failed'); report('failed'); throw error; }).finally(() => { clearTimeout(diagnosticTimer); queuedMessages--; if (activeMessageType === 'overlay-focused') { activeFocusDirectChannel = undefined; pipelinedFocusCount = 0; } activeMessageType = undefined; activeMessageSequence = undefined; });
    messageWrites = write.catch(() => {});
    return write;
}

/** Persist a close for the main client without waiting for its response. */
async function sendStoredOverlayClose(message: unknown): Promise<void> {
    const key = `message-${Date.now().toString().padStart(13, '0')}-${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    await Neutralino.storage.setData(key, JSON.stringify(message));
    if (typeof NL_OS !== 'undefined' && NL_OS === 'Darwin') void windowWake.notify().catch(() => {});
}

function sendOverviewRequest(id: string, pid: number, session?: string, originPid?: number): Promise<void> {
    if (typeof NL_OS === 'undefined' || NL_OS !== 'Darwin') return sendMessageToMain('overview-data', { id, pid, originPid });
    return Neutralino.storage.setData(`overview-request-${pid}`, JSON.stringify({ type: 'overview-data', payload: { id, pid, session, originPid, time: Date.now() }, to: 'entropia-flow-client' }));
}

/** A self-contained, read-only comparison launch does not depend on stream delivery order. */
async function sendComparisonOpen(payload: { id: string; requestId: string; [key: string]: unknown }): Promise<void> {
    const direct = overlayDirectChannel?.sendIndependentComparison?.(payload);
    if (direct) return direct;
    await Neutralino.storage.setData(`message-c-${payload.requestId}`, JSON.stringify({ type: 'open-layout-diff', payload, to: 'entropia-flow-client' }));
    if (typeof NL_OS !== 'undefined' && NL_OS === 'Darwin') void windowWake.notify().catch(() => {});
}

/** An explicit Definition target is independent; storage fallback keeps the usual queue. */
async function sendDefinitionOpen(payload: { id: string; requestId: string; [key: string]: unknown }): Promise<void> {
    const channel = overlayDirectChannel;
    const direct = channel?.sendIndependentDefinition?.(payload);
    if (direct) {
        void readDefinitionSelectionFromStorage().then(choice => { if (choice !== undefined) channel?.sendOriginDefinitionChoice?.(payload.requestId, choice); }).catch(() => {});
        return direct;
    }
    return sendMessageToMain('edit-layout', payload, 'entropia-flow-client');
}

function sendInitMessageToWindow(pid: number, payload?: any): Promise<void> {
    return Neutralino.storage.setData(interpolate(STORE_INIT, pid.toString()), payload ? JSON.stringify(payload) : '');
}

function flushWindowMessages(): Promise<void> { return messageWrites; }

export {
    receiveUpdates,
    setOverlayDirectChannel,
    sendMessageToMain,
    sendStoredOverlayClose,
    sendComparisonOpen,
    sendDefinitionOpen,
    sendOverviewRequest,
    sendInitMessageToWindow,
    flushWindowMessages
}
