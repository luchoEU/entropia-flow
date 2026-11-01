const stages = new Set<string>(['log.received', 'log.parse', 'log.process', 'log.debounce', 'log.debounce-reset', 'log.notify', 'log.storage', 'stream.calculate', 'stream.delta', 'stream.publish', 'overlay.poll', 'overlay.poll-gap', 'overlay.receive', 'overlay.render']);

class LayoutTiming {
    private samples = new Map<string, { count: number; total: number; max: number }>();
    private pending = false;
    constructor(private readonly write: (message: string) => Promise<void>, private readonly source: 'main' | 'overlay') {}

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
function stopLayoutTiming(): void { if (interval) clearInterval(interval); interval = undefined; timing = undefined; }

export { LayoutTiming, startLayoutTiming, recordLayoutTiming, stopLayoutTiming };
