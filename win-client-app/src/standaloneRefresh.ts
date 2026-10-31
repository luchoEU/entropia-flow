import type { Inventory } from '../../chrome-extension/src/common/state';
import type IAlarmManager from '../../chrome-extension/src/chrome/IAlarmManager';
import { AFTER_MANUAL_WAIT_SECONDS, NORMAL_WAIT_SECONDS as MIN_REFRESH_SECONDS, STRING_PLEASE_LOG_IN } from '../../chrome-extension/src/common/const';

type RefreshStatus = 'paused' | 'waiting' | 'refreshing' | 'connected' | 'error' | 'sign-in-required';

interface RefreshDependencies {
    alarm: IAlarmManager;
    request(signal: AbortSignal): Promise<Inventory>;
    save(inventory: Inventory): Promise<void>;
    onStatus(status: RefreshStatus, message?: string): void;
    now(): number;
    loadDeadline?(): Promise<number | undefined>;
    saveDeadline?(deadline: number): Promise<void>;
}

/** Coordinates one active avatar's standalone inventory refreshes. */
class StandaloneRefresh {
    private running = false;
    private intervalSeconds = MIN_REFRESH_SECONDS;
    private nextAllowed = 0;
    private generation = 0;
    private abort?: AbortController;
    private pending?: Promise<void>;

    constructor(private readonly deps: RefreshDependencies) {
        deps.alarm.listen(async () => {
            await this.refresh();
            return false;
        });
    }

    async start(intervalSeconds: number): Promise<void> {
        this.validateInterval(intervalSeconds);
        await this.stop();
        const savedDeadline = await this.deps.loadDeadline?.();
        if (typeof savedDeadline === 'number' && Number.isFinite(savedDeadline)) {
            this.nextAllowed = Math.max(this.nextAllowed, savedDeadline);
        }
        this.running = true;
        this.intervalSeconds = intervalSeconds;
        this.nextAllowed = Math.max(this.nextAllowed, this.deps.now() + MIN_REFRESH_SECONDS * 1000);
        this.deps.onStatus('waiting');
        await this.schedule();
    }

    async setInterval(intervalSeconds: number): Promise<void> {
        this.validateInterval(intervalSeconds);
        this.intervalSeconds = intervalSeconds;
        if (this.running) {
            this.nextAllowed = Math.max(this.nextAllowed, this.deps.now() + intervalSeconds * 1000);
            await this.schedule();
        }
    }

    private validateInterval(intervalSeconds: number): void {
        if (!Number.isFinite(intervalSeconds) || intervalSeconds < MIN_REFRESH_SECONDS) {
            throw new Error(`Refresh interval must be at least ${MIN_REFRESH_SECONDS} seconds`);
        }
    }

    async stop(): Promise<void> {
        this.running = false;
        ++this.generation;
        this.abort?.abort();
        await this.deps.alarm.end();
        await this.pending;
        this.deps.onStatus('paused');
    }

    async refresh(manual = false): Promise<void> {
        if (!this.running) return;
        if (this.pending) return this.pending;
        if (this.deps.now() < this.nextAllowed) {
            await this.schedule();
            return;
        }
        const generation = this.generation;
        const controller = new AbortController();
        this.abort = controller;
        const operation = this.runRefresh(generation, controller, manual);
        this.pending = operation;
        try {
            await operation;
        } finally {
            if (this.pending === operation) this.pending = undefined;
            if (this.abort === controller) this.abort = undefined;
        }
    }

    private async runRefresh(generation: number, controller: AbortController, manual: boolean): Promise<void> {
        this.deps.onStatus('refreshing');
        try {
            const inventory = await this.deps.request(controller.signal);
            if (!this.isCurrent(generation)) return;
            if (inventory.log || !Array.isArray(inventory.itemlist)) {
                const message = inventory.log?.message || 'Invalid inventory response';
                if (message === STRING_PLEASE_LOG_IN) {
                    this.running = false;
                    this.deps.onStatus('sign-in-required', message);
                    return;
                }
                this.nextAllowed = this.deps.now() + Math.max(this.intervalSeconds, inventory.waitSeconds ?? 0, manual ? AFTER_MANUAL_WAIT_SECONDS : 0) * 1000;
                this.deps.onStatus('error', message);
            } else {
                await this.deps.save(inventory);
                if (!this.isCurrent(generation)) return;
                this.nextAllowed = this.deps.now() + Math.max(this.intervalSeconds, inventory.waitSeconds ?? 0, manual ? AFTER_MANUAL_WAIT_SECONDS : 0) * 1000;
                this.deps.onStatus('connected');
            }
        } catch {
            if (!this.isCurrent(generation)) return;
            this.nextAllowed = this.deps.now() + Math.max(this.intervalSeconds, manual ? AFTER_MANUAL_WAIT_SECONDS : 0) * 1000;
            this.deps.onStatus('error', 'Inventory refresh failed. Please retry.');
        }
        if (this.isCurrent(generation)) await this.schedule();
    }

    private isCurrent(generation: number): boolean {
        return this.running && this.generation === generation;
    }

    private async schedule(): Promise<void> {
        if (!this.running) return;
        try {
            await this.deps.saveDeadline?.(this.nextAllowed);
        } catch (error) {
            this.running = false;
            this.deps.onStatus('error', 'Could not save refresh timing. Please retry.');
            throw error;
        }
        if (this.running) await this.deps.alarm.start(Math.max(1, Math.ceil((this.nextAllowed - this.deps.now()) / 1000)));
    }
}

export { StandaloneRefresh };
export type { RefreshStatus };
