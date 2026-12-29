import { readDirectRelayCredentials } from './directOverlayChannel';

type Credentials = { port: number; token: string };
type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout>; progress?: (stage: string) => void };

/** Dedicated authenticated channel: closing it must cancel its relay-owned scan. */
export class SkillScannerChannel {
    private socket?: WebSocket;
    private authenticated = false;
    private pending = new Map<string, Pending>();
    private stopped = false;

    constructor(
        private readonly credentials: () => Promise<Credentials> = readDirectRelayCredentials,
        private readonly connect: (url: string) => WebSocket = url => new WebSocket(url),
        private readonly uuid: () => string = () => crypto.randomUUID(),
    ) {}

    async open(signal: AbortSignal): Promise<void> {
        if (this.socket || this.stopped) throw new Error('Scanner channel is already in use.');
        signal.throwIfAborted();
        const { port, token } = await this.credentials();
        signal.throwIfAborted();
        const clientId = `overlay-${this.uuid()}`;
        const socket = this.connect(`ws://127.0.0.1:${port}/overlay`);
        this.socket = socket;
        await new Promise<void>((resolve, reject) => {
            let settled = false;
            const finish = (error?: Error) => {
                if (settled) return;
                settled = true; clearTimeout(timer); signal.removeEventListener('abort', abort);
                if (error) { this.close(); reject(error); } else resolve();
            };
            const timer = setTimeout(() => finish(new Error('Scanner authentication timed out.')), 10000);
            const abort = () => finish(new Error('Scanner connection cancelled.'));
            signal.addEventListener('abort', abort, { once: true });
            if (signal.aborted) { abort(); return; }
            socket.onopen = () => {
                try { socket.send(JSON.stringify({ type: 'auth', token, clientId })); }
                catch { finish(new Error('Scanner authentication failed.')); }
            };
            socket.onmessage = event => {
                let message: any;
                try { message = JSON.parse(event.data); } catch { return; }
                if (!this.authenticated) {
                    if (message?.type !== 'authenticated' || message.clientId !== clientId) return;
                    this.authenticated = true; finish(); return;
                }
                if (message?.type === 'skill_scan_progress' && message.from === 'relay' && typeof message.data?.requestId === 'string' && typeof message.data?.stage === 'string') {
                    this.pending.get(message.data.requestId)?.progress?.(message.data.stage); return;
                }
                if (message?.type !== 'skill_scan_response' || message.from !== 'relay' || typeof message.data?.requestId !== 'string') return;
                const entry = this.pending.get(message.data.requestId);
                if (!entry) return;
                this.pending.delete(message.data.requestId); clearTimeout(entry.timer);
                if (typeof message.data.error === 'string' && message.data.error) entry.reject(new Error(message.data.error));
                else entry.resolve(message.data.result);
            };
            socket.onerror = () => { if (!this.authenticated) finish(new Error('Scanner connection failed.')); this.close(); };
            socket.onclose = () => { if (!this.authenticated) finish(new Error('Scanner connection closed.')); this.close(); };
        });
    }

    request(action: string, data: Record<string, unknown> = {}, progress?: (stage: string) => void): Promise<unknown> {
        const socket = this.socket;
        if (!this.authenticated || !socket || socket.readyState !== 1 || this.stopped) return Promise.reject(new Error('Scanner connection is unavailable.'));
        const requestId = this.uuid();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { this.close(); }, action === 'auto-calibrate' ? 210000 : ['map-catalog', 'map-list'].includes(action) ? 210000 : ['window-resize-drag', 'crafting-calibrate', 'crafting-read', 'mining-calibrate', 'mining-read', 'mining-subscribe', 'mining-next', 'primitive-ocr', 'primitive-ocr-frame', 'primitive-click', 'primitive-bind-regions', 'primitive-reference-button', 'primitive-read-rows', 'primitive-select-skill', 'primitive-verify-selected', 'primitive-open-panel', 'primitive-close-panel', 'primitive-read-value', 'primitive-increment', 'primitive-rearm'].includes(action) ? 90000 : action === 'primitive-find-panel' ? 30000 : 15000);
            this.pending.set(requestId, { resolve, reject, timer, progress });
            try { socket.send(JSON.stringify({ type: 'skill_scan_request', to: 'skill-scanner', data: { ...data, action, requestId } })); }
            catch { this.close(); }
        });
    }

    close(): void {
        if (this.stopped) return;
        this.stopped = true; this.authenticated = false;
        const socket = this.socket; this.socket = undefined;
        if (socket && socket.readyState < 2) socket.close();
        for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('Scanner connection closed; scan stopped.')); }
        this.pending.clear();
    }
}
