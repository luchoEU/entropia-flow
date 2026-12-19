const stages = new Set<string>(['log.received', 'log.clone-working', 'log.clone-current', 'log.journal.append', 'log.journal.encode-head', 'log.journal.encode-page', 'log.parse', 'log.process', 'log.debounce', 'log.debounce-reset', 'log.notify', 'log.storage', 'log.to-rendered-snapshot', 'log.stream-source.cache-hit', 'log.stream-source.incremental', 'module.game-log.validate', 'module.game-log.native', 'module.game-log-stats.validate', 'module.game-log-stats.native', 'module.game-log-summary.validate', 'module.game-log-summary.native', 'module.layout-versions.validate', 'module.layout-versions.native', 'stream.ticker.gap', 'stream.common.formulas', 'stream.common.layout-sources', 'stream.calculate', 'stream.common', 'stream.modules', 'stream.delta', 'stream.publish', 'layout.calculate', 'layout.reuse', 'module.direct.history-validation', 'module.direct.inventory.history-fingerprint', 'module.direct.trader.history-fingerprint', 'module.direct.inventory.comparison.hit', 'module.direct.inventory.compact', 'module.direct.inventory.compact.hit', 'module.direct.cache.history.hit', 'module.cache.unavailable', 'module.cache.context', 'module.cache.inputs', 'module.cache.hit', 'module.cache.miss', 'module.cache.output-unavailable', 'module.error', 'module.setup', 'module.execute', 'module.yield', 'module.export', 'overlay.poll', 'overlay.poll-gap', 'overlay.receive', 'overlay.render']);
for (const phase of ['validation', 'clone', 'serialization', 'rejected']) stages.add(`module.direct.history.${phase}`);

for (const name of ['history-snapshots', 'game-log-events', 'game-log-entries']) stages.add(`data.${name}`);

function summarizePageStartup(marks: Record<string, unknown> | undefined, client: number, ready: number): Record<string, number> {
    const values: Record<string, unknown> = { head: marks?.head, neutralino: marks?.neutralino, stream: marks?.stream, client, ready };
    return Object.fromEntries(Object.entries(values).filter(([, value]) => typeof value === 'number' && Number.isFinite(value) && value >= 0).map(([name, value]) => [name, Math.round(value as number)]));
}

type LogTimingEvent = { id: number; receivedAt: number };
type OpeningOperation = { stage: string; event: string; index: number; elapsedMs: number };
class OpeningOperationBatch {
    private operations: OpeningOperation[] = [];
    private count = 0;
    private timer?: ReturnType<typeof setTimeout>;
    private closed = false;
    constructor(private readonly emit: (operations: OpeningOperation[]) => void) {}
    add(stage: string, event: string, index: number, elapsedMs: number): void {
        if (this.closed || this.count >= 64 || !['builder', 'temporal', 'common', 'module', 'layout', 'publish'].includes(stage) || !['start', 'complete'].includes(event) || !Number.isSafeInteger(index) || index < 0 || index > 10000 || !Number.isFinite(elapsedMs) || elapsedMs < 0) return;
        this.count++;
        this.operations.push({ stage, event, index, elapsedMs: Math.round(elapsedMs) });
        if (!this.timer) this.timer = setTimeout(() => this.flush(), 1000);
    }
    private flush(): void {
        if (this.timer) clearTimeout(this.timer);
        this.timer = undefined;
        if (!this.operations.length) return;
        const operations = this.operations; this.operations = [];
        try { this.emit(operations); } catch { /* Optional diagnostics. */ }
    }
    close(): void { if (!this.closed) { this.closed = true; this.flush(); } }
}
type OpeningStage = 'settings' | 'geometry' | 'state' | 'window-geometry' | 'data' | 'render';
function openingContentStatus(data: Record<string, unknown> | undefined, layoutId: string): 'waiting' | 'ready' | 'failed' {
    if (!data || data.__definitionId !== layoutId) return 'waiting';
    return data['!error'] ? 'failed' : 'ready';
}
class LayoutOpeningTiming {
    private active?: { id: number; traceId: string; target: string; started: number; stage: OpeningStage; marks: Partial<Record<OpeningStage, number>>; details: Record<string, number | string>; scheduledVisibility?: { visibility: 'visible' | 'hidden'; focused: boolean }; shellMs?: number; timer: ReturnType<typeof setTimeout> };
    private sequence = 0;
    private writingPending = false;
    private writingTerminal = false;
    constructor(private readonly write: (message: string) => Promise<void>, private readonly now: () => number = () => performance.now(), private readonly windowId?: string, private readonly visibility: () => { visibility: 'visible' | 'hidden'; focused: boolean } | undefined = () => typeof document === 'undefined' ? undefined : { visibility: document.visibilityState === 'visible' ? 'visible' : 'hidden', focused: document.hasFocus() }) {}
    begin(target: string, stage: OpeningStage): void {
        this.finish('superseded');
        const active = { id: ++this.sequence, traceId: crypto.randomUUID(), target, started: this.now(), stage, marks: {}, details: {}, timer: undefined as unknown as ReturnType<typeof setTimeout> };
        this.active = active;
        active.timer = setTimeout(() => { if (this.active === active) this.report(active, 'pending'); }, 10000);
    }
    stage(stage: OpeningStage): void {
        if (!this.active) return;
        if (this.active.stage === stage) return;
        this.active.marks[this.active.stage] = Math.round(this.now() - this.active.started);
        this.active.stage = stage;
    }
    matches(target: string): boolean { return this.active?.target === target; }
    current(): number | undefined { return this.active?.id; }
    traceId(): string | undefined { return this.active?.traceId; }
    mark(name: 'geometry-restored' | 'context-ready' | 'initial-save-complete' | 'target-enqueued' | 'target-queue-started' | 'target-transition-complete' | 'target-direct-send' | 'target-storage-write-start' | 'target-storage-write-complete' | 'target-send-failed' | 'matching-data-received' | 'render-queued' | 'render-started' | 'title-update-start' | 'title-update-complete' | 'screen-bounds-start' | 'screen-bounds-complete' | 'template-render-start' | 'template-render-complete' | 'user-size-changed' | 'native-size-start' | 'native-size-complete' | 'frame-scheduled' | 'frame-reached', source?: 'direct' | 'storage' | 'existing'): void {
        if (!this.active || Object.prototype.hasOwnProperty.call(this.active.details, name)) return;
        this.active.details[name] = Math.round(this.now() - this.active.started);
        if (source) this.active.details[`${name}-source`] = source;
        if (name === 'frame-scheduled') try { const sample = this.visibility(); if (sample) this.active.scheduledVisibility = { visibility: sample.visibility === 'visible' ? 'visible' : 'hidden', focused: sample.focused === true }; } catch { /* Optional diagnostics. */ }
    }
    retarget(target: string): void { if (this.active) this.active.target = target; }
    shell(): void { if (this.active && this.active.shellMs === undefined) this.active.shellMs = Math.round(this.now() - this.active.started); }
    finish(status: 'complete' | 'failed' | 'superseded'): void {
        const active = this.active;
        if (!active) return;
        clearTimeout(active.timer);
        this.active = undefined;
        this.report(active, status);
    }
    private report(active: NonNullable<LayoutOpeningTiming['active']>, status: string): void {
        const pending = status === 'pending';
        if (pending ? this.writingPending : this.writingTerminal) return;
        let reported: { visibility: 'visible' | 'hidden'; focused: boolean } | undefined;
        try { const sample = this.visibility(); if (sample) reported = { visibility: sample.visibility === 'visible' ? 'visible' : 'hidden', focused: sample.focused === true }; } catch { /* Optional diagnostics. */ }
        const visibility = active.scheduledVisibility || reported ? { scheduled: active.scheduledVisibility, reported } : undefined;
        const message = `Layout opening timing: ${JSON.stringify({ id: active.id, traceId: active.traceId, windowId: this.windowId, status, stage: active.stage, elapsedMs: Math.round(this.now() - active.started), shellMs: active.shellMs, completedAtMs: active.marks, details: active.details, visibility })}`;
        if (pending) this.writingPending = true; else this.writingTerminal = true;
        const done = () => { if (pending) this.writingPending = false; else this.writingTerminal = false; };
        try { void Promise.resolve(this.write(message)).catch(() => {}).finally(done); }
        catch { done(); }
    }
}
class LogEventTiming {
    private sequence = 0;
    private waiting = new Map<number, number>();
    private ready: LogTimingEvent[] = [];
    received(receivedAt: number): number { const id = ++this.sequence; this.waiting.set(id, receivedAt); return id; }
    processed(id: number): void {
        const receivedAt = this.waiting.get(id);
        this.waiting.delete(id);
        if (receivedAt !== undefined) this.ready.push({ id, receivedAt });
        if (this.ready.length > 256) this.ready.splice(0, this.ready.length - 256);
    }
    discard(id: number): void { this.waiting.delete(id); }
    beginCalculation(): LogTimingEvent[] { return this.ready.slice(); }
    published(events: LogTimingEvent[]): LogTimingEvent[] {
        const ids = new Set(events.map(event => event.id));
        this.ready = this.ready.filter(event => !ids.has(event.id));
        return events;
    }
}

class LayoutTiming {
    private samples = new Map<string, { count: number; total: number; max: number }>();
    private operations: string[] = [];
    private pending = false;
    constructor(private readonly write: (message: string) => Promise<void>, private readonly source: 'main' | 'overlay') {}

    operation(stage: string, event: string, index: number): void {
        if (!['builder', 'temporal', 'common', 'module', 'layout', 'publish'].includes(stage) || !['start', 'complete'].includes(event) || !Number.isSafeInteger(index) || index < 0) return;
        this.operations.push(`${stage}:${event}:${index}`);
        if (this.operations.length > 32) this.operations.shift();
    }

    async flushOperations(): Promise<void> {
        if (!this.operations.length) return;
        try { await this.write(`Standalone calculation trace: ${this.operations.join(', ')}`); } catch { /* Optional diagnostics. */ }
    }

    record(stage: string, duration: number): void {
        if (!stages.has(stage) && !/^(?:builder|temporal)\.\d{1,3}$|^module\.\d{1,3}\.total$|^module\.cache\.(?:custom-check|context-check|input-check|key|load|tracked-hit)$|^module\.comparison\.(?:hit|miss)$|^module\.trader\.(?:validate|inputs|native|tracked-hit|cache\.hit|function\.join)$|^module\.inventory\.function\.(?:sessionChanges|getDifference|(?:legacyDifference|_sortList)\.sample)$|^module\.(?:direct(?:\.cache\.(?:hit|validate))?|native\.(?:execute|fallback))$|^layout\.id\.(?:custom|entropiaflow\.[a-z-]{1,40}(?:\.[a-z-]{1,40})?)\.(?:inputs|key|script|state|output)$|^layout\.\d{1,3}\.(?:total|setup|program|selection|creation|copy|execute|native|fallback|direct|function\.\d{1,4})$/.test(stage)) return;
        if (!Number.isFinite(duration) || duration < 0) return;
        const sample = this.samples.get(stage) ?? { count: 0, total: 0, max: 0 };
        if (sample.count < 1000000) { sample.count++; sample.total += duration; }
        sample.max = Math.max(sample.max, duration);
        this.samples.set(stage, sample);
    }

    async flush(): Promise<void> {
        if (this.pending || this.samples.size === 0) return;
        this.pending = true;
        const summary = Object.fromEntries([...this.samples].map(([stage, sample]) => [stage, {
            count: sample.count, meanMs: Math.round(sample.total / sample.count * 100) / 100, maxMs: Math.round(sample.max * 100) / 100,
        }]));
        this.samples.clear();
        try { await this.write(`Standalone layout timing (${this.source}): ${JSON.stringify(summary)}`); }
        catch { /* Diagnostics must never interrupt updates. */ }
        finally { this.pending = false; }
    }
}

let timing: LayoutTiming | undefined;
let interval: ReturnType<typeof setInterval> | undefined;
function startLayoutTiming(source: 'main' | 'overlay'): void {
    if (timing) return;
    timing = new LayoutTiming(message => Neutralino.debug.log(message), source);
    interval = setInterval(() => { void timing?.flush(); }, 5000);
}
function recordLayoutTiming(stage: string, duration: number): void { timing?.record(stage, duration); }
function recordStreamOperation(stage: string, event: string, index: number): void { timing?.operation(stage, event, index); }
function flushStreamOperations(): void { void timing?.flushOperations(); }
function stopLayoutTiming(): void { if (interval) clearInterval(interval); interval = undefined; timing = undefined; }

export { summarizePageStartup, openingContentStatus, OpeningOperationBatch, LayoutOpeningTiming, LayoutTiming, LogEventTiming, startLayoutTiming, recordLayoutTiming, recordStreamOperation, flushStreamOperations, stopLayoutTiming };
export type { LogTimingEvent };
