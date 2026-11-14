import { StandaloneAccountWorker, type AccountStatus } from './standaloneAccountWorker';
import { StandaloneBackend } from './standaloneBackend';
import { StandaloneStorage } from './standaloneStorage';
import type { Inventory } from '../../chrome-extension/src/common/state';
import type { RefreshStatus } from './standaloneRefresh';

interface AccountState {
    status: string;
    avatar?: string;
    message?: string;
    lastUpdated?: number;
    nextRefreshAt?: number;
    monitoring: boolean;
    intervalSeconds: number;
}

interface AccountWorker {
    start(): Promise<void>;
    stop(): Promise<void>;
    signIn(): Promise<AccountStatus>;
    status?(): Promise<AccountStatus>;
    signOut?(): Promise<void>;
    request: typeof fetch;
}

interface AccountBackend {
    loadInventory(): Promise<Inventory[]>;
    loadLatestInventoryDate?(): Promise<number | undefined>;
    getInventoryManager(): unknown;
    getViewSettings?(): unknown;
    start(intervalSeconds: number): Promise<void>;
    stop(): Promise<void>;
    setInterval(intervalSeconds: number): Promise<void>;
    requestRefresh(): Promise<void>;
}

interface AccountOptions {
    settings: StandaloneStorage;
    makeWorker(): AccountWorker;
    makeBackend(avatar: string, worker: AccountWorker, status: (value: RefreshStatus, message?: string, nextRefreshAt?: number) => void, inventory: (value: Inventory[]) => void, inventorySummary?: (lastUpdated?: number) => void): AccountBackend;
    setStream(avatar?: string, manager?: unknown, viewSettings?: unknown): Promise<void>;
    onState(state: AccountState): void;
}

class StandaloneAccountController {
    private worker?: AccountWorker;
    private backend?: AccountBackend;
    private generation = 0;
    private signingIn = false;
    private signingOut?: Promise<void>;
    private savedView?: { avatar: string; backend: AccountBackend; lastUpdated?: number };
    private state: AccountState = { status: 'signed-out', monitoring: true, intervalSeconds: 60 };

    constructor(private readonly options: AccountOptions) {}

    async initialize(): Promise<void> {
        const saved = await this.options.settings.get('monitoring') as { enabled?: boolean; intervalSeconds?: number } | undefined;
        this.state.monitoring = saved?.enabled !== false;
        this.state.intervalSeconds = typeof saved?.intervalSeconds === 'number' && Number.isFinite(saved.intervalSeconds) && saved.intervalSeconds >= 60 ? saved.intervalSeconds : 60;
        const avatar = await this.options.settings.get('lastAvatar');
        if (typeof avatar === 'string' && avatar.trim() === avatar && avatar.split(/\s+/).length >= 2) {
            const worker = this.options.makeWorker();
            const backend = this.options.makeBackend(avatar, worker, () => {}, () => {}, () => {});
            const lastUpdated = await this.latestInventoryDate(backend);
            this.savedView = { avatar, backend, lastUpdated };
            this.publish({ avatar, lastUpdated });
            await this.options.setStream(avatar, backend.getInventoryManager(), backend.getViewSettings?.());
        } else {
            this.publish();
        }
        const worker = this.options.makeWorker();
        if (worker.status) await this.connect(true, worker);
    }

    private publish(update: Partial<AccountState> = {}): void {
        this.state = { ...this.state, ...update };
        this.options.onState({ ...this.state });
    }

    private async latestInventoryDate(backend: AccountBackend): Promise<number | undefined> {
        if (backend.loadLatestInventoryDate) return backend.loadLatestInventoryDate();
        const history = await backend.loadInventory();
        return [...history].reverse().find(item => !item.log && Array.isArray(item.itemlist))?.meta.date;
    }

    async signIn(): Promise<void> {
        await this.signingOut;
        await this.connect(false);
    }

    private async connect(restore: boolean, initialWorker?: AccountWorker): Promise<void> {
        if (this.signingIn) return;
        this.signingIn = true;
        const generation = ++this.generation;
        this.publish({ status: 'signing-in', message: undefined, nextRefreshAt: undefined });
        let worker: AccountWorker | undefined;
        try {
            await this.backend?.stop();
            this.backend = undefined;
            await this.worker?.stop();
            if (generation !== this.generation) return;
            worker = initialWorker ?? this.options.makeWorker();
            this.worker = worker;
            await worker.start();
            if (generation !== this.generation) { await worker.stop(); return; }
            const account = restore ? await worker.status!() : await worker.signIn();
            if (generation !== this.generation) { await worker.stop(); return; }
            if (account.status !== 'connected') {
                if (restore) { await worker.stop(); this.worker = undefined; this.publish({ status: 'signed-out' }); return; }
                throw new Error('Sign-in was not completed');
            }
            const updateInventoryDate = (lastUpdated?: number) => {
                if (generation !== this.generation || lastUpdated === undefined) return;
                if (this.savedView?.avatar === account.avatar) this.savedView.lastUpdated = lastUpdated;
                this.publish({ lastUpdated });
            };
            const backend = this.options.makeBackend(account.avatar, worker,
                (status, message, nextRefreshAt) => {
                    if (generation === this.generation) this.publish({ status, message: message ?? account.warning, nextRefreshAt });
                },
                list => {
                    const latest = [...list].reverse().find(item => !item.log && Array.isArray(item.itemlist));
                    updateInventoryDate(latest?.meta.date);
                }, updateInventoryDate);
            this.backend = backend;
            const lastUpdated = await this.latestInventoryDate(backend);
            if (generation !== this.generation) { await backend.stop(); return; }
            await this.options.settings.set('lastAvatar', account.avatar);
            if (generation !== this.generation) { await backend.stop(); return; }
            this.savedView = { avatar: account.avatar, backend, lastUpdated };
            this.publish({ status: this.state.monitoring ? 'waiting' : 'paused', avatar: account.avatar, lastUpdated, message: account.warning });
            // Start eligible account refreshes while the local stream is initializing.
            await Promise.all([
                this.options.setStream(account.avatar, backend.getInventoryManager(), backend.getViewSettings?.()),
                this.state.monitoring ? backend.start(this.state.intervalSeconds) : Promise.resolve(),
            ]);
            if (generation !== this.generation) { await backend.stop(); return; }
        } catch {
            await this.backend?.stop().catch(() => {});
            await worker?.stop().catch(() => {});
            if (generation === this.generation) {
                this.worker = undefined;
                this.backend = undefined;
                this.publish({ status: 'signed-out', avatar: this.savedView?.avatar, lastUpdated: this.savedView?.lastUpdated, nextRefreshAt: undefined, message: restore ? 'Saved sign-in could not be restored. Restart to retry, or sign in again.' : 'Sign-in was cancelled or could not be completed.' });
                await this.options.setStream(this.savedView?.avatar, this.savedView?.backend.getInventoryManager(), this.savedView?.backend.getViewSettings?.()).catch(() => {});
            }
        } finally {
            this.signingIn = false;
        }
    }

    async signOut(): Promise<void> {
        if (this.signingOut) return this.signingOut;
        const task = this.finishSignOut();
        this.signingOut = task;
        try { await task; } finally { if (this.signingOut === task) this.signingOut = undefined; }
    }

    private async finishSignOut(): Promise<void> {
        const generation = ++this.generation;
        const backend = this.backend;
        this.backend = undefined;
        const worker = this.worker;
        this.worker = undefined;
        this.publish({ status: 'signed-out', avatar: this.savedView?.avatar, lastUpdated: this.state.lastUpdated, message: undefined, nextRefreshAt: undefined });
        await backend?.stop();
        await worker?.stop();
        if (generation !== this.generation) return;
        const cleanup = this.options.makeWorker();
        if (cleanup.signOut) {
            try {
                await cleanup.start();
                await cleanup.signOut();
            } catch {
                if (generation === this.generation) this.publish({ status: 'sign-out-failed', message: 'The saved sign-in could not be removed. Please retry sign-out.' });
            } finally { await cleanup.stop(); }
        }
    }

    async setMonitoring(enabled: boolean): Promise<void> {
        await this.options.settings.set('monitoring', { enabled, intervalSeconds: this.state.intervalSeconds });
        this.publish({ monitoring: enabled });
        if (this.backend) {
            if (enabled) await this.backend.start(this.state.intervalSeconds);
            else await this.backend.stop();
        }
    }

    async setInterval(seconds: number): Promise<void> {
        if (!Number.isFinite(seconds) || seconds < 60) throw new Error('Refresh interval must be at least 60 seconds');
        if (this.backend) await this.backend.setInterval(seconds);
        await this.options.settings.set('monitoring', { enabled: this.state.monitoring, intervalSeconds: seconds });
        this.publish({ intervalSeconds: seconds });
    }

    async refresh(): Promise<void> {
        await this.backend?.requestRefresh();
    }

    reportError(): void {
        this.publish({ status: 'error', message: 'Account action failed. Please try again.', nextRefreshAt: undefined });
    }

    async stop(): Promise<void> {
        ++this.generation;
        await this.backend?.stop();
        this.backend = undefined;
        await this.worker?.stop();
        this.worker = undefined;
    }
}

export { StandaloneAccountController, StandaloneAccountWorker, StandaloneBackend };
export type { AccountState };
