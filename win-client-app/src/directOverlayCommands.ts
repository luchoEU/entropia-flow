/** Commands whose existing window dispatcher is safe to invoke from a direct overlay. */
const local = new Set([
    'overlay-instance-request', 'overlay-geometry-request', 'overlay-role-request', 'hunter-item-action-request', 'refined-markup-request',
    'voice-request', 'open-layout-manager', 'open-design-system', 'create-design-system-editor', 'create-layout-editor',
    'edit-layout', 'open-layout-chat', 'open-layout-diff', 'assign-layout-author', 'rename-layout-from-overview', 'clone-layout-from-overview',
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

/** Read independently, but remove and dispatch each item in original order. */
export async function drainStoredWindowMessages<T>(keys: string[], read: (key: string) => Promise<T>, remove: (key: string) => Promise<void>, dispatch: (value: T, key: string) => Promise<void>, discardDuplicate?: (value: T, key: string, remove: (key: string) => Promise<void>) => boolean): Promise<void> {
    const reads = keys.map(key => read(key).then(value => ({ value }), error => ({ error })));
    for (let i = 0; i < keys.length; i++) {
        const result = await reads[i];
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
