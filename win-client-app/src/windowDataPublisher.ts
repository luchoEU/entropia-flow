import { STORE_STREAM, STORE_VER } from './const';
import { interpolate } from './utils';
import { markPublicationTiming, type ItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';

/** Stream publications are complete snapshots; nested values absent from one are gone. */
function receiveStreamSnapshot<T extends object>(current: T, snapshot: Partial<T>): T {
    return { ...current, ...snapshot };
}

/** Transport metadata is not stream data, including when a stream is empty. */
function stripDirectSnapshotMetadata(snapshot: any): any {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;
    const { __directEpoch, __directSequence, ...stream } = snapshot;
    return stream;
}

/** Publish each channel's data and version in order, without blocking other channels. */
class WindowDataPublisher {
    private readonly pending = new Map<string, Promise<void>>();
    constructor(private readonly write: (key: string, value: string) => Promise<void>) {}
    /** Periodic recovery copies are expendable while a newer write is queued. */
    sendIfIdle(name: string, version: number, data: unknown, serialized?: string): Promise<void> | undefined {
        if (this.pending.has(name)) return undefined;
        return this.send(name, version, data, undefined, serialized);
    }
    send(name: string, version: number, data: unknown, timing?: ItemActionTiming, serializedSnapshot?: string): Promise<void> {
        const start = performance.now();
        const serialized = serializedSnapshot ?? JSON.stringify(data);
        markPublicationTiming(timing, 'serialize', performance.now() - start);
        const queued = performance.now();
        const previous = this.pending.get(name) ?? Promise.resolve();
        const current = previous.catch(() => {}).then(async () => {
            markPublicationTiming(timing, 'queue', performance.now() - queued);
            let started = performance.now();
            await this.write(name, serialized);
            markPublicationTiming(timing, 'snapshot-write', performance.now() - started);
            started = performance.now();
            await this.write(interpolate(STORE_VER, name), version.toString());
            markPublicationTiming(timing, 'version-write', performance.now() - started);
        });
        this.pending.set(name, current);
        void current.then(() => { if (this.pending.get(name) === current) this.pending.delete(name); }, () => { if (this.pending.get(name) === current) this.pending.delete(name); });
        return current;
    }
}

/** Republish the latest stream independently of calculations and storage latency. */
class StreamPublicationTicker {
    private timer?: ReturnType<typeof setInterval>;
    private active = false;
    private generation = 0;
    private lastPublishedAt?: number;
    constructor(
        private readonly publish: () => void,
        private readonly schedule: (callback: () => void, interval: number) => ReturnType<typeof setInterval> = (callback, interval) => setInterval(callback, interval),
        private readonly cancel: (timer: ReturnType<typeof setInterval>) => void = timer => clearInterval(timer),
        private readonly now: () => number = () => performance.now(),
    ) {}
    start(): void {
        if (this.active) return;
        this.active = true;
        const generation = ++this.generation;
        this.timer = this.schedule(() => { if (this.generation === generation) this.pulse(); }, 50);
    }
    /** Native hosts can wake a throttled background web view without bypassing its session. */
    pulse(): void { if (this.active) { this.lastPublishedAt = this.now(); this.publish(); } }
    /** Coalesce native wakeups while allowing a prompt tick after a stall. */
    nativePulse(): void {
        if (this.active && (this.lastPublishedAt === undefined || this.now() - this.lastPublishedAt >= 40)) this.pulse();
    }
    stop(): void {
        this.active = false;
        this.lastPublishedAt = undefined;
        this.generation++;
        if (this.timer !== undefined) this.cancel(this.timer);
        this.timer = undefined;
    }
}

/** Stop an old main session after it observes a newer storage authority. */
class StreamPublicationAuthority {
    private active = false;
    private checking = false;
    private generation = 0;
    constructor(private readonly read: () => Promise<string>, private readonly expected: string, private readonly superseded: () => void) {}
    start(): void { this.active = true; this.checking = false; this.generation++; }
    stop(): void { this.active = false; this.checking = false; this.generation++; }
    check(): void {
        if (!this.active || this.checking) return;
        this.checking = true;
        const generation = this.generation;
        void Promise.resolve().then(() => this.read()).then(value => {
            if (this.active && this.generation === generation && value !== this.expected) {
                this.stop();
                this.superseded();
            }
        }).catch(() => { /* Retry an unavailable authority read on the next tick. */ }).finally(() => {
            if (this.generation === generation) this.checking = false;
        });
    }
}

/** Bound repeated recovery writes while retaining immediate changed and offline copies. */
class RecoverySnapshotSchedule {
    private last?: { snapshot: unknown; at: number; version: number };
    constructor(private readonly now: () => number = () => performance.now(), private readonly intervalMs = 200) {}
    eligible(snapshot: unknown, ready: boolean): boolean {
        return !ready || !this.last || this.last.snapshot !== snapshot || this.now() - this.last.at >= this.intervalMs;
    }
    queued(snapshot: unknown, version: number): void { this.last = { snapshot, at: this.now(), version }; }
    failed(version: number): void { if (this.last?.version === version) this.last = undefined; }
}

/** Send the current snapshot directly and queue an expendable recovery copy. */
function publishContinuousStream(
    version: number,
    snapshot: unknown,
    relay: { readonly ready?: boolean; publish(sequence: number, value: unknown, timing?: ItemActionTiming, unchanged?: boolean): { snapshot: unknown; serializedSnapshot?: string } },
    storage: WindowDataPublisher,
    onFailure: (error: unknown) => void,
    schedule?: RecoverySnapshotSchedule,
): void {
    try {
        const stamped = relay.publish(version, snapshot, undefined, true);
        if (schedule && !schedule.eligible(snapshot, relay.ready === true)) return;
        const recovery = storage.sendIfIdle(STORE_STREAM, version, stamped.snapshot, stamped.serializedSnapshot);
        if (recovery) {
            schedule?.queued(snapshot, version);
            void recovery.catch(error => { schedule?.failed(version); onFailure(error); });
        }
    } catch (error) { onFailure(error); }
}
export { RecoverySnapshotSchedule, StreamPublicationAuthority, StreamPublicationTicker, WindowDataPublisher, publishContinuousStream, receiveStreamSnapshot, stripDirectSnapshotMetadata };
