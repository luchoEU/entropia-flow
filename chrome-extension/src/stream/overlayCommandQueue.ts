const overlayCommands = new Set(['register-overlay', 'unregister-overlay', 'initialize-overlay', 'remember-overlay', 'change-state', 'set-background']);

/** Preserve command order across asynchronous registration and overlay writes. */
export class OverlayCommandQueue {
    private pending: Promise<unknown> = Promise.resolve();

    run<T>(type: string, operation: () => Promise<T>): Promise<T> {
        if (!overlayCommands.has(type)) return operation();
        const result = this.pending.then(operation);
        this.pending = result.catch(() => {});
        return result;
    }
}
