const stages = new Set<string>(['log.received', 'log.parse', 'log.process', 'log.debounce', 'log.debounce-reset', 'log.notify', 'log.storage', 'stream.calculate', 'stream.delta', 'stream.publish', 'module.setup', 'module.execute', 'module.yield', 'module.export', 'overlay.poll', 'overlay.poll-gap', 'overlay.receive', 'overlay.render']);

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
        if (!stages.has(stage) || !Number.isFinite(duration) || duration < 0) return;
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

export { LayoutTiming, startLayoutTiming, recordLayoutTiming, recordStreamOperation, flushStreamOperations, stopLayoutTiming };
