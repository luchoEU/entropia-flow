import type IAlarmManager from '../../chrome-extension/src/chrome/IAlarmManager';
import type { TimeLeft } from '../../chrome-extension/src/common/state';

const MAX_TIMER_MS = 2_147_483_647;

interface AlarmClock {
    now(): number;
    setTimeout(callback: () => void, delay: number): ReturnType<typeof setTimeout>;
    clearTimeout(timer: ReturnType<typeof setTimeout>): void;
}

const defaultClock: AlarmClock = {
    now: () => Date.now(),
    setTimeout: (callback, delay) => setTimeout(callback, delay),
    clearTimeout: timer => clearTimeout(timer),
};

/** One alarm in the existing hidden application window. */
class StandaloneAlarm implements IAlarmManager {
    private timer?: ReturnType<typeof setTimeout>;
    private deadline?: number;
    private period?: number;
    private generation = 0;
    private callback?: () => Promise<boolean>;

    constructor(private readonly clock: AlarmClock = defaultClock) {}

    listen(callback: () => Promise<boolean>): void {
        this.callback = callback;
    }

    async start(periodInSeconds: number): Promise<void> {
        if (!Number.isFinite(periodInSeconds) || periodInSeconds <= 0) {
            throw new Error('Alarm period must be a positive number');
        }
        if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
        const generation = ++this.generation;
        this.period = periodInSeconds * 1000;
        this.deadline = this.clock.now() + this.period;
        this.schedule(generation);
    }

    private schedule(generation: number): void {
        if (this.deadline === undefined) return;
        const delay = Math.min(MAX_TIMER_MS, Math.max(0, this.deadline - this.clock.now()));
        this.timer = this.clock.setTimeout(() => { void this.fire(generation); }, delay);
    }

    private async fire(generation: number): Promise<void> {
        if (generation !== this.generation || this.deadline === undefined) return;
        this.timer = undefined;
        if (this.clock.now() < this.deadline) {
            this.schedule(generation);
            return;
        }
        try {
            const repeat = await this.callback?.() ?? false;
            if (generation !== this.generation) return;
            if (repeat && this.period !== undefined) {
                this.deadline = this.clock.now() + this.period;
                this.schedule(generation);
            } else {
                await this.end();
            }
        } catch (error) {
            if (generation === this.generation) await this.end();
            console.error('Standalone alarm failed', error);
        }
    }

    async end(): Promise<boolean> {
        const active = this.deadline !== undefined;
        ++this.generation;
        if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
        this.timer = undefined;
        this.deadline = undefined;
        this.period = undefined;
        return active;
    }

    async isActive(): Promise<boolean> {
        return this.deadline !== undefined;
    }

    async getScheduledTime(): Promise<number | undefined> {
        return this.deadline;
    }

    async getTimeLeft(): Promise<TimeLeft | undefined> {
        if (this.deadline === undefined) return undefined;
        const seconds = Math.max(0, Math.floor((this.deadline - this.clock.now()) / 1000));
        return { minutes: Math.floor(seconds / 60), seconds: seconds % 60 };
    }
}

export { StandaloneAlarm };
