import { isDirectOverlayCommand } from './directOverlayCommands';
import { clientDataPaths } from './clientDataPaths';
import { markDirectTransportTiming, type ItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';

type DirectEnvelope = { type: string; from?: string; data?: any };
type DirectSocket = Pick<WebSocket, 'readyState' | 'send' | 'close' | 'onopen' | 'onmessage' | 'onclose' | 'onerror'> & { readonly bufferedAmount?: number };
type Snapshot = { epoch: string; sequence: number; snapshot: unknown; unchanged?: true };
export class UnknownDirectOutcome extends Error {}
export class DirectUnavailable extends Error {}

/** Allow only fixed, non-sensitive messages from known command failures. */
export function directCommandError(error: unknown): string {
    const message = error instanceof Error ? error.message : '';
    const known = new Set(['Standalone stream is unavailable', 'Overlay state is unavailable', 'Layout is unavailable', 'The relay is disconnected', 'The main-client session has been superseded', 'Invalid layout state']);
    if (known.has(message)) return `${message}. Try again or restart the client.`;
    const kind = error instanceof TypeError ? 'A type error' : error instanceof RangeError ? 'A range error' : 'An unexpected error';
    return `${kind} prevented the client from applying the change. Try again or restart the client.`;
}

/** Write classifications and known safe exception messages without user data. */
export type RefinedFailureDetails = { phase: 'queued' | 'delivery' | 'direct-send' | 'storage-write' | 'acknowledgement' | 'backend-validation' | 'backend' | 'unknown'; reason: 'delivery-failed' | 'invalid-markup' | 'markup-unavailable' | 'invalid-material' | 'backend-unavailable' | 'acknowledgement-timeout' | 'backend-failed' | 'unexpected'; outcome: 'rejected' | 'unknown'; requestId?: string; elapsedMs?: number };
export async function saveRefinedFailure(stage: 'value' | 'markup', error: unknown, details?: RefinedFailureDetails): Promise<string> {
    try {
        const paths = await clientDataPaths();
        const sep = paths.base.includes('\\') ? '\\' : '/';
        const fs = Neutralino.filesystem as any;
        const base = paths.base;
        const dir = paths.diagnostics;
        for (const path of [base, dir]) {
            try { await fs.createDirectory(path); }
            catch (error) { const stat = await fs.getStats(path).catch(() => null); if (!stat || stat.isDirectory !== true) throw error; }
        }
        const path = `${dir}${sep}refined-calculator.json`;
        const category = error instanceof TypeError ? 'type' : error instanceof RangeError ? 'range' : 'unexpected';
        const safeMessages = new Set(['The direct command outcome is unknown.', 'A previous direct command has an unknown outcome. Reconnect before making another change.', 'The direct command failed.', 'The backend did not confirm the markup change.', 'Enter a valid markup', 'Backend markup is unavailable or has changed; refresh and retry', 'Invalid material or markup unit', 'Backend is unavailable', 'Backend is not connected', 'Standalone stream is unavailable', 'Overlay state is unavailable', 'Layout is unavailable', 'The relay is disconnected', 'The main-client session has been superseded', 'Invalid layout state']);
        const message = error instanceof Error ? error.message : '';
        const exceptionMessage = safeMessages.has(message) ? message : '[redacted]';
        const safeDetails = details ? { phase: details.phase, reason: details.reason, outcome: details.outcome, ...(details.requestId && /^[a-f0-9-]{36}$/i.test(details.requestId) ? { requestId: details.requestId } : {}), ...(Number.isFinite(details.elapsedMs) && details.elapsedMs! >= 0 ? { elapsedMs: Math.round(details.elapsedMs!) } : {}) } : { phase: 'unknown', reason: 'unexpected', outcome: 'unknown' };
        await fs.writeFile(path, JSON.stringify({ timestamp: new Date().toISOString(), stage, category, exceptionMessage, ...safeDetails }, null, 2));
        return `Diagnostic saved: ${path}`;
    } catch { return 'Diagnostic could not be saved.'; }
}

/** Main-client endpoint; a single session owns ordered full snapshots and command IDs. */
export class DirectRelayMain {
    private socket?: DirectSocket;
    private controlSocket?: DirectSocket;
    private controlAuthenticated = false;
    private controlKey?: string;
    private controlCredentials?: { port: number; token: string };
    private controlRetry?: ReturnType<typeof setTimeout>;
    private authenticated = false;
    private stopped = true;
    private generation = 0;
    private retry?: ReturnType<typeof setTimeout>;
    private connecting = false;
    private readonly subscribers = new Set<string>();
    private readonly idlePrepared = new Set<string>();
    private readonly pendingSubscriptions = new Map<string, { subscriptionId: string; started: number }>();
    private readonly compactRepeatSubscribers = new Set<string>();
    private readonly activatedNeedingSnapshot = new Set<string>();
    private subscriptionReports = 0;
    private readonly commands = new Map<string, Promise<{ id: string; ok: boolean; error?: string; unknown?: boolean }>>();
    private readonly inflight = new Set<Promise<unknown>>();
    private readonly saveRequests = new Map<string, { pending: Set<string>; finish(): void }>();
    private readonly savePids = new Map<string, string>();
    private readonly definitionChoices = new Map<string, { from: string; finish(choice?: string): void }>();
    private readonly originChoices = new Map<string, { from: string; finish(choice?: string): void }>();
    private readonly initializationOffers = new Map<string, { from: string; finish(confirmed: boolean): void }>();
    private readonly epoch = crypto.randomUUID();
    private serializedRepeat?: { source: unknown; prefix: string };
    private snapshotCacheSupported = false;
    private catalogCheckSupported = false;
    private catalogCheckReported = false;
    private readonly catalogChecks = new Map<string, (present?: boolean) => void>();
    private relaySnapshotCache?: { source: unknown; key: string; ready: boolean };
    private snapshotCacheReported = false;
    private preparedSuppressionReported = false;

    constructor(
        private readonly credentials: () => Promise<{ port: number; token: string }>,
        private readonly open: (url: string) => DirectSocket,
        private readonly snapshot: () => { sequence: number; snapshot: unknown },
        private readonly execute: (type: string, payload: unknown, destination: string, id: string, originChoice?: Promise<string | undefined>) => Promise<void>,
        private readonly prepare: (mark?: (stage: string) => void) => Promise<void> = async () => {},
        private readonly reportFailure: (type: string, payload: unknown, error: unknown) => Promise<string | undefined> = async () => undefined,
        private readonly identifyLaunch: (pid: number, launchId: string) => Promise<void> = async () => {},
    ) {}

    start(): void { if (!this.stopped) return; this.stopped = false; ++this.generation; void this.connect(); }
    get epochId(): string { return this.epoch; }
    get ready(): boolean { return this.authenticated && this.socket?.readyState === 1; }
    catalogContains(layoutId: string, timeoutMs = 250): Promise<boolean | undefined> {
        if (!this.ready || !this.catalogCheckSupported || typeof layoutId !== 'string' || !layoutId || layoutId.length > 1024 || this.catalogChecks.size >= 64) return Promise.resolve(undefined);
        const id = crypto.randomUUID();
        return new Promise(resolve => {
            const finish = (present?: boolean) => { clearTimeout(timer); this.catalogChecks.delete(id); resolve(present); };
            const timer = setTimeout(() => finish(), timeoutMs);
            this.catalogChecks.set(id, finish);
            try { this.socket!.send(JSON.stringify({ type: 'catalog-check', to: 'relay', data: { id, layoutId } })); }
            catch { finish(); this.socket?.close(); }
        });
    }
    private cancelCatalogChecks(): void { for (const finish of this.catalogChecks.values()) finish(); }
    hasReadyOverlay(pid: number): boolean {
        return this.ready && [...this.savePids].some(([id, saved]) => saved === String(pid) && this.subscribers.has(id));
    }
    announceAvailable(): void { this.send('*overlays', 'main-available', {}); }
    wakeOverlayStorage(): void { this.send('*overlays', 'overlay-storage-wake', {}); }
    wakeOverlayStorageFor(pid: number): void {
        if (!Number.isSafeInteger(pid) || pid <= 0) return;
        for (const [id, saved] of this.savePids) if (saved === String(pid)) this.send(id, 'overlay-storage-wake', {});
    }
    /** Storage is committed before this optional direct copy is sent. */
    sendPreparedInitialization(pid: number, value: string): void {
        if (!this.ready || !Number.isSafeInteger(pid) || pid <= 0 || typeof value !== 'string') return;
        for (const [id, saved] of this.savePids) if (saved === String(pid) && this.subscribers.has(id)) this.send(id, 'overlay-initialization', { value });
    }
    offerPreparedInitialization(pid: number, token: string, value: string, timeoutMs = 250): { acknowledged: Promise<boolean>; settle(): void } | undefined {
        if (!this.ready || !Number.isSafeInteger(pid) || pid <= 0 || !/^[a-f0-9-]{36}$/i.test(token) || typeof value !== 'string' || this.initializationOffers.has(token) || this.initializationOffers.size >= 128) return undefined;
        const from = [...this.savePids].find(([id, saved]) => saved === String(pid) && this.subscribers.has(id))?.[0];
        if (!from) return undefined;
        let finish!: (confirmed: boolean) => void;
        const acknowledged = new Promise<boolean>(resolve => {
            const timer = setTimeout(() => finish(false), timeoutMs);
            finish = confirmed => { clearTimeout(timer); this.initializationOffers.delete(token); resolve(confirmed); };
            this.initializationOffers.set(token, { from, finish });
        });
        try {
            const started = performance.now(), sentAt = Date.now();
            const wire = JSON.stringify({ type: 'overlay-initialization-offer', to: from, data: { token, value, sentAt } });
            const serializationMs = Math.round(performance.now() - started);
            const selected = this.controlAuthenticated && this.controlSocket?.readyState === 1 ? this.controlSocket : this.socket!;
            const bufferedBytes = selected.bufferedAmount;
            try { selected.send(wire); }
            catch (error) { if (selected === this.socket) throw error; selected.close(); this.socket!.send(wire); }
            try { void Neutralino.debug?.log?.(`Definition offer sent: ${JSON.stringify({ serializationMs, channel: selected === this.socket ? 'main' : 'control', payloadCharacters: value.length, ...(Number.isFinite(bufferedBytes) ? { bufferedBytes } : {}) })}`).catch(() => {}); } catch { /* Diagnostics are optional. */ }
        }
        catch { finish(false); this.socket?.close(); return undefined; }
        return { acknowledged, settle: () => this.sendInitializationSettled(from, token) };
    }
    private sendInitializationSettled(to: string, token: string): void {
        const control = this.controlAuthenticated && this.controlSocket?.readyState === 1 ? this.controlSocket : undefined;
        if (control) try { control.send(JSON.stringify({ type: 'overlay-initialization-settled', to, data: { token } })); return; } catch { control.close(); }
        this.send(to, 'overlay-initialization-settled', { token });
    }
    requestPreparedDefinitionChoice(pid: number, token: string, timeoutMs = 500): Promise<string | undefined> | undefined {
        if (!this.ready || !Number.isSafeInteger(pid) || pid <= 0 || !/^[a-f0-9-]{36}$/i.test(token) || this.definitionChoices.has(token) || this.definitionChoices.size >= 128) return undefined;
        const from = [...this.savePids].find(([id, saved]) => saved === String(pid) && this.subscribers.has(id))?.[0];
        if (!from) return undefined;
        return new Promise(resolve => {
            const timer = setTimeout(() => finish(), timeoutMs);
            const finish = (choice?: string) => { clearTimeout(timer); this.definitionChoices.delete(token); resolve(choice); };
            this.definitionChoices.set(token, { from, finish });
            this.send(from, 'overlay-definition-choice-request', { token });
        });
    }
    private cancelDefinitionChoices(from?: string): void {
        for (const request of this.definitionChoices.values()) if (!from || request.from === from) request.finish();
        for (const request of this.originChoices.values()) if (!from || request.from === from) request.finish();
        for (const request of this.initializationOffers.values()) if (!from || request.from === from) request.finish(false);
    }
    requestDirectOverlaySaves(pids: string[], token: string, timeoutMs = 200): Promise<string[]> | undefined {
        if (!this.ready || !/^[a-f0-9-]{36}$/i.test(token) || this.saveRequests.has(token)) return undefined;
        if (pids.some(pid => !/^[1-9]\d*$/.test(pid))) return undefined;
        const pending = new Set(pids);
        if (!pending.size) return Promise.resolve([]);
        return new Promise(resolve => {
            let timer: ReturnType<typeof setTimeout>;
            const finish = () => {
                const current = this.saveRequests.get(token);
                if (!current || current.pending !== pending) return;
                this.saveRequests.delete(token); clearTimeout(timer); resolve([...pending]);
            };
            this.saveRequests.set(token, { pending, finish });
            timer = setTimeout(finish, timeoutMs);
            this.send('*overlays', 'overlay-save-request', { token, pids: [...pending] });
        });
    }
    private cancelSaveRequests(): void { for (const request of this.saveRequests.values()) request.finish(); }

    suspend(): void { this.cancelDefinitionChoices(); this.subscribers.clear(); this.idlePrepared.clear(); this.pendingSubscriptions.clear(); this.send('*overlays', 'direct-unavailable', {}); }
    stop(): void { this.cancelSaveRequests(); this.cancelDefinitionChoices(); this.cancelCatalogChecks(); this.catalogCheckSupported = false; this.savePids.clear(); this.stopped = true; ++this.generation; this.authenticated = false; this.snapshotCacheSupported = false; this.relaySnapshotCache = undefined; this.closeControl(); if (this.retry) clearTimeout(this.retry); this.retry = undefined; this.socket?.close(); this.socket = undefined; this.subscribers.clear(); this.idlePrepared.clear(); this.pendingSubscriptions.clear(); }
    private closeControl(): void {
        if (this.controlRetry) clearTimeout(this.controlRetry);
        this.controlRetry = undefined; this.controlKey = undefined; this.controlCredentials = undefined; this.controlAuthenticated = false;
        const socket = this.controlSocket; this.controlSocket = undefined; socket?.close();
    }
    private connectControl(): void {
        if (!this.ready || this.controlSocket || !this.controlKey || !this.controlCredentials) return;
        const { port, token } = this.controlCredentials, key = this.controlKey;
        const retry = () => { if (this.ready && this.controlKey === key && !this.controlRetry) this.controlRetry = setTimeout(() => { this.controlRetry = undefined; this.connectControl(); }, 1000); };
        try {
            const control = this.open(`ws://127.0.0.1:${port}/overlay`);
            this.controlSocket = control;
            control.onopen = () => { if (this.controlSocket === control) try { control.send(JSON.stringify({ type: 'auth', token, clientId: 'main-control', controlKey: key })); } catch { control.close(); } };
            control.onmessage = event => {
                if (this.controlSocket !== control) return;
                try { const message = JSON.parse(String(event.data)); if (message?.type === 'authenticated' && message.clientId === 'main-control') this.controlAuthenticated = true; } catch { /* Ignore malformed control responses. */ }
            };
            control.onclose = () => { if (this.controlSocket === control) { this.controlSocket = undefined; this.controlAuthenticated = false; retry(); } };
            control.onerror = () => control.close();
        } catch { retry(); }
    }
    private schedule(): void { if (!this.stopped && !this.retry) this.retry = setTimeout(() => { this.retry = undefined; void this.connect(); }, 1000); }
    private async connect(): Promise<void> {
        if (this.stopped || this.connecting || this.socket) return;
        this.connecting = true;
        const generation = this.generation;
        try {
            const { port, token } = await this.credentials();
            if (this.stopped || generation !== this.generation) return;
            const socket = this.open(`ws://127.0.0.1:${port}/overlay`);
            this.socket = socket;
            this.controlCredentials = { port, token };
            socket.onopen = () => { if (this.socket === socket) { try { socket.send(JSON.stringify({ type: 'auth', token, clientId: 'main' })); } catch { socket.close(); } } };
            socket.onmessage = event => { if (this.socket === socket) void this.receive(event.data); };
            socket.onclose = () => { if (this.socket === socket) { this.socket = undefined; this.authenticated = false; this.snapshotCacheSupported = false; this.catalogCheckSupported = false; this.cancelCatalogChecks(); this.relaySnapshotCache = undefined; this.closeControl(); this.subscribers.clear(); this.compactRepeatSubscribers.clear(); this.activatedNeedingSnapshot.clear(); this.idlePrepared.clear(); this.pendingSubscriptions.clear(); this.savePids.clear(); this.cancelSaveRequests(); this.cancelDefinitionChoices(); this.schedule(); } };
            socket.onerror = () => { if (this.socket === socket) socket.close(); };
        } catch { this.schedule(); }
        finally { this.connecting = false; if (!this.stopped && generation !== this.generation && !this.socket) this.schedule(); }
    }
    private send(to: string, type: string, data: unknown): void {
        if (!this.authenticated || this.socket?.readyState !== 1) return;
        try { this.socket.send(JSON.stringify({ type, to, data })); } catch { this.socket.close(); }
    }
    private subscriptionTiming(subscriptionId: string, started: number, stage: string): void {
        if (this.subscriptionReports++ >= 4096) return;
        try { void Neutralino.debug?.log?.(`Main subscription timing: ${JSON.stringify({ subscriptionId, stage, elapsedMs: Math.round(performance.now() - started) })}`).catch(() => {}); } catch { /* Diagnostics are optional. */ }
    }
    stamp(sequence: number, snapshot: any): Snapshot {
        const content = { ...snapshot };
        delete content.__directEpoch; delete content.__directSequence;
        return { epoch: this.epoch, sequence, snapshot: { ...content, __directEpoch: this.epoch, __directSequence: sequence } };
    }
    private current(): Snapshot { const value = this.snapshot(); return this.stamp(value.sequence, value.snapshot); }
    publish(sequence: number, snapshot: unknown, timing?: ItemActionTiming, unchanged = false): Snapshot & { serializedSnapshot: string } {
        const trace = timing && /^[a-f0-9-]{36}$/i.test(timing.id) && /^[a-f0-9-]{36}$/i.test(timing.origin) && Number.isFinite(timing.startedAt) ? timing : undefined;
        const prepared = performance.now();
        const data = { ...this.stamp(sequence, snapshot), ...(unchanged ? { unchanged: true as const } : {}) };
        markDirectTransportTiming(trace, 'main', 'snapshot-prepare', performance.now() - prepared);
        const start = performance.now();
        const previous = unchanged && this.serializedRepeat?.source === snapshot ? this.serializedRepeat : undefined;
        const serializedSnapshot = previous ? `${previous.prefix}${sequence}}` : JSON.stringify(data.snapshot);
        if (!previous) {
            const suffix = `,"__directSequence":${sequence}}`;
            this.serializedRepeat = serializedSnapshot.endsWith(suffix)
                ? { source: snapshot, prefix: serializedSnapshot.slice(0, -suffix.length) + ',"__directSequence":' }
                : undefined;
        }
        if (!unchanged || this.relaySnapshotCache?.source !== snapshot) this.relaySnapshotCache = undefined;
        const shared = `{"epoch":${JSON.stringify(data.epoch)},"sequence":${sequence}${unchanged ? ',"unchanged":true' : ''},"snapshot":${serializedSnapshot}`;
        markDirectTransportTiming(trace, 'main', 'relay-serialize', performance.now() - start);
        if (this.authenticated && this.socket?.readyState === 1 && this.subscribers.size) {
            const eligible = [...this.subscribers].filter(id => !previous || !!trace || !this.idlePrepared.has(id));
            const compact = previous && !trace ? eligible.filter(id => this.compactRepeatSubscribers.has(id) && !this.activatedNeedingSnapshot.has(id)) : [];
            const compactSet = new Set(compact);
            const targets = compact.length ? eligible.filter(id => !compactSet.has(id)) : eligible;
            for (let i = 0; i < compact.length; i += 1024) try {
                this.socket.send(JSON.stringify({ type: 'stream-repeat', targets: compact.slice(i, i + 1024), data: { epoch: this.epoch, sequence } }));
            } catch { this.socket.close(); break; }
            if (!this.preparedSuppressionReported && eligible.length < this.subscribers.size) {
                this.preparedSuppressionReported = true;
                try { void Neutralino.debug?.log?.('Unassigned prepared-window repeats suppressed').catch(() => {}); } catch { /* Diagnostics are optional. */ }
            }
            if (this.snapshotCacheSupported && unchanged && this.serializedRepeat?.source === snapshot && !this.relaySnapshotCache) this.relaySnapshotCache = { source: snapshot, key: crypto.randomUUID(), ready: false };
            const cached = this.relaySnapshotCache;
            for (let i = 0; i < targets.length; i += 1024) {
                try {
                    const diagnostics = trace ? { id: trace.id } : undefined;
                    const selected = JSON.stringify(targets.slice(i, i + 1024));
                    const wire = cached?.ready && !diagnostics
                        ? JSON.stringify({ type: 'stream-snapshot-cache', targets: targets.slice(i, i + 1024), data: { key: cached.key, epoch: this.epoch, sequence } })
                        : `{"type":"stream-snapshot","targets":${selected}${cached && !diagnostics ? `,"cacheKey":${JSON.stringify(cached.key)}` : ''},"data":${shared}}${diagnostics ? `,"diagnostics":${JSON.stringify(diagnostics)}` : ''}}`;
                    if (trace) {
                        const sizeStart = performance.now();
                        const bytes = new TextEncoder().encode(wire).byteLength;
                        markDirectTransportTiming(trace, 'main', 'size-measure', performance.now() - sizeStart, { bytes });
                    }
                    const sent = performance.now(), at = Date.now();
                    this.socket.send(wire);
                    for (const id of targets.slice(i, i + 1024)) this.activatedNeedingSnapshot.delete(id);
                    markDirectTransportTiming(trace, 'main', 'relay-send', performance.now() - sent, { at });
                }
                catch { this.socket.close(); break; }
            }
        }
        if (this.usable(snapshot) && this.pendingSubscriptions.size && this.authenticated && this.socket?.readyState === 1) {
            try {
                // All pending subscribers receive the same snapshot. Avoid repeatedly
                // serializing a potentially large graph on the main WebKit thread.
                for (const [id, { subscriptionId, started }] of this.pendingSubscriptions) {
                    this.pendingSubscriptions.delete(id); this.subscribers.add(id);
                    this.subscriptionTiming(subscriptionId, started, 'snapshot-available');
                    this.socket.send(`{"type":"stream-snapshot","to":${JSON.stringify(id)},"data":${shared},"subscriptionId":${JSON.stringify(subscriptionId)}}}`);
                    this.subscriptionTiming(subscriptionId, started, 'snapshot-sent');
                }
            } catch { this.socket.close(); }
        }
        return { ...data, serializedSnapshot };
    }
    private usable(snapshot: unknown): boolean {
        const layouts = (snapshot as any)?.layouts;
        return !!layouts && typeof layouts === 'object' && !Array.isArray(layouts);
    }
    private async receive(raw: unknown): Promise<void> {
        let message: DirectEnvelope;
        try { message = JSON.parse(String(raw)); } catch { return; }
        if (message.type === 'authenticated' && (message as any).clientId === 'main') { this.authenticated = true; this.snapshotCacheSupported = (message as any).snapshotCache === '1'; this.catalogCheckSupported = (message as any).catalogCheck === '1'; this.relaySnapshotCache = undefined; const key = (message as any).controlKey; if (typeof key === 'string' && /^[a-f0-9]{64}$/i.test(key)) { this.controlKey = key; this.connectControl(); } return; }
        if (this.authenticated && message.from === 'relay' && message.type === 'catalog-check-result') {
            const { id, present } = message.data ?? {};
            if (typeof id === 'string' && typeof present === 'boolean') {
                const finish = this.catalogChecks.get(id);
                if (finish && present && !this.catalogCheckReported) {
                    this.catalogCheckReported = true;
                    try { void Neutralino.debug?.log?.('Relay catalog check confirmed').catch(() => {}); } catch { /* Diagnostics are optional. */ }
                }
                finish?.(present);
            }
            return;
        }
        if (this.authenticated && message.from === 'relay' && message.type === 'snapshot-cache-ready') {
            if (this.relaySnapshotCache && message.data?.key === this.relaySnapshotCache.key) {
                this.relaySnapshotCache.ready = true;
                if (!this.snapshotCacheReported) {
                    this.snapshotCacheReported = true;
                    try { void Neutralino.debug?.log?.('Relay snapshot cache confirmed').catch(() => {}); } catch { /* Diagnostics are optional. */ }
                }
            }
            return;
        }
        const from = message.from;
        if (!this.authenticated || typeof from !== 'string' || !/^overlay-[a-f0-9-]{36}$/i.test(from)) return;
        if (message.type === 'overlay-disconnected') { this.subscribers.delete(from); this.compactRepeatSubscribers.delete(from); this.activatedNeedingSnapshot.delete(from); this.idlePrepared.delete(from); this.pendingSubscriptions.delete(from); this.savePids.delete(from); this.cancelDefinitionChoices(from); return; }
        if (message.type === 'overlay-activated') { this.idlePrepared.delete(from); this.activatedNeedingSnapshot.add(from); return; }
        if (message.type === 'overlay-definition-choice') {
            const { token, choice } = message.data ?? {};
            const request = typeof token === 'string' ? this.definitionChoices.get(token) : undefined;
            if (request?.from === from && typeof choice === 'string' && choice.length <= 1024) request.finish(choice);
            return;
        }
        if (message.type === 'overlay-origin-definition-choice') {
            const { requestId, choice } = message.data ?? {};
            const request = typeof requestId === 'string' ? this.originChoices.get(`${from}:${requestId}`) : undefined;
            if (request && typeof choice === 'string' && choice.length <= 1024) request.finish(choice);
            return;
        }
        if (message.type === 'overlay-initialization-ack') {
            const { token } = message.data ?? {};
            const offer = typeof token === 'string' ? this.initializationOffers.get(token) : undefined;
            if (offer?.from === from) offer.finish(true);
            return;
        }
        if (message.type === 'overlay-save-pid') {
            const { pid, launchId } = message.data ?? {};
            if (typeof pid === 'string' && /^[1-9]\d*$/.test(pid) && Number.isSafeInteger(Number(pid))) {
                this.savePids.set(from, pid);
                if (typeof launchId === 'string' && /^[a-f0-9-]{36}$/i.test(launchId)) void this.identifyLaunch(Number(pid), launchId).catch(() => {});
            }
            return;
        }
        if (message.type === 'overlay-save-ack') {
            const { token, pid } = message.data ?? {};
            if (typeof token !== 'string' || typeof pid !== 'string' || this.savePids.get(from) !== pid) return;
            const request = this.saveRequests.get(token);
            if (!request || !request.pending.delete(pid)) return;
            if (!request.pending.size) request.finish();
            return;
        }
        if (message.type === 'stream-subscribe') {
            const subscriptionId = message.data?.subscriptionId;
            if (typeof subscriptionId !== 'string' || !/^[a-f0-9-]{36}$/i.test(subscriptionId)) return;
            if (message.data?.compactRepeats === true) this.compactRepeatSubscribers.add(from); else this.compactRepeatSubscribers.delete(from);
            if (message.data?.prepared === true) this.idlePrepared.add(from); else this.idlePrepared.delete(from);
            const socket = this.socket;
            const started = performance.now();
            let phase = 'prepare';
            this.subscriptionTiming(subscriptionId, started, 'received');
            const timer = setTimeout(() => this.subscriptionTiming(subscriptionId, started, `pending-${phase}`), 5000);
            try { await this.prepare(stage => { phase = stage; this.subscriptionTiming(subscriptionId, started, stage); }); this.subscriptionTiming(subscriptionId, started, 'prepare-complete'); phase = 'inflight'; await Promise.all([...this.inflight]); this.subscriptionTiming(subscriptionId, started, 'inflight-complete'); }
            catch (error) {
                this.subscriptionTiming(subscriptionId, started, 'failed');
                if (this.socket === socket && error instanceof DirectUnavailable) this.send(from, 'direct-unavailable', {});
                else if (this.socket === socket) socket?.close();
                return;
            } finally { clearTimeout(timer); }
            if (!this.authenticated || this.socket !== socket) return;
            const current = this.current();
            if (!this.usable(current.snapshot)) { this.subscriptionTiming(subscriptionId, started, 'snapshot-pending'); this.pendingSubscriptions.set(from, { subscriptionId, started }); return; }
            this.subscriptionTiming(subscriptionId, started, 'snapshot-available');
            this.subscribers.add(from); this.send(from, 'stream-snapshot', { ...current, subscriptionId }); this.subscriptionTiming(subscriptionId, started, 'snapshot-sent'); return;
        }
        if (message.type !== 'overlay-command') return;
        const { id, type, payload, to } = message.data ?? {};
        if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || !isDirectOverlayCommand(type, to)) return;
        const commandKey = `${from}:${id}`;
        let result = this.commands.get(commandKey);
        if (!result) {
            if (this.commands.size >= 10000) { this.send(from, 'overlay-command-result', { id, ok: false, error: 'The direct command session is full.' }); return; }
            const requestId = (payload as any)?.requestId;
            const choiceKey = `${from}:${requestId}`;
            const originChoice = type === 'edit-layout' && to === 'entropia-flow-client' && typeof requestId === 'string' && /^[a-f0-9-]{36}$/i.test(requestId) && !this.originChoices.has(choiceKey) && this.originChoices.size < 128
                ? new Promise<string | undefined>(resolve => {
                    const timer = setTimeout(() => finish(), 500);
                    const finish = (choice?: string) => { clearTimeout(timer); this.originChoices.delete(choiceKey); resolve(choice); };
                    this.originChoices.set(choiceKey, { from, finish });
                }) : undefined;
            result = Promise.resolve().then(() => this.execute(type, payload, to, id, originChoice)).then(() => ({ id, ok: true }), error => error instanceof UnknownDirectOutcome ? { id, ok: false, unknown: true, error: 'The command outcome is unknown.' } : this.reportFailure(type, payload, error).catch(() => 'Diagnostic could not be saved.').then(diagnostic => ({ id, ok: false, error: `${directCommandError(error)}${diagnostic ? ` ${diagnostic}` : ''}` })));
            this.commands.set(commandKey, result);
            this.inflight.add(result);
            void result.finally(() => this.inflight.delete(result!));
        }
        this.send(from, 'overlay-command-result', await result);
    }
}
