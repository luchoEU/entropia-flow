import type { Inventory } from '../../chrome-extension/src/common/state';
import type IAlarmManager from '../../chrome-extension/src/chrome/IAlarmManager';
import { AFTER_MANUAL_WAIT_SECONDS, ERROR_425, NORMAL_WAIT_SECONDS as MIN_REFRESH_SECONDS, STRING_NOT_READY, STRING_PLEASE_LOG_IN } from '../../chrome-extension/src/common/const';

type RefreshStatus = 'paused' | 'waiting' | 'refreshing' | 'connected' | 'error' | 'sign-in-required';

interface RefreshDependencies {
    alarm: IAlarmManager;
    request(signal: AbortSignal): Promise<Inventory>;
    save(inventory: Inventory): Promise<void>;
    onStatus(status: RefreshStatus, message?: string, nextRefreshAt?: number): void;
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
    private status: RefreshStatus = 'paused';
    private message?: string;

    private report(status: RefreshStatus, message?: string, nextRefreshAt?: number): void {
        this.status = status; this.message = message; this.deps.onStatus(status, message, nextRefreshAt);
    }

    constructor(private readonly deps: RefreshDependencies) {
        deps.alarm.listen(async () => {
            await this.refresh();
            return false;
        });
    }

    async start(intervalSeconds: number): Promise<void> {
        this.validateInterval(intervalSeconds);
        const stopping = this.stop();
        const generation = this.generation;
        await stopping;
        if (generation !== this.generation) return;
        const savedDeadline = await this.deps.loadDeadline?.();
        if (generation !== this.generation) return;
        if (typeof savedDeadline === 'number' && Number.isFinite(savedDeadline)) {
            this.nextAllowed = Math.max(this.nextAllowed, savedDeadline);
        }
        this.running = true;
        this.intervalSeconds = intervalSeconds;
        if (this.nextAllowed <= this.deps.now()) {
            await this.refresh();
        } else {
            this.report('waiting');
            await this.schedule();
        }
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
        const generation = ++this.generation;
        this.abort?.abort();
        await this.deps.alarm.end();
        await this.pending;
        if (generation === this.generation) this.report('paused');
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
        this.report('refreshing');
        // Reserve the minimum wait before contacting the service so a crash or
        // cancellation cannot immediately trigger another request on restart.
        this.nextAllowed = this.deps.now() + Math.max(this.intervalSeconds, MIN_REFRESH_SECONDS, manual ? AFTER_MANUAL_WAIT_SECONDS : 0) * 1000;
        try {
            await this.deps.saveDeadline?.(this.nextAllowed);
        } catch {
            if (this.isCurrent(generation)) {
                this.running = false;
                this.report('error', 'Could not save refresh timing. Please retry.');
            }
            return;
        }
        if (!this.isCurrent(generation)) return;
        try {
            const inventory = await this.deps.request(controller.signal);
            if (!this.isCurrent(generation)) return;
            if (inventory.log || !Array.isArray(inventory.itemlist)) {
                const message = inventory.log?.message || 'Invalid inventory response';
                if (message === STRING_PLEASE_LOG_IN) {
                    this.running = false;
                    this.report('sign-in-required', message);
                    return;
                }
                if (message === STRING_NOT_READY || message === ERROR_425) {
                    this.report('error', message);
                    return;
                }
                this.nextAllowed = this.deps.now() + Math.max(this.intervalSeconds, inventory.waitSeconds ?? 0, manual ? AFTER_MANUAL_WAIT_SECONDS : 0) * 1000;
                this.report('error', message);
            } else {
                await this.deps.save(inventory);
                if (!this.isCurrent(generation)) return;
                this.nextAllowed = this.deps.now() + Math.max(this.intervalSeconds, inventory.waitSeconds ?? 0, manual ? AFTER_MANUAL_WAIT_SECONDS : 0) * 1000;
                this.report('connected');
            }
        } catch {
            if (!this.isCurrent(generation)) return;
            this.nextAllowed = this.deps.now() + Math.max(this.intervalSeconds, manual ? AFTER_MANUAL_WAIT_SECONDS : 0) * 1000;
            this.report('error', 'Inventory refresh failed. Please retry.');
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
            this.report('error', 'Could not save refresh timing. Please retry.');
            throw error;
        }
        if (this.running) {
            const seconds = Math.max(1, Math.ceil((this.nextAllowed - this.deps.now()) / 1000));
            const deadline = this.deps.now() + seconds * 1000;
            try {
                await this.deps.alarm.start(seconds);
                if (this.running) this.report(this.status, this.message, deadline);
            } catch (error) {
                this.running = false;
                this.report('error', 'Could not schedule the next refresh. Please retry.');
                throw error;
            }
        }
    }
}

export { StandaloneRefresh };
export type { RefreshStatus };
