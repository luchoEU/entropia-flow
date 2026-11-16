import { markItemActionTiming, markMarkupEditorTransport, markDirectTransportTiming, markRelayUpdateTiming, type ItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';

type Credentials = { port: number; token: string };
type VisibilityRegion = { left: number; top: number; right: number; bottom: number };
export function visibilityRegionsOverlap(a: VisibilityRegion, b: VisibilityRegion): boolean {
    return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}
type Snapshot = { epoch: string; sequence: number; snapshot: Record<string, unknown>; subscriptionId?: string; unchanged?: boolean };
type Pending = { resolve(): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> };
export type OverlayConnectionDiagnostic = { step: string; failure?: string };

/** Read the protected relay bootstrap afresh after every disconnect. */
export async function readDirectRelayCredentials(): Promise<Credentials> {
    let port = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? 16522 : 6522;
    try { const stored = Number(await Neutralino.storage.getData('wsPort')); if (Number.isInteger(stored) && stored > 0 && stored <= 65535) port = stored; } catch { /* Use the default port. */ }
    const root = NL_OS === 'Darwin' ? `${NL_PATH.replace(/\/+$/, '')}/state` : `${(await Neutralino.os.getEnv('APPDATA')).replace(/[\\/]+$/, '')}\\EntropiaFlow`;
    const separator = NL_OS === 'Darwin' ? '/' : '\\';
    const token = (await Neutralino.filesystem.readFile(`${root}${separator}direct-relay${separator}${port}.token`)).trim();
    if (!/^[a-f0-9]{64}$/i.test(token)) throw new Error('Direct relay credentials are unavailable');
    return { port, token };
}

/** One authenticated overlay connection. A sent command is never retried through storage. */
export class DirectOverlayChannel {
    private socket?: WebSocket;
    private retry?: ReturnType<typeof setTimeout>;
    private stopped = true;
    private generation = 0;
    private authenticated = false;
    private synced = false;
    private uncertain = false;
    private transition = false;
    private transitionFence?: Promise<void>;
    private transitionGeneration = 0;
    private transitionTimer?: ReturnType<typeof setTimeout>;
    private handshakeTimer?: ReturnType<typeof setTimeout>;
    private handshake?: { id: string; started: number; fenceThrough?: number; cycle: boolean; stages: Record<string, number> };
    private queueFenceState?: () => { lastEnqueued: number; active?: number; pending: number };
    private diagnosticWindowId?: string;
    private handshakeReports = 0;
    private readonly transitionWaiters: Array<() => void> = [];
    private readonly recoveryWaiters = new Set<() => void>();
    private clientId = '';
    private connectionStep = 'not-started';
    private connectionFailure?: string;
    get connectionDiagnostic(): OverlayConnectionDiagnostic { return { step: this.connectionStep, ...(this.connectionFailure ? { failure: this.connectionFailure } : {}) }; }
    private subscriptionId = '';
    private subscriptionSent = false;
    private epoch?: string;
    private sequence = -1;
    private readonly retiredEpochs = new Set<string>();
    private readonly pending = new Map<string, Pending>();
    private editorTiming?: { trace: ItemActionTiming; overlayId: string; field: string };
    private readonly matchedTimings = new Map<string, ItemActionTiming>();
    private idlePrepared = false;
    constructor(private readonly credentials: () => Promise<Credentials>, private readonly connect: (url: string) => WebSocket,
        private readonly onSnapshot: (value: Record<string, unknown>) => void, private readonly uuid: () => string = () => crypto.randomUUID(),
        private readonly beforeSubscribe: () => Promise<void> = async () => {},
        private readonly readAuthority: () => Promise<string> = () => Neutralino.storage.getData('direct-current-epoch'),
        private readonly visibilityLeaseMs: number = 15000) {}

    markPrepared(): void { if (!this.stopped) throw new Error('Prepared state must be set before connecting.'); this.idlePrepared = true; }
    activatePrepared(): void {
        if (!this.idlePrepared) return;
        this.idlePrepared = false;
        if (!this.authenticated || this.socket?.readyState !== 1) return;
        try { this.socket.send(JSON.stringify({ type: 'overlay-activated', to: 'main', data: {} })); } catch { this.socket.close(); }
    }

    private storageWake?: () => void;
    private initialization?: (value: string) => void;
    private initializationOffer?: (token: string, value: string, sentAt?: number) => void;
    private initializationSettled?: (token: string) => void;
    private definitionChoiceRequest?: (token: string) => void;
    private saveRequest?: (token: string, pids: string[]) => void;
    private savePid?: string;
    private launchId?: string;
    bindSavePid(pid: string, launchId?: string): void {
        if (!/^[1-9]\d*$/.test(pid)) throw new Error('Invalid overlay process ID.');
        if (launchId && !/^[a-f0-9-]{36}$/i.test(launchId)) throw new Error('Invalid overlay launch ID.');
        this.savePid = pid; this.launchId = launchId; this.registerSavePid();
    }
    private registerSavePid(): void {
        if (!this.savePid || !this.authenticated || this.socket?.readyState !== 1) return;
        try { this.socket.send(JSON.stringify({ type: 'overlay-save-pid', to: 'main', data: { pid: this.savePid, ...(this.launchId ? { launchId: this.launchId } : {}) } })); } catch { this.socket.close(); }
    }
    onStorageWake(callback: () => void): void { this.storageWake = callback; }
    onInitialization(callback: (value: string) => void): void { this.initialization = callback; }
    onInitializationOffer(callback: (token: string, value: string, sentAt?: number) => void): void { this.initializationOffer = callback; }
    onInitializationSettled(callback: (token: string) => void): void { this.initializationSettled = callback; }
    acknowledgeInitialization(token: string): void {
        if (!this.authenticated || this.socket?.readyState !== 1 || !/^[a-f0-9-]{36}$/i.test(token)) return;
        try { this.socket.send(JSON.stringify({ type: 'overlay-initialization-ack', to: 'main', data: { token } })); } catch { this.socket.close(); }
    }
    onDefinitionChoiceRequest(callback: (token: string) => void): void { this.definitionChoiceRequest = callback; }
    respondDefinitionChoice(token: string, choice: string): void {
        if (!this.authenticated || this.socket?.readyState !== 1 || !/^[a-f0-9-]{36}$/i.test(token) || typeof choice !== 'string' || choice.length > 1024) return;
        try { this.socket.send(JSON.stringify({ type: 'overlay-definition-choice', to: 'main', data: { token, choice } })); } catch { this.socket.close(); }
    }
    onSaveRequest(callback: (token: string, pids: string[]) => void): void { this.saveRequest = callback; }
    acknowledgeSave(token: string, pid: string): void {
        if (!this.authenticated || this.socket?.readyState !== 1 || !/^[a-f0-9-]{36}$/i.test(token) || pid !== this.savePid) return;
        try { this.socket.send(JSON.stringify({ type: 'overlay-save-ack', to: 'main', data: { token, pid } })); }
        catch { this.socket.close(); }
    }
    private visibilitySession?: { id: string; wasVisible: boolean };
    private visibilityWork: Promise<void> = Promise.resolve();
    private visibilityTimer?: ReturnType<typeof setTimeout>;
    private visibilityReleaseTimer?: ReturnType<typeof setTimeout>;
    get visibilityId(): string | undefined { return this.authenticated && this.socket?.readyState === 1 ? this.clientId : undefined; }
    private async restoreVisibility(): Promise<void> {
        const session = this.visibilitySession;
        if (this.visibilityReleaseTimer) clearTimeout(this.visibilityReleaseTimer);
        this.visibilityReleaseTimer = undefined;
        if (this.visibilityTimer) clearTimeout(this.visibilityTimer);
        this.visibilityTimer = undefined;
        if (session?.wasVisible) await Neutralino.window.show();
        if (this.visibilitySession === session) this.visibilitySession = undefined;
    }
    private visibilityMessage(socket: WebSocket, phase: string, id: string, region?: VisibilityRegion): void {
        this.visibilityWork = this.visibilityWork.catch(() => {}).then(async () => {
            let ok = true;
            try {
                if (phase === 'hide' || phase === 'guard') {
                    if (phase === 'guard' && (!region || ![region.left, region.top, region.right, region.bottom].every(Number.isFinite) || region.right <= region.left || region.bottom <= region.top)) throw new Error('Invalid guarded region');
                    if (phase === 'guard' && this.visibilityReleaseTimer && this.visibilitySession?.id === id) {
                        clearTimeout(this.visibilityReleaseTimer); this.visibilityReleaseTimer = undefined;
                        if (await Neutralino.window.isVisible()) throw new Error('Overlay became visible during the guard');
                        if (this.visibilityTimer) clearTimeout(this.visibilityTimer);
                        this.visibilityTimer = setTimeout(() => { socket.close(); }, this.visibilityLeaseMs);
                    } else {
                        if (this.visibilitySession) throw new Error('Overlay already hidden for capture');
                        const wasVisible = await Neutralino.window.isVisible();
                        let shouldHide = wasVisible;
                        if (phase === 'guard' && wasVisible) {
                            if (!region || ![region.left, region.top, region.right, region.bottom].every(Number.isFinite) || region.right <= region.left || region.bottom <= region.top) throw new Error('Invalid guarded region');
                            const position = await Neutralino.window.getPosition(), size = await Neutralino.window.getSize();
                            const width = size.width, height = size.height;
                            if (typeof width !== 'number' || typeof height !== 'number' || ![position.x, position.y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error('Overlay bounds unavailable');
                            shouldHide = visibilityRegionsOverlap({ left: position.x, top: position.y, right: position.x + width, bottom: position.y + height }, region);
                        }
                        this.visibilitySession = { id, wasVisible: shouldHide };
                        if (shouldHide) await Neutralino.window.hide();
                        if (shouldHide && await Neutralino.window.isVisible()) throw new Error('Overlay is still visible');
                        this.visibilityTimer = setTimeout(() => { socket.close(); }, this.visibilityLeaseMs);
                    }
                } else if (phase === 'guard-release') {
                    if (this.visibilitySession && this.visibilitySession.id !== id) throw new Error('Unknown visibility session');
                    if (!this.visibilitySession || !this.visibilitySession.wasVisible) await this.restoreVisibility();
                    else {
                        if (this.visibilityTimer) clearTimeout(this.visibilityTimer);
                        this.visibilityTimer = undefined;
                        const timer = setTimeout(() => {
                            this.visibilityWork = this.visibilityWork.catch(() => {}).then(async () => {
                                if (this.visibilityReleaseTimer !== timer || this.visibilitySession?.id !== id) return;
                                this.visibilityReleaseTimer = undefined;
                                try { await this.restoreVisibility(); } catch { socket.close(); }
                            });
                        }, 200);
                        this.visibilityReleaseTimer = timer;
                    }
                } else if (phase === 'renew') {
                    if (this.visibilitySession?.id !== id) throw new Error('Unknown visibility session');
                    if (await Neutralino.window.isVisible()) throw new Error('Overlay became visible during the session');
                    if (this.visibilityTimer) clearTimeout(this.visibilityTimer);
                    this.visibilityTimer = setTimeout(() => { socket.close(); }, this.visibilityLeaseMs);
                } else if (phase === 'restore') {
                    if (this.visibilitySession && this.visibilitySession.id !== id) throw new Error('Visibility session changed');
                    if (this.visibilitySession) await this.restoreVisibility();
                }
            } catch { ok = false; }
            if (this.socket === socket && socket.readyState === 1) {
                try { socket.send(JSON.stringify({ type: 'visibility-ack', to: 'relay', data: { id, phase, ok } })); } catch { /* Disconnect restores visibility. */ }
                if (!ok && (phase === 'restore' || phase === 'guard-release')) socket.close();
            } else if (phase === 'hide' || phase === 'guard') await this.restoreVisibility();
        });
    }
    get ready(): boolean { return this.synced && this.authenticated && this.socket?.readyState === 1; }
    get transitioning(): boolean { return this.transition; }
    isBeforeTransitionFence(sequence: number): boolean { return this.transition && this.handshake?.fenceThrough !== undefined && sequence <= this.handshake.fenceThrough; }
    get outcomeUnknown(): boolean { return this.uncertain; }
    configureQueueFence(read: () => { lastEnqueued: number; active?: number; pending: number }, windowId?: string): void { this.queueFenceState = read; this.diagnosticWindowId = windowId; }
    private handshakeEvent(event: string, openingTraceId?: string): void {
        const handshake = this.handshake;
        if (!handshake || this.handshakeReports >= 1024) return;
        const elapsedMs = Math.round(performance.now() - handshake.started);
        handshake.stages[event] = elapsedMs;
        this.handshakeReports++;
        try { void Neutralino.debug?.log?.(`Direct handshake timing: ${JSON.stringify({ id: handshake.id, subscriptionId: this.subscriptionId, windowId: this.diagnosticWindowId, event, elapsedMs, fenceCycle: handshake.cycle, ...(openingTraceId ? { openingTraceId } : {}) })}`).catch(() => {}); } catch { /* Optional diagnostics. */ }
    }
    noteTransitionWait(sequence: number, openingTraceId?: string): void {
        const handshake = this.handshake;
        if (!handshake || handshake.cycle || handshake.fenceThrough === undefined || sequence > handshake.fenceThrough) return;
        handshake.cycle = true;
        this.handshakeEvent('fence-cycle', typeof openingTraceId === 'string' && /^[a-f0-9-]{36}$/i.test(openingTraceId) ? openingTraceId : undefined);
    }
    waitForTransition(): Promise<void> { return this.transition ? new Promise(resolve => this.transitionWaiters.push(resolve)) : Promise.resolve(); }
    /** Later commands wait for a matching recovery snapshot, never replaying the uncertain command. */
    waitForRecovery(): Promise<void> {
        if (!this.uncertain) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const finish = () => { clearTimeout(timer); this.recoveryWaiters.delete(finish); if (!this.uncertain) resolve(); else reject(new Error('Connection recovery is still pending. Try again after reconnecting.')); };
            const timer = setTimeout(finish, 30000);
            this.recoveryWaiters.add(finish);
            if (this.stopped) finish();
        });
    }
    /** A storage-only command must be drained by main before subsequent direct commands. */
    resynchronizeAfter(fence: Promise<void>): void {
        const socket = this.socket;
        if (!this.ready || !socket) return;
        this.synced = false;
        this.subscribe(socket, fence);
    }
    /** Only the current main session may replace a directly received snapshot. */
    async acceptsStorageSnapshot(value: string | null, snapshot: any): Promise<boolean> {
        if (this.ready) return false;
        let authority: string | undefined;
        try { authority = await this.readAuthority(); }
        catch (error) {
            if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') return false;
        }
        if (this.ready) return false;
        const epoch = snapshot?.__directEpoch, sequence = snapshot?.__directSequence;
        // Old clients have no epoch marker; allow them only before this overlay
        // has seen a direct session and while no current main session is announced.
        if (epoch === undefined && sequence === undefined) return !authority && this.sequence < 0;
        const version = Number(value);
        if (typeof authority !== 'string' || !authority || epoch !== authority || value === null || !Number.isSafeInteger(version) || !Number.isSafeInteger(sequence) || version !== sequence || sequence < 0) return false;
        // Re-read after the snapshot so a main restart during the read cannot
        // cause the previous session's data to be adopted.
        try { if (await this.readAuthority() !== authority) return false; } catch { return false; }
        if (this.ready || this.retiredEpochs.has(epoch) || (this.epoch === epoch && sequence < this.sequence)) return false;
        if (this.epoch && this.epoch !== epoch) { this.retiredEpochs.add(this.epoch); if (this.retiredEpochs.size > 16) this.retiredEpochs.delete(this.retiredEpochs.values().next().value!); }
        this.epoch = epoch; this.sequence = sequence;
        return true;
    }
    start(): void { if (!this.stopped) return; this.stopped = false; void this.open(++this.generation); }
    stop(): void { this.stopped = true; ++this.generation; if (this.retry) clearTimeout(this.retry); this.retry = undefined; this.socket?.close(); this.disconnect(); for (const finish of this.recoveryWaiters) finish(); }

    /** Undefined means nothing was sent and the caller may safely use storage. */
    send(type: string, payload: unknown, to: string, onSent?: () => void): Promise<void> | undefined {
        if (!this.ready || !this.socket) return this.uncertain ? Promise.reject(new Error('A previous direct command has an unknown outcome. Reconnect before making another change.')) : undefined;
        return this.sendCommand(type, payload, to, onSent);
    }

    /** Comparison launch is independent of snapshot subscription ordering. */
    sendIndependentComparison(payload: unknown): Promise<void> | undefined {
        if (!this.authenticated || this.socket?.readyState !== 1) return undefined;
        return this.sendCommand('open-layout-diff', payload, 'entropia-flow-client');
    }

    /** An explicit Definition target needs no stream snapshot or prior busy-state update. */
    sendIndependentDefinition(payload: unknown): Promise<void> | undefined {
        if (!this.authenticated || this.socket?.readyState !== 1) return undefined;
        return this.sendCommand('edit-layout', payload, 'entropia-flow-client');
    }
    sendOriginDefinitionChoice(requestId: string, choice: string): void {
        if (!this.authenticated || this.socket?.readyState !== 1 || !/^[a-f0-9-]{36}$/i.test(requestId) || typeof choice !== 'string' || choice.length > 1024) return;
        try { this.socket.send(JSON.stringify({ type: 'overlay-origin-definition-choice', to: 'main', data: { requestId, choice } })); } catch { /* The main and prepared reads remain available. */ }
    }

    private sendCommand(type: string, payload: unknown, to: string, onSent?: () => void): Promise<void> {
        const id = this.uuid();
        const action = payload as any;
        if (type === 'change-state' && action?.timing && typeof action.overlayId === 'string' && typeof action.key?.ownedEditField === 'string') {
            this.editorTiming = { trace: action.timing, overlayId: action.overlayId, field: action.key.ownedEditField };
            markMarkupEditorTransport(action.timing);
            markItemActionTiming(action.timing, 'direct-send');
        }
        return new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => { void Neutralino.debug?.log?.(`Direct command timeout: ${JSON.stringify({ id, type })}`).catch(() => {}); this.pending.delete(id); this.uncertain = true; this.synced = false; this.socket?.close(); reject(new Error('The direct command outcome is unknown.')); }, 20000);
            this.pending.set(id, { resolve, reject, timer });
            try { this.socket!.send(JSON.stringify({ type: 'overlay-command', to: 'main', data: { id, type, payload, to } })); try { onSent?.(); } catch { /* Optional diagnostics. */ } }
            catch { clearTimeout(timer); this.pending.delete(id); this.uncertain = true; this.synced = false; this.socket?.close(); reject(new Error('The direct command outcome is unknown.')); }
        });
    }

    private async open(generation: number): Promise<void> {
        this.connectionStep = 'credentials';
        try {
            const credentials = await this.credentials();
            if (this.stopped || generation !== this.generation) return;
            this.connectionStep = 'socket';
            const socket = this.connect(`ws://127.0.0.1:${credentials.port}/overlay`);
            this.socket = socket;
            this.clientId = `overlay-${this.uuid()}`;
            socket.onopen = () => { this.connectionStep = 'authentication'; try { socket.send(JSON.stringify({ type: 'auth', token: credentials.token, clientId: this.clientId })); } catch { this.connectionFailure = 'authentication-send-failed'; socket.close(); } };
            socket.onmessage = event => this.receive(socket, event.data);
            socket.onerror = () => { this.connectionFailure = this.connectionStep === 'authentication' ? 'authentication-connection-error' : 'socket-error'; socket.close(); };
            socket.onclose = () => { if (this.socket !== socket) return; if (!this.stopped && !this.connectionFailure) this.connectionFailure = this.authenticated ? 'connection-closed' : this.connectionStep === 'authentication' ? 'authentication-closed' : 'socket-closed'; this.disconnect(); this.schedule(); };
        } catch { if (generation === this.generation) { this.connectionFailure = this.connectionStep === 'credentials' ? 'credentials-unavailable' : 'socket-open-failed'; this.schedule(); } }
    }
    private schedule(): void { if (!this.stopped && !this.retry) this.retry = setTimeout(() => { this.retry = undefined; void this.open(this.generation); }, 1000); }
    private disconnect(): void {
        this.handshakeEvent('disconnect');
        this.socket = undefined; this.authenticated = false; this.synced = false;
        this.visibilityWork = this.visibilityWork.catch(() => {}).then(() => this.restoreVisibility());
        this.matchedTimings.clear();
        this.endTransition();
        if (this.pending.size) this.uncertain = true;
        for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('The direct command outcome is unknown.')); }
        this.pending.clear();
    }
    private receive(socket: WebSocket, raw: unknown): void {
        if (this.socket !== socket || socket.readyState !== 1 || typeof raw !== 'string') return;
        // The authenticated relay validates the entire JSON frame and supplies
        // its sender and targets. Consecutive full repeats need no payload parse.
        if (this.authenticated && this.synced && !this.transition && raw.startsWith('{"type":"stream-snapshot","from":"main","targets":')) {
            const boundary = raw.indexOf(',"data":');
            if (boundary > 0 && boundary < 65536 && raw.endsWith('}}')) try {
                const envelope = JSON.parse(raw.slice(0, boundary) + '}');
                const prefix = /^\{"epoch":"([a-f0-9-]{36})","sequence":(0|[1-9]\d*),"unchanged":true,"snapshot":/i.exec(raw.slice(boundary + 8, boundary + 160));
                const sequence = prefix && Number(prefix[2]);
                if (Array.isArray(envelope.targets) && envelope.targets.includes(this.clientId) && prefix && prefix[1] === this.epoch && Number.isSafeInteger(sequence) && sequence === this.sequence + 1) {
                    this.sequence = sequence;
                    return;
                }
            } catch { /* Fall back to parsing and validating the complete frame. */ }
        }
        const arrival = Date.now(), parseStart = performance.now();
        let message: any; try { message = JSON.parse(raw); } catch { return; }
        const parseDuration = performance.now() - parseStart;
        if (!this.authenticated) {
            if (message?.type !== 'authenticated' || message.clientId !== this.clientId) return;
            this.authenticated = true;
            this.connectionStep = 'authenticated'; this.connectionFailure = undefined;
            this.registerSavePid();
            try { socket.send(JSON.stringify({ type: 'visibility-register', to: 'relay' })); } catch { socket.close(); return; }
            this.subscribe(socket);
            return;
        }
        if (message?.from === 'relay' && ['visibility-hide', 'visibility-guard', 'visibility-guard-release', 'visibility-renew', 'visibility-restore'].includes(message.type) && typeof message.data?.id === 'string') {
            this.visibilityMessage(socket, message.type.slice('visibility-'.length), message.data.id, message.data.region); return;
        }
        if (message?.from === 'relay' && message.type === 'direct-update-timing') {
            const trace = this.matchedTimings.get(message.data?.id);
            if (trace) { this.matchedTimings.delete(trace.id); markRelayUpdateTiming(trace, message.data); }
            return;
        }
        if (message?.from !== 'main') return;
        if (message.type === 'stream-repeat') {
            const value = message.data;
            if (!this.synced || this.transition || !value || typeof value.epoch !== 'string' || !Number.isSafeInteger(value.sequence) || value.sequence < 0) return;
            if (this.retiredEpochs.has(value.epoch) || (value.epoch === this.epoch && value.sequence <= this.sequence)) return;
            if (value.epoch === this.epoch && value.sequence === this.sequence + 1) this.sequence = value.sequence;
            else {
                if (value.epoch !== this.epoch) {
                    if (this.pending.size) this.uncertain = true;
                    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('The direct command outcome is unknown.')); }
                    this.pending.clear();
                }
                this.synced = false; this.subscribe(socket);
            }
            return;
        }
        if (message.type === 'overlay-definition-choice-request') {
            if (typeof message.data?.token === 'string' && /^[a-f0-9-]{36}$/i.test(message.data.token)) try { this.definitionChoiceRequest?.(message.data.token); } catch { /* Main retains its own storage read. */ }
            return;
        }
        if (message.type === 'overlay-initialization') {
            if (typeof message.data?.value === 'string') try { this.initialization?.(message.data.value); } catch { /* Storage fallback remains available. */ }
            return;
        }
        if (message.type === 'overlay-initialization-offer') {
            const { token, value, sentAt } = message.data ?? {};
            if (typeof token === 'string' && /^[a-f0-9-]{36}$/i.test(token) && typeof value === 'string') try { this.initializationOffer?.(token, value, Number.isSafeInteger(sentAt) && sentAt > 0 ? sentAt : undefined); } catch { /* Storage fallback remains available. */ }
            return;
        }
        if (message.type === 'overlay-initialization-settled') {
            const { token } = message.data ?? {};
            if (typeof token === 'string' && /^[a-f0-9-]{36}$/i.test(token)) try { this.initializationSettled?.(token); } catch { /* Periodic cleanup remains available. */ }
            return;
        }
        if (message.type === 'overlay-storage-wake') { try { this.storageWake?.(); } catch { /* A wake is only a hint. */ } return; }
        if (message.type === 'overlay-save-request') {
            const { token, pids } = message.data ?? {};
            if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/i.test(token) || !Array.isArray(pids) || pids.length > 1024 || !pids.every(pid => typeof pid === 'string' && /^[1-9]\d*$/.test(pid))) return;
            try { this.saveRequest?.(token, pids); } catch { /* Storage fallback remains available. */ }
            return;
        }
        if (message.type === 'main-disconnected' || message.type === 'direct-unavailable') {
            if (this.pending.size) this.uncertain = true;
            for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('The direct command outcome is unknown.')); }
            this.pending.clear(); this.synced = false; this.endTransition(); return;
        }
        if (message.type === 'main-available') {
            this.registerSavePid();
            if (this.pending.size) this.uncertain = true;
            for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('The direct command outcome is unknown.')); }
            this.pending.clear(); this.synced = false; this.subscribe(socket); return;
        }
        if (message.type === 'overlay-command-result') {
            const result = message.data, pending = this.pending.get(result?.id);
            if (!pending || typeof result.ok !== 'boolean') return;
            this.pending.delete(result.id); clearTimeout(pending.timer);
            if (result.ok) pending.resolve(); else {
                if (result.unknown === true) { this.uncertain = true; this.synced = false; socket.close(); }
                pending.reject(new Error(typeof result.error === 'string' ? result.error : 'The direct command failed.'));
            }
            return;
        }
        if (message.type !== 'stream-snapshot') return;
        const value = message.data as Snapshot;
        if (!value || typeof value.epoch !== 'string' || !value.epoch || !Number.isSafeInteger(value.sequence) || value.sequence < 0 || !value.snapshot || typeof value.snapshot !== 'object' || Array.isArray(value.snapshot)) return;
        if (this.synced && this.epoch && value.epoch !== this.epoch) {
            if (this.retiredEpochs.has(value.epoch)) return;
            if (this.pending.size) this.uncertain = true;
            for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('The direct command outcome is unknown.')); }
            this.pending.clear(); this.synced = false; this.subscribe(socket); return;
        }
        if (!this.synced && (!this.subscriptionSent || value.subscriptionId !== this.subscriptionId)) return;
        if (this.retiredEpochs.has(value.epoch) || (this.epoch === value.epoch && (value.sequence < this.sequence || (this.synced && value.sequence === this.sequence)))) return;
        // A repeat is safe to skip only when no message could have been missed.
        // On a gap or a new subscription, apply the complete recovery snapshot.
        const repeat = value.unchanged === true && this.synced && !this.transition && this.epoch === value.epoch && value.sequence === this.sequence + 1;
        if (this.epoch && this.epoch !== value.epoch) { this.retiredEpochs.add(this.epoch); if (this.retiredEpochs.size > 16) this.retiredEpochs.delete(this.retiredEpochs.values().next().value!); }
        this.epoch = value.epoch; this.sequence = value.sequence;
        if (repeat) return;
        const matching = this.editorTiming && message.diagnostics?.id === this.editorTiming.trace.id ? this.editorTiming.trace : undefined;
        const matchStart = performance.now();
        const matched = this.markEditorReceipt(value.snapshot);
        if (matching && matched) {
            markDirectTransportTiming(matching, 'overlay', 'message-parse', parseDuration, { at: arrival });
            markDirectTransportTiming(matching, 'overlay', 'message-match', performance.now() - matchStart);
            this.matchedTimings.set(matching.id, matching);
            if (this.matchedTimings.size > 16) this.matchedTimings.delete(this.matchedTimings.keys().next().value!);
        }
        this.handshakeEvent('snapshot-received');
        this.onSnapshot(value.snapshot); this.synced = true; this.uncertain = false; this.endTransition();
        for (const finish of this.recoveryWaiters) finish();
    }
    private subscribe(socket: WebSocket, suppliedFence?: Promise<void>): void {
        const priorFence = this.transition ? this.transitionFence : undefined;
        const priorHandshake = this.transition ? this.handshake : undefined;
        this.transition = true;
        const generation = ++this.transitionGeneration;
        this.subscriptionId = this.uuid();
        this.subscriptionSent = false;
        const subscriptionId = this.subscriptionId;
        if (this.transitionTimer) clearTimeout(this.transitionTimer);
        if (this.handshakeTimer) clearTimeout(this.handshakeTimer);
        let queueState: { lastEnqueued: number; active?: number; pending: number } | undefined;
        try { queueState = this.queueFenceState?.(); } catch { /* Optional diagnostics. */ }
        this.handshake = priorHandshake ?? { id: crypto.randomUUID(), started: performance.now(), fenceThrough: suppliedFence ? queueState?.active : queueState?.lastEnqueued, cycle: false, stages: {} };
        this.handshakeEvent('transition-start');
        this.handshakeTimer = setTimeout(() => { if (this.transition && this.transitionGeneration === generation) this.handshakeEvent('pending'); }, 5000);
        this.transitionTimer = setTimeout(() => { if (this.socket === socket && this.transition && this.transitionGeneration === generation) { this.handshakeEvent('timeout'); socket.close(); } }, 20000);
        let fence: Promise<void>;
        // An uncertain command was already sent after its earlier queue entries.
        // Later entries are waiting for recovery and must not become this fence.
        try { fence = priorFence ?? suppliedFence ?? (this.uncertain ? Promise.resolve() : this.beforeSubscribe()); this.transitionFence = fence; } catch { socket.close(); return; }
        void fence.then(() => {
            if (this.socket !== socket || socket.readyState !== 1 || !this.authenticated || this.transitionGeneration !== generation) return;
            this.handshakeEvent('fence-complete');
            try { socket.send(JSON.stringify({ type: 'stream-subscribe', to: 'main', data: { subscriptionId, compactRepeats: true, ...(this.idlePrepared ? { prepared: true } : {}) } })); this.subscriptionSent = true; this.handshakeEvent('subscription-sent'); } catch { socket.close(); }
        }, () => socket.close());
    }
    private endTransition(): void {
        if (this.transition) this.handshakeEvent('transition-end');
        this.transition = false;
        this.transitionFence = undefined;
        ++this.transitionGeneration;
        if (this.transitionTimer) clearTimeout(this.transitionTimer);
        this.transitionTimer = undefined;
        if (this.handshakeTimer) clearTimeout(this.handshakeTimer);
        this.handshakeTimer = undefined;
        this.handshake = undefined;
        for (const resolve of this.transitionWaiters.splice(0)) resolve();
    }
    private markEditorReceipt(snapshot: Record<string, unknown>): boolean {
        const timing = this.editorTiming;
        if (!timing) return false;
        const layoutData = snapshot.layoutData as any;
        const view = layoutData?.[`overlay:${timing.overlayId}`]?.ownedView;
        const name = timing.field.slice(timing.field.indexOf(':') + 1);
        const matches = (row: any) => row?.base === name && (timing.field.startsWith('row:') ? row.markupEditing === true : timing.field.startsWith('markup:') && row.detailMarkupEditing === true);
        if (!(Array.isArray(view?.rows) && view.rows.some(matches)) && !(Array.isArray(view?.groups) && view.groups.some((group: any) => Array.isArray(group.rows) && group.rows.some(matches)))) return false;
        this.editorTiming = undefined;
        markItemActionTiming(timing.trace, 'direct-receipt');
        return true;
    }
}
