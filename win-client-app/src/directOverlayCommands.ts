/** Commands whose existing window dispatcher is safe to invoke from a direct overlay. */
const local = new Set([
    'overlay-instance-request', 'overlay-geometry-request', 'overlay-role-request', 'hunter-item-action-request', 'refined-markup-request',
    'voice-request', 'angler-delete-request', 'open-layout-manager', 'open-design-system', 'create-design-system-editor', 'create-layout-editor',
    'edit-layout', 'open-layout-chat', 'open-layout-diff', 'assign-layout-author', 'set-layout-specification', 'set-layout-settings', 'set-layout-purpose', 'rename-layout-from-overview', 'clone-layout-from-overview',
    'focus-or-open-layout-overlay', 'delete-layout-from-overview', 'open-layout-overlay', 'overview-closed',
    'menu', 'identify', 'overlay-focused', 'layout-changed', 'layout-closed', 'retry-standalone-stream',
]);

export function isDirectOverlayCommand(type: unknown, destination: unknown): boolean {
    if (typeof type !== 'string' || typeof destination !== 'string' || !/^[a-z][a-z0-9_-]{0,79}$/.test(type)) return false;
    if (destination === 'entropia-flow-client') return local.has(type);
    if (destination === 'chrome-extension') return true;
    return destination === 'ocr' && type === 'ocr_request';
}

/** Serialize direct and storage dispatch without poisoning later work after failure. */
export class WindowDispatchQueue {
    private pending: Promise<unknown> = Promise.resolve();
    run<T>(operation: () => Promise<T>): Promise<T> {
        const current = this.pending.catch(() => {}).then(operation);
        this.pending = current;
        return current;
    }
}

/** Independent window launches do not need to wait for unrelated long-running actions. */
export function dispatchDirectWindowCommand<T>(queue: WindowDispatchQueue, type: string, destination: string, payload: any, operation: () => Promise<T>): Promise<T> {
    const independent = (type === 'edit-layout' || type === 'open-layout-chat') && destination === 'entropia-flow-client' &&
        typeof payload?.id === 'string' && !!payload.id && typeof payload?.requestId === 'string' && /^[a-f0-9-]{36}$/.test(payload.requestId);
    return independent ? Promise.resolve().then(operation) : queue.run(operation);
}

/** Keep a bounded polling fallback while direct notifications are available. */
export class AdaptiveStoragePoll {
    private last = -Infinity;
    due(now: number, connected: boolean): boolean {
        if (now < this.last || now - this.last >= (connected ? 1000 : 250)) { this.last = now; return true; }
        return false;
    }
}

/** Preserve the normal timer cadence except for Mac's connected fallback. */
export class WindowStoragePoll {
    private readonly adaptive = new AdaptiveStoragePoll();
    due(now: number, platform: string, connected: boolean): boolean {
        if (platform !== 'Darwin') return true;
        if (connected) return this.adaptive.due(now, true);
        this.adaptive.due(now, false);
        return true;
    }
}

/** Summarize timer scheduling gaps without logging individual samples. */
export class EventLoopDelay {
    private maximum = 0;
    constructor(private readonly intervalMs: number, private last: number) {}
    observe(now: number): void {
        if (!Number.isFinite(now)) return;
        this.maximum = Math.max(this.maximum, now - this.last - this.intervalMs);
        this.last = now;
    }
    get maximumMs(): number { return Math.max(0, Math.round(this.maximum)); }
}

/** Explicit wakes request another pass; periodic ticks do not prolong an active pass. */
export class WindowMessagePoll {
    private active?: Promise<void>;
    private queued?: Promise<void>;
    constructor(private readonly pass: () => Promise<void>) {}
    private start(): Promise<void> {
        const pending = Promise.resolve().then(() => this.pass());
        this.active = pending;
        void pending.finally(() => { if (this.active === pending) this.active = undefined; }).catch(() => {});
        return pending;
    }
    request(): Promise<void> {
        if (!this.active) return this.start();
        if (this.queued) return this.queued;
        const pending = this.active.then(() => {
            if (this.queued === pending) this.queued = undefined;
            return this.start();
        });
        this.queued = pending;
        void pending.catch(() => { if (this.queued === pending) this.queued = undefined; });
        return pending;
    }
    periodic(): Promise<void> { return this.active ?? this.request(); }
}

/** A wake may precede storage visibility; retry briefly without extending normal polling. */
export class InitializationWakeBurst {
    private readonly timers = new Set<ReturnType<typeof setTimeout>>();
    constructor(private readonly complete: () => boolean, private readonly check: () => void,
        private readonly schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout> = (callback, delay) => setTimeout(callback, delay),
        private readonly cancel: (timer: ReturnType<typeof setTimeout>) => void = timer => clearTimeout(timer)) {}
    start(): void {
        if (this.complete() || this.timers.size) return;
        for (const delay of [15, 35, 70]) {
            const timer = this.schedule(() => {
                this.timers.delete(timer);
                if (this.complete()) { this.stop(); return; }
                this.check();
            }, delay);
            this.timers.add(timer);
        }
    }
    stop(): void { for (const timer of this.timers) this.cancel(timer); this.timers.clear(); }
}

/** Consume one initialization record while its storage cleanup proceeds independently. */
export class WindowInitializationPoll {
    private accepted = false;
    private committed = false;
    private cleaned = false;
    private offeredToken?: string;
    constructor(private readonly read: () => Promise<string>, private readonly remove: () => Promise<void>, private readonly onAccept: (value: string) => void) {}
    get complete(): boolean { return this.cleaned; }
    acceptOffered(value: string, token: string): boolean {
        if (this.cleaned) return false;
        if (this.accepted) return this.offeredToken === token;
        this.accepted = true;
        this.offeredToken = token;
        this.onAccept(value);
        return true;
    }
    settleOffered(token: string): boolean {
        if (this.cleaned || this.committed || this.offeredToken !== token) return false;
        this.cleaned = true;
        return true;
    }
    acceptCommitted(value: string): void {
        if (this.cleaned) return;
        this.committed = true;
        if (this.accepted) return;
        this.accepted = true;
        this.onAccept(value);
    }
    async pass(): Promise<void> {
        if (this.cleaned) return;
        if (!this.committed) {
            const value = await this.read();
            if (this.cleaned) return;
            this.acceptCommitted(value);
        }
        await this.remove();
        this.cleaned = true;
    }
}

/** A confirmed duplicate can be removed without blocking the ordered command stream. */
export class DuplicateStoredMessages {
    private readonly pending = new Set<string>();
    has(key: string): boolean { return this.pending.has(key); }
    discard(key: string, remove: (key: string) => Promise<void>): boolean {
        if (this.pending.has(key)) return true;
        this.pending.add(key);
        void Promise.resolve().then(() => remove(key)).catch(error => console.warn('Could not remove duplicate window message', error)).finally(() => this.pending.delete(key));
        return true;
    }
}

type CompactIdentification = { timestamp: string; sequence: number; pid: number; launchId: string };
function parseCompactIdentification(key: string): CompactIdentification | undefined {
    const match = /^message-([0-9a-z]{8})-([0-9a-z]{2})([0-9a-z]{4})([0-9a-z]{25})$/.exec(key);
    if (!match) return undefined;
    try {
        let value = 0n;
        for (const char of match[4]) value = value * 36n + BigInt(parseInt(char, 36));
        const hex = value.toString(16).padStart(32, '0');
        if (hex.length !== 32 || value.toString(36).padStart(25, '0') !== match[4]) return undefined;
        const launchId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        const pid = parseInt(match[3], 36);
        return pid > 0 ? { timestamp: String(parseInt(match[1], 36)).padStart(13, '0'), sequence: parseInt(match[2], 36), pid, launchId } : undefined;
    } catch { return undefined; }
}

/** Preserve the full launch identity within Neutralino's 50-character key limit. */
export function compactIdentificationKey(key: string, sequence: number, pid: unknown, launchId: unknown): string {
    const match = /^message-(\d{13})-\d{10}-\d+$/.exec(key);
    if (!match || !Number.isSafeInteger(sequence) || sequence < 0 || sequence >= 36 ** 2 || !Number.isSafeInteger(pid) || (pid as number) <= 0 || (pid as number) >= 36 ** 4 || typeof launchId !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(launchId)) return key;
    const time = Number(match[1]).toString(36);
    if (time.length > 8) return key;
    const token = BigInt(`0x${launchId.replace(/-/g, '')}`).toString(36).padStart(25, '0');
    return `message-${time.padStart(8, '0')}-${sequence.toString(36).padStart(2, '0')}${(pid as number).toString(36).padStart(4, '0')}${token}`;
}

export function confirmedIdentificationKey(key: string, initialized: (pid: number, launchId: string) => boolean): boolean {
    const parsed = parseCompactIdentification(key);
    return !!parsed && initialized(parsed.pid, parsed.launchId);
}

/** Normalize compact sequence numbers before merging them with legacy keys. */
export function windowMessageSortKey(key: string): string {
    const parsed = parseCompactIdentification(key);
    return parsed ? `message-${parsed.timestamp}-${String(parsed.sequence).padStart(10, '0')}-${key}` : key;
}

/** Read independently, but remove and dispatch each item in original order. */
export async function drainStoredWindowMessages<T>(keys: string[], read: (key: string) => Promise<T>, remove: (key: string) => Promise<void>, dispatch: (value: T, key: string) => Promise<void>, discardDuplicate?: (value: T, key: string, remove: (key: string) => Promise<void>) => boolean, discardKey?: (key: string, remove: (key: string) => Promise<void>) => boolean): Promise<void> {
    const reads = keys.map(key => discardKey?.(key, remove) ? Promise.resolve({ skipped: true as const }) : read(key).then(value => ({ value }), error => ({ error })));
    for (let i = 0; i < keys.length; i++) {
        const result = await reads[i];
        if ('skipped' in result) continue;
        if ('error' in result) throw result.error;
        if (discardDuplicate?.(result.value, keys[i], remove)) continue;
        await remove(keys[i]);
        await dispatch(result.value, keys[i]);
    }
}

/** Keep role changes ordered without blocking independent window commands. */
export class RoleSwitchDispatcher {
    private pending: Promise<void> = Promise.resolve();
    schedule(operation: () => Promise<void>): void {
        this.pending = this.pending.catch(() => {}).then(operation).catch(error => { console.error('Role switch dispatch failed', error); });
    }
    settled(): Promise<void> { return this.pending; }
}
