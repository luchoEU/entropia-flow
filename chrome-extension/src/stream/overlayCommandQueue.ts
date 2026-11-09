const overlayCommands = new Set(['register-overlay', 'unregister-overlay', 'initialize-overlay', 'remember-overlay', 'change-state', 'set-background']);

/** Preserve command order across asynchronous registration and overlay writes. */
export class OverlayCommandQueue {
    private pending: Promise<unknown> = Promise.resolve();
    private readonly overlays = new Map<string, Promise<unknown>>();

    /** Wait for work already enqueued without blocking later independent commands. */
    async drain(): Promise<void> { await Promise.all([this.pending, ...this.overlays.values()]); }

    run<T>(type: string, operation: () => Promise<T>, overlayId?: string, related: string[] = []): Promise<T> {
        if (!overlayCommands.has(type)) return operation();
        if (overlayId) {
            const ids = [...new Set([overlayId, ...related.filter(Boolean)])];
            const result = Promise.all([this.pending, ...ids.map(id => this.overlays.get(id))]).then(operation);
            const settled = result.catch(() => {});
            for (const id of ids) this.overlays.set(id, settled);
            void settled.then(() => { for (const id of ids) if (this.overlays.get(id) === settled) this.overlays.delete(id); });
            return result;
        }
        const result = Promise.all([this.pending, ...this.overlays.values()]).then(operation);
        this.pending = result.catch(() => {});
        return result;
    }
}
