const overlayCommands = new Set(['register-overlay', 'unregister-overlay', 'initialize-overlay', 'remember-overlay', 'change-state', 'set-background']);

/** Preserve command order across asynchronous registration and overlay writes. */
export class OverlayCommandQueue {
    private pending: Promise<unknown> = Promise.resolve();
    private readonly overlays = new Map<string, Promise<unknown>>();
    private readonly diagnosticScopes = new Map<string, { id: string; count: number; active?: string }>();
    private diagnosticCount = 0;

    /** Wait for work already enqueued without blocking later independent commands. */
    async drain(): Promise<void> { await Promise.all([this.pending, ...this.overlays.values()]); }

    run<T>(type: string, operation: () => Promise<T>, overlayId?: string, related: string[] = []): Promise<T> {
        if (!overlayCommands.has(type)) return operation();
        const sink = (globalThis as any).__flowQueueDiagnostic as ((record: unknown) => void) | undefined;
        const track = !!sink && !!overlayId && this.diagnosticCount < 128;
        let scope: { id: string; count: number; active?: string } | undefined;
        const id = track ? crypto.randomUUID() : '';
        const enqueued = performance.now();
        if (track && overlayId) {
            scope = this.diagnosticScopes.get(overlayId);
            if (!scope) { scope = { id: crypto.randomUUID(), count: 0 }; this.diagnosticScopes.set(overlayId, scope); }
            scope.count++; this.diagnosticCount++;
        }
        const prior = scope ? scope.count - 1 : 0, blockedBy = scope?.active;
        let started: number | undefined;
        const report = (state: 'pending' | 'complete' | 'failed') => {
            if (!track || !scope) return;
            const now = performance.now();
            try { sink!({ queue: 'overlay-command', id, scope: scope.id, category: type, state, waitMs: Math.round((started ?? now) - enqueued), runMs: started === undefined ? 0 : Math.round(now - started), pendingAhead: prior, blockedBy, active: scope.active }); } catch { /* Diagnostics cannot affect command dispatch. */ }
        };
        const timer = track ? setTimeout(() => report('pending'), 5000) : undefined;
        const execute = async () => {
            started = performance.now(); if (scope) scope.active = type;
            try { return await operation(); }
            finally { if (scope) scope.active = undefined; }
        };
        const finish = (result: Promise<T>): Promise<T> => {
            if (track && scope && overlayId) {
                const trackedScope = scope;
                void result.then(() => { if (performance.now() - enqueued >= 250) report('complete'); }, () => report('failed')).finally(() => {
                    if (timer) clearTimeout(timer);
                    trackedScope.count--; this.diagnosticCount--;
                    if (!trackedScope.count && this.diagnosticScopes.get(overlayId) === trackedScope) this.diagnosticScopes.delete(overlayId);
                });
            }
            return result;
        };
        if (overlayId) {
            const ids = [...new Set([overlayId, ...related.filter(Boolean)])];
            const result = Promise.all([this.pending, ...ids.map(id => this.overlays.get(id))]).then(execute);
            const settled = result.catch(() => {});
            for (const id of ids) this.overlays.set(id, settled);
            void settled.then(() => { for (const id of ids) if (this.overlays.get(id) === settled) this.overlays.delete(id); });
            return finish(result);
        }
        const result = Promise.all([this.pending, ...this.overlays.values()]).then(execute);
        this.pending = result.catch(() => {});
        return finish(result);
    }
}
