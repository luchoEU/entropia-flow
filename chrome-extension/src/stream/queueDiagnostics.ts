/** Optional, local diagnostics. Categories are fixed by callers and contain no data. */
type QueueRecord = { queue: string; id: string; category: string; state: 'pending' | 'complete' | 'failed'; waitMs: number; runMs: number; blockedBy?: string; activeStep?: string; steps: Record<string, number> };
type QueueSink = (record: QueueRecord) => void;
type Step = <T>(name: string, operation: () => Promise<T>) => Promise<T>;

class DiagnosticQueue {
    private tail: Promise<void> = Promise.resolve();
    private active?: { category: string; step?: string };
    private tracked = 0;
    constructor(private readonly name: string, private readonly sink: () => QueueSink | undefined = () => (globalThis as any).__flowQueueDiagnostic, private readonly now = () => performance.now(), private readonly pendingMs = 5000) {}

    run<T>(category: string, operation: (step: Step) => Promise<T>): Promise<T> {
        const sink = this.sink();
        if (!sink) {
            const result = this.tail.then(() => operation(async (_name, fn) => fn()));
            this.tail = result.then(() => {}, () => {});
            return result;
        }
        const id = crypto.randomUUID(), enqueued = this.now(), blockedBy = this.active?.category;
        let started: number | undefined, currentStep: string | undefined;
        const steps: Record<string, number> = {};
        const report = (state: QueueRecord['state']) => {
            if (!tracked) return;
            const now = this.now();
            try { sink({ queue: this.name, id, category, state, waitMs: Math.round((started ?? now) - enqueued), runMs: started === undefined ? 0 : Math.round(now - started), blockedBy, activeStep: started === undefined ? this.active?.step : currentStep, steps: { ...steps } }); } catch { /* Diagnostics cannot affect work. */ }
        };
        const tracked = this.tracked < 128;
        if (tracked) this.tracked++;
        const timer = tracked ? setTimeout(() => report('pending'), this.pendingMs) : undefined;
        const result = this.tail.then(async () => {
            started = this.now(); this.active = { category };
            const step: Step = async (name, fn) => {
                const at = this.now(); currentStep = name; if (this.active) this.active.step = name;
                try { return await fn(); }
                finally { steps[name] = Math.round(this.now() - at); currentStep = undefined; if (this.active) this.active.step = undefined; }
            };
            try { return await operation(step); }
            finally { this.active = undefined; }
        });
        this.tail = result.then(() => {}, () => {});
        void result.then(() => { if (this.now() - enqueued >= 100) report('complete'); }, () => report('failed')).finally(() => { if (timer) clearTimeout(timer); if (tracked) this.tracked--; });
        return result;
    }
}

export { DiagnosticQueue };
export type { QueueRecord, Step };
