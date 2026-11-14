import { isDirectOverlayCommand } from './directOverlayCommands';
import { clientDataPaths } from './clientDataPaths';
import { markDirectTransportTiming, type ItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';

type DirectEnvelope = { type: string; from?: string; data?: any };
type DirectSocket = Pick<WebSocket, 'readyState' | 'send' | 'close' | 'onopen' | 'onmessage' | 'onclose' | 'onerror'>;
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

/** Write fixed classifications without input values or exception messages. */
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
        const safeDetails = details ? { phase: details.phase, reason: details.reason, outcome: details.outcome, ...(details.requestId && /^[a-f0-9-]{36}$/i.test(details.requestId) ? { requestId: details.requestId } : {}), ...(Number.isFinite(details.elapsedMs) && details.elapsedMs! >= 0 ? { elapsedMs: Math.round(details.elapsedMs!) } : {}) } : { phase: 'unknown', reason: 'unexpected', outcome: 'unknown' };
        await fs.writeFile(path, JSON.stringify({ timestamp: new Date().toISOString(), stage, category, ...safeDetails }, null, 2));
        return `Diagnostic saved: ${path}`;
    } catch { return 'Diagnostic could not be saved.'; }
}

/** Main-client endpoint; a single session owns ordered full snapshots and command IDs. */
export class DirectRelayMain {
    private socket?: DirectSocket;
    private authenticated = false;
    private stopped = true;
    private generation = 0;
    private retry?: ReturnType<typeof setTimeout>;
    private connecting = false;
    private readonly subscribers = new Set<string>();
    private readonly pendingSubscriptions = new Map<string, { subscriptionId: string; started: number }>();
    private subscriptionReports = 0;
    private readonly commands = new Map<string, Promise<{ id: string; ok: boolean; error?: string; unknown?: boolean }>>();
    private readonly inflight = new Set<Promise<unknown>>();
    private readonly saveRequests = new Map<string, { pending: Set<string>; finish(): void }>();
    private readonly savePids = new Map<string, string>();
    private readonly epoch = crypto.randomUUID();

    constructor(
        private readonly credentials: () => Promise<{ port: number; token: string }>,
        private readonly open: (url: string) => DirectSocket,
        private readonly snapshot: () => { sequence: number; snapshot: unknown },
        private readonly execute: (type: string, payload: unknown, destination: string, id: string) => Promise<void>,
        private readonly prepare: (mark?: (stage: string) => void) => Promise<void> = async () => {},
        private readonly reportFailure: (type: string, payload: unknown, error: unknown) => Promise<string | undefined> = async () => undefined,
        private readonly identifyLaunch: (pid: number, launchId: string) => Promise<void> = async () => {},
    ) {}

    start(): void { if (!this.stopped) return; this.stopped = false; ++this.generation; void this.connect(); }
    get epochId(): string { return this.epoch; }
    get ready(): boolean { return this.authenticated && this.socket?.readyState === 1; }
    hasReadyOverlay(pid: number): boolean {
        return this.ready && [...this.savePids].some(([id, saved]) => saved === String(pid) && this.subscribers.has(id));
    }
    announceAvailable(): void { this.send('*overlays', 'main-available', {}); }
    wakeOverlayStorage(): void { this.send('*overlays', 'overlay-storage-wake', {}); }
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

    suspend(): void { this.subscribers.clear(); this.pendingSubscriptions.clear(); this.send('*overlays', 'direct-unavailable', {}); }
    stop(): void { this.cancelSaveRequests(); this.savePids.clear(); this.stopped = true; ++this.generation; this.authenticated = false; if (this.retry) clearTimeout(this.retry); this.retry = undefined; this.socket?.close(); this.socket = undefined; this.subscribers.clear(); this.pendingSubscriptions.clear(); }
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
            socket.onopen = () => { if (this.socket === socket) { try { socket.send(JSON.stringify({ type: 'auth', token, clientId: 'main' })); } catch { socket.close(); } } };
            socket.onmessage = event => { if (this.socket === socket) void this.receive(event.data); };
            socket.onclose = () => { if (this.socket === socket) { this.socket = undefined; this.authenticated = false; this.subscribers.clear(); this.pendingSubscriptions.clear(); this.savePids.clear(); this.cancelSaveRequests(); this.schedule(); } };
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
        return { epoch: this.epoch, sequence, snapshot: { ...snapshot, __directEpoch: this.epoch, __directSequence: sequence } };
    }
    private current(): Snapshot { const value = this.snapshot(); return this.stamp(value.sequence, value.snapshot); }
    publish(sequence: number, snapshot: unknown, timing?: ItemActionTiming, unchanged = false): Snapshot {
        const trace = timing && /^[a-f0-9-]{36}$/i.test(timing.id) && /^[a-f0-9-]{36}$/i.test(timing.origin) && Number.isFinite(timing.startedAt) ? timing : undefined;
        const prepared = performance.now();
        const data = { ...this.stamp(sequence, snapshot), ...(unchanged ? { unchanged: true as const } : {}) };
        markDirectTransportTiming(trace, 'main', 'snapshot-prepare', performance.now() - prepared);
        if (this.authenticated && this.socket?.readyState === 1 && this.subscribers.size) {
            const targets = [...this.subscribers];
            for (let i = 0; i < targets.length; i += 1024) {
                try {
                    const start = performance.now();
                    const diagnostics = trace ? { id: trace.id } : undefined;
                    const wire = JSON.stringify({ type: 'stream-snapshot', targets: targets.slice(i, i + 1024), data, diagnostics });
                    const duration = performance.now() - start;
                    markDirectTransportTiming(trace, 'main', 'relay-serialize', duration);
                    if (trace) {
                        const sizeStart = performance.now();
                        const bytes = new TextEncoder().encode(wire).byteLength;
                        markDirectTransportTiming(trace, 'main', 'size-measure', performance.now() - sizeStart, { bytes });
                    }
                    const sent = performance.now(), at = Date.now();
                    this.socket.send(wire);
                    markDirectTransportTiming(trace, 'main', 'relay-send', performance.now() - sent, { at });
                }
                catch { this.socket.close(); break; }
            }
        }
        if (this.usable(snapshot) && this.pendingSubscriptions.size && this.authenticated && this.socket?.readyState === 1) {
            try {
                // All pending subscribers receive the same snapshot. Avoid repeatedly
                // serializing a potentially large graph on the main WebKit thread.
                const shared = JSON.stringify(data).slice(0, -1);
                for (const [id, { subscriptionId, started }] of this.pendingSubscriptions) {
                    this.pendingSubscriptions.delete(id); this.subscribers.add(id);
                    this.subscriptionTiming(subscriptionId, started, 'snapshot-available');
                    this.socket.send(`{"type":"stream-snapshot","to":${JSON.stringify(id)},"data":${shared},"subscriptionId":${JSON.stringify(subscriptionId)}}}`);
                    this.subscriptionTiming(subscriptionId, started, 'snapshot-sent');
                }
            } catch { this.socket.close(); }
        }
        return data;
    }
    private usable(snapshot: unknown): boolean {
        const layouts = (snapshot as any)?.layouts;
        return !!layouts && typeof layouts === 'object' && !Array.isArray(layouts);
    }
    private async receive(raw: unknown): Promise<void> {
        let message: DirectEnvelope;
        try { message = JSON.parse(String(raw)); } catch { return; }
        if (message.type === 'authenticated' && (message as any).clientId === 'main') { this.authenticated = true; return; }
        const from = message.from;
        if (!this.authenticated || typeof from !== 'string' || !/^overlay-[a-f0-9-]{36}$/i.test(from)) return;
        if (message.type === 'overlay-disconnected') { this.subscribers.delete(from); this.pendingSubscriptions.delete(from); this.savePids.delete(from); return; }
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
            result = Promise.resolve().then(() => this.execute(type, payload, to, id)).then(() => ({ id, ok: true }), error => error instanceof UnknownDirectOutcome ? { id, ok: false, unknown: true, error: 'The command outcome is unknown.' } : this.reportFailure(type, payload, error).catch(() => 'Diagnostic could not be saved.').then(diagnostic => ({ id, ok: false, error: `${directCommandError(error)}${diagnostic ? ` ${diagnostic}` : ''}` })));
            this.commands.set(commandKey, result);
            this.inflight.add(result);
            void result.finally(() => this.inflight.delete(result!));
        }
        this.send(from, 'overlay-command-result', await result);
    }
}
