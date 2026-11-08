import { isDirectOverlayCommand } from './directOverlayCommands';
import { markDirectTransportTiming, type ItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';

type DirectEnvelope = { type: string; from?: string; data?: any };
type DirectSocket = Pick<WebSocket, 'readyState' | 'send' | 'close' | 'onopen' | 'onmessage' | 'onclose' | 'onerror'>;
type Snapshot = { epoch: string; sequence: number; snapshot: unknown };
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
export async function saveRefinedFailure(stage: 'value' | 'markup', error: unknown): Promise<string> {
    try {
        const mac = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin';
        const docs = (mac ? NL_PATH : await Neutralino.os.getPath('documents')).replace(/[\\/]+$/, '');
        if (!docs) throw new Error('Documents unavailable');
        const sep = docs.includes('\\') ? '\\' : '/';
        const fs = Neutralino.filesystem as any;
        const base = mac ? docs : `${docs}${sep}Entropia Flow`;
        const dir = `${base}${sep}diagnostics`;
        for (const path of [base, dir]) {
            try { await fs.createDirectory(path); }
            catch (error) { const stat = await fs.getStats(path).catch(() => null); if (!stat || stat.isDirectory !== true) throw error; }
        }
        const path = `${dir}${sep}refined-calculator.json`;
        const category = error instanceof TypeError ? 'type' : error instanceof RangeError ? 'range' : 'unexpected';
        await fs.writeFile(path, JSON.stringify({ timestamp: new Date().toISOString(), stage, category }, null, 2));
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
    private readonly pendingSubscriptions = new Map<string, string>();
    private readonly commands = new Map<string, Promise<{ id: string; ok: boolean; error?: string; unknown?: boolean }>>();
    private readonly inflight = new Set<Promise<unknown>>();
    private readonly epoch = crypto.randomUUID();

    constructor(
        private readonly credentials: () => Promise<{ port: number; token: string }>,
        private readonly open: (url: string) => DirectSocket,
        private readonly snapshot: () => { sequence: number; snapshot: unknown },
        private readonly execute: (type: string, payload: unknown, destination: string) => Promise<void>,
        private readonly prepare: () => Promise<void> = async () => {},
        private readonly reportFailure: (type: string, payload: unknown, error: unknown) => Promise<string | undefined> = async () => undefined,
    ) {}

    start(): void { if (!this.stopped) return; this.stopped = false; ++this.generation; void this.connect(); }
    get epochId(): string { return this.epoch; }
    get ready(): boolean { return this.authenticated && this.socket?.readyState === 1; }
    announceAvailable(): void { this.send('*overlays', 'main-available', {}); }
    suspend(): void { this.subscribers.clear(); this.pendingSubscriptions.clear(); this.send('*overlays', 'direct-unavailable', {}); }
    stop(): void { this.stopped = true; ++this.generation; this.authenticated = false; if (this.retry) clearTimeout(this.retry); this.retry = undefined; this.socket?.close(); this.socket = undefined; this.subscribers.clear(); this.pendingSubscriptions.clear(); }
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
            socket.onclose = () => { if (this.socket === socket) { this.socket = undefined; this.authenticated = false; this.subscribers.clear(); this.pendingSubscriptions.clear(); this.schedule(); } };
            socket.onerror = () => { if (this.socket === socket) socket.close(); };
        } catch { this.schedule(); }
        finally { this.connecting = false; if (!this.stopped && generation !== this.generation && !this.socket) this.schedule(); }
    }
    private send(to: string, type: string, data: unknown): void {
        if (!this.authenticated || this.socket?.readyState !== 1) return;
        try { this.socket.send(JSON.stringify({ type, to, data })); } catch { this.socket.close(); }
    }
    stamp(sequence: number, snapshot: any): Snapshot {
        return { epoch: this.epoch, sequence, snapshot: { ...snapshot, __directEpoch: this.epoch, __directSequence: sequence } };
    }
    private current(): Snapshot { const value = this.snapshot(); return this.stamp(value.sequence, value.snapshot); }
    publish(sequence: number, snapshot: unknown, timing?: ItemActionTiming): Snapshot {
        const trace = timing && /^[a-f0-9-]{36}$/i.test(timing.id) && /^[a-f0-9-]{36}$/i.test(timing.origin) && Number.isFinite(timing.startedAt) ? timing : undefined;
        const prepared = performance.now();
        const data = this.stamp(sequence, snapshot);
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
        if (this.usable(snapshot)) for (const [id, subscriptionId] of this.pendingSubscriptions) {
            this.pendingSubscriptions.delete(id); this.subscribers.add(id);
            this.send(id, 'stream-snapshot', { ...data, subscriptionId });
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
        if (message.type === 'overlay-disconnected') { this.subscribers.delete(from); this.pendingSubscriptions.delete(from); return; }
        if (message.type === 'stream-subscribe') {
            const subscriptionId = message.data?.subscriptionId;
            if (typeof subscriptionId !== 'string' || !/^[a-f0-9-]{36}$/i.test(subscriptionId)) return;
            const socket = this.socket;
            try { await this.prepare(); await Promise.all([...this.inflight]); }
            catch (error) {
                if (this.socket === socket && error instanceof DirectUnavailable) this.send(from, 'direct-unavailable', {});
                else if (this.socket === socket) socket?.close();
                return;
            }
            if (!this.authenticated || this.socket !== socket) return;
            const current = this.current();
            if (!this.usable(current.snapshot)) { this.pendingSubscriptions.set(from, subscriptionId); return; }
            this.subscribers.add(from); this.send(from, 'stream-snapshot', { ...current, subscriptionId }); return;
        }
        if (message.type !== 'overlay-command') return;
        const { id, type, payload, to } = message.data ?? {};
        if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || !isDirectOverlayCommand(type, to)) return;
        const commandKey = `${from}:${id}`;
        let result = this.commands.get(commandKey);
        if (!result) {
            if (this.commands.size >= 10000) { this.send(from, 'overlay-command-result', { id, ok: false, error: 'The direct command session is full.' }); return; }
            result = Promise.resolve().then(() => this.execute(type, payload, to)).then(() => ({ id, ok: true }), error => error instanceof UnknownDirectOutcome ? { id, ok: false, unknown: true, error: 'The command outcome is unknown.' } : this.reportFailure(type, payload, error).catch(() => 'Diagnostic could not be saved.').then(diagnostic => ({ id, ok: false, error: `${directCommandError(error)}${diagnostic ? ` ${diagnostic}` : ''}` })));
            this.commands.set(commandKey, result);
            this.inflight.add(result);
            void result.finally(() => this.inflight.delete(result!));
        }
        this.send(from, 'overlay-command-result', await result);
    }
}
