import { accountWorkerCommand } from './clientPlatform';
import { URL_MY_BALANCE_DATA, URL_MY_ITEMS_DATA } from '../../chrome-extension/src/common/const';

interface WorkerEvent {
    id: number;
    action: string;
    data?: string;
}

interface ProcessBridge {
    subscribe(handler: (event: WorkerEvent) => void): Promise<() => Promise<void>>;
    spawn(): Promise<number>;
    write(id: number, data: string): Promise<void>;
    terminate(id: number): Promise<void>;
}

interface Reply {
    id: string;
    status?: string;
    avatar?: string;
    httpCode?: number;
    body?: string;
    error?: string;
    warning?: string;
}

type AccountStatus = { status: 'signed-out' } | { status: 'connected'; avatar: string; warning?: string };

const MAX_BUFFER_SIZE = 16 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 35_000;

function neutralinoProcessBridge(): ProcessBridge {
    return {
        subscribe: async handler => {
            const listener = (event: CustomEvent) => handler(event.detail as WorkerEvent);
            await Neutralino.events.on('spawnedProcess', listener);
            return async () => { await Neutralino.events.off('spawnedProcess', listener); };
        },
        spawn: async () => (await Neutralino.os.spawnProcess(accountWorkerCommand())).id,
        write: (id, data) => Neutralino.os.updateSpawnedProcess(id, 'stdIn', data),
        terminate: id => Neutralino.os.updateSpawnedProcess(id, 'exit'),
    };
}

/** Isolated child-process transport. Session cookies stay in the worker. */
class StandaloneAccountWorker {
    private processId?: number;
    private unsubscribe?: () => Promise<void>;
    private buffer = '';
    private nextId = 0;
    private pending = new Map<string, { resolve: (reply: Reply) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();

    constructor(private readonly bridge: ProcessBridge = neutralinoProcessBridge()) {}

    async start(): Promise<void> {
        if (this.processId !== undefined) return;
        this.unsubscribe = await this.bridge.subscribe(event => this.onEvent(event));
        try {
            this.processId = await this.bridge.spawn();
        } catch (error) {
            await this.unsubscribe();
            this.unsubscribe = undefined;
            throw error;
        }
    }

    async status(): Promise<AccountStatus> {
        return this.toStatus(await this.send('status'));
    }

    async signIn(): Promise<AccountStatus> {
        return this.toStatus(await this.send('login'));
    }

    private toStatus(reply: Reply): AccountStatus {
        if (reply.status === 'signed-out') return { status: 'signed-out' };
        if (reply.status === 'connected' && typeof reply.avatar === 'string' && reply.avatar.trim()) {
            return { status: 'connected', avatar: reply.avatar.trim(), warning: reply.warning };
        }
        throw new Error('Invalid account status');
    }

    async signOut(): Promise<void> {
        await this.send('signout');
    }

    readonly request: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const operation = url === URL_MY_ITEMS_DATA ? 'inventory' : url === URL_MY_BALANCE_DATA ? 'balance' : undefined;
        if (!operation || (init?.method ?? 'GET').toUpperCase() !== 'POST') throw new Error('Unsupported account request');
        const reply = await this.send('request', operation, init?.signal ?? undefined);
        if (!reply.httpCode || reply.httpCode < 200 || reply.httpCode > 599) throw new Error('Invalid account response');
        return new Response([204, 205, 304].includes(reply.httpCode) ? null : reply.body ?? '', { status: reply.httpCode });
    };

    private async send(action: string, operation?: string, signal?: AbortSignal): Promise<Reply> {
        if (this.processId === undefined) throw new Error('Account worker is not running');
        if (signal?.aborted) throw new DOMException('Request cancelled', 'AbortError');
        const id = String(++this.nextId);
        const result = new Promise<Reply>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error('Account request timed out'));
            }, action === 'login' ? 15 * 60_000 : REQUEST_TIMEOUT_MS);
            this.pending.set(id, { resolve, reject, timer });
        });
        void result.catch(() => {});
        const abort = () => this.rejectOne(id, new DOMException('Request cancelled', 'AbortError'));
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
        if (!signal?.aborted) {
            try {
                await this.bridge.write(this.processId, JSON.stringify({ id, action, operation }) + '\n');
            } catch {
                this.rejectOne(id, new Error('Account worker is unavailable'));
            }
        }
        try { return await result; }
        finally { signal?.removeEventListener('abort', abort); }
    }

    private onEvent(event: WorkerEvent): void {
        if (event.id !== this.processId) return;
        if (event.action === 'exit') {
            this.processId = undefined;
            this.rejectAll(new Error('Account worker stopped'));
            return;
        }
        if (event.action !== 'stdOut' || typeof event.data !== 'string') return;
        this.buffer += event.data;
        if (this.buffer.length > MAX_BUFFER_SIZE) {
            this.buffer = '';
            this.rejectAll(new Error('Invalid account worker response'));
            return;
        }
        let newline: number;
        while ((newline = this.buffer.indexOf('\n')) !== -1) {
            const line = this.buffer.slice(0, newline);
            this.buffer = this.buffer.slice(newline + 1);
            let reply: Reply;
            try {
                reply = JSON.parse(line) as Reply;
                if (!reply || typeof reply.id !== 'string') throw new Error('Invalid reply');
            }
            catch { this.rejectAll(new Error('Invalid account worker response')); continue; }
            const entry = this.pending.get(reply.id);
            if (!entry) continue;
            clearTimeout(entry.timer);
            this.pending.delete(reply.id);
            if (reply.error) entry.reject(new Error(reply.error)); else entry.resolve(reply);
        }
    }

    private rejectOne(id: string, error: Error): void {
        const entry = this.pending.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.reject(error);
    }

    private rejectAll(error: Error): void {
        for (const id of this.pending.keys()) this.rejectOne(id, error);
    }

    async stop(): Promise<void> {
        const id = this.processId;
        this.processId = undefined;
        this.rejectAll(new Error('Account worker stopped'));
        this.buffer = '';
        if (id !== undefined) await this.bridge.terminate(id).catch(() => {});
        if (this.unsubscribe) await this.unsubscribe();
        this.unsubscribe = undefined;
    }
}

export { StandaloneAccountWorker };
export type { AccountStatus };
