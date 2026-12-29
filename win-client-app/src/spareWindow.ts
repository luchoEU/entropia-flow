/** One hidden, preloaded overlay for New Window. Contract: spec/client-spare-window.md */

export const SPARE_CHECK_MS = 30000;
export const SPARE_HEARTBEAT_MS = 10000;
export const SPARE_RECORD_KEY = 'spare-window';
export const spareShownKey = (launchId: string) => `spare-shown-${launchId}`;
/** The Mac window library keeps a spare off screen until its title is this value. */
export const SPARE_RELEASE_TITLE = 'Entropia Flow Spare Show';
const CREATE_AT = 25, CLOSE_BELOW = 15, IDENTIFY_MS = 30000, SHOW_MS = 2000, REPLACE_MS = 3000, MAX_FAILURES = 3;

/** Whether the main client still wants this hidden window; two misses in a row close it. */
export function spareWanted(record: string, launchId: string, now: number): boolean {
    const value = JSON.parse(record) as { time: number; launchIds: string[] };
    return now - value.time < SPARE_HEARTBEAT_MS * 4 && value.launchIds.includes(launchId);
}

export interface MemoryReading { available: number; critical: boolean }

export function parseMacMemory(output: string): MemoryReading {
    const values = output.trim().split(/\s+/).map(Number);
    if (values.length !== 2 || !values.every(Number.isFinite)) throw new Error('Unreadable memory status');
    return { available: values[0], critical: values[1] >= 4 };
}

export function parseWindowsMemory(output: string): MemoryReading {
    const [free, total] = output.trim().split(/\s+/).map(Number);
    if (!Number.isFinite(free) || !(total > 0)) throw new Error('Unreadable memory status');
    return { available: free / total * 100, critical: false };
}

export interface SpareWindowPlatform {
    memory(): Promise<MemoryReading>;
    /** Settings that apply only when a window is created. */
    signature(): Promise<string>;
    open(launchId: string): Promise<void>;
    /** Calculate the hidden window's menu data; the launch ID is its overlay ID. */
    prepare(launchId: string): Promise<void>;
    /** Drop the data of a spare that will not be shown. */
    release(launchId: string): void;
    /** The launches that may stay alive while hidden. */
    publish(launchIds: string[]): Promise<void>;
    show(pid: number, launchId: string): Promise<void>;
    waitShown(launchId: string, timeoutMs: number): Promise<boolean>;
    alive(pid: number): Promise<boolean>;
    kill(pid: number): Promise<void>;
    newId(): string;
    now(): number;
    later(callback: () => void, delayMs: number): void;
    log(message: string): void;
}

interface Spare { launchId: string; signature: string; created: number; pid?: number }

export class SpareWindow {
    private current?: Spare;
    private showing?: string;
    private readonly launches = new Set<string>();
    private failures = 0;
    private stopped = false;
    private checking?: Promise<void>;

    constructor(private readonly platform: SpareWindowPlatform) {}

    /** Publish which spare is wanted; a hidden window that is not listed closes itself. */
    heartbeat(): Promise<void> {
        const ids = [this.current?.launchId, this.showing].filter((id): id is string => !!id);
        return this.platform.publish(ids).catch(() => this.platform.log('Could not publish the spare window'));
    }

    check(): Promise<void> {
        return this.checking ??= this.checkOnce().finally(() => { this.checking = undefined; });
    }

    private async checkOnce(): Promise<void> {
        if (this.stopped || this.showing) return;
        const memory = await this.platform.memory().catch(() => undefined);
        if (!memory || memory.critical || memory.available < CLOSE_BELOW) { await this.discard(); return; }
        const signature = await this.platform.signature();
        const held = this.current;
        if (held) {
            if (held.signature !== signature) await this.discard();
            else if (held.pid === undefined ? this.platform.now() - held.created > IDENTIFY_MS : !await this.platform.alive(held.pid).catch(() => true)) {
                await this.fail('The spare window stopped responding', held);
            } else if (held.pid !== undefined) this.failures = 0;
        }
        if (this.stopped || this.showing || this.current || memory.available < CREATE_AT || this.failures >= MAX_FAILURES) return;
        const next: Spare = { launchId: this.platform.newId(), signature, created: this.platform.now() };
        this.current = next;
        this.launches.add(next.launchId);
        try {
            await this.heartbeat();
            // Without prepared data the spare still opens; its menu fills in once shown.
            await this.platform.prepare(next.launchId).catch(() => this.platform.log('Could not prepare the spare window menu'));
            await this.platform.open(next.launchId);
        } catch { await this.fail('Could not create the spare window', next); }
    }

    /** True when the launch is a spare, which gets no initialization until it is used. */
    identify(pid: number, launchId: string): boolean {
        if (!this.launches.has(launchId)) return false;
        if (this.current?.launchId === launchId) this.current.pid = pid;
        else if (this.showing !== launchId) void this.kill(pid);
        return true;
    }

    /** True when the spare appeared; otherwise the caller opens a window normally. */
    async activate(): Promise<boolean> {
        const spare = this.current;
        if (this.stopped || this.showing || spare?.pid === undefined) return false;
        this.current = undefined;
        this.showing = spare.launchId;
        const pid = spare.pid;
        try {
            if (spare.signature !== await this.platform.signature()) { this.platform.release(spare.launchId); await this.kill(pid); return false; }
            await this.platform.show(pid, spare.launchId);
            if (await this.platform.waitShown(spare.launchId, SHOW_MS)) {
                this.failures = 0;
                // Ordinary from now on: no longer claimed or closed as a spare.
                this.launches.delete(spare.launchId);
                return true;
            }
            this.failures++;
            this.platform.log('The spare window did not appear');
        } catch {
            this.failures++;
            this.platform.log('Could not show the spare window');
        } finally {
            this.showing = undefined;
            this.platform.later(() => { void this.check(); }, REPLACE_MS);
        }
        this.platform.release(spare.launchId);
        await this.kill(pid);
        return false;
    }

    async stop(): Promise<void> {
        this.stopped = true;
        await this.checking?.catch(() => {});
        await this.discard();
    }

    private async fail(message: string, spare: Spare): Promise<void> {
        if (this.current !== spare) return;
        this.failures++;
        this.platform.log(message);
        await this.discard();
    }

    private async discard(): Promise<void> {
        const spare = this.current;
        this.current = undefined;
        if (spare) this.platform.release(spare.launchId);
        await this.heartbeat();
        if (spare?.pid !== undefined) await this.kill(spare.pid);
    }

    private kill(pid: number): Promise<void> {
        return this.platform.kill(pid).catch(() => this.platform.log('Could not close the spare window'));
    }
}
