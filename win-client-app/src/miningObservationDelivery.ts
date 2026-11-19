import type { MiningAttempt } from '../../chrome-extension/src/stream/miningSession';

/** Wait for the extension to confirm persistence before discarding an observation. */
export class MiningObservationDelivery {
    private readonly pending = new Map<string, { resolve(): void; reject(error: Error): void }>();
    constructor(private readonly send: (requestId: string, attempt: MiningAttempt) => void, private readonly id: () => string = () => crypto.randomUUID(), private readonly timeout = 10000) {}
    deliver(attempt: MiningAttempt): Promise<void> {
        const requestId = this.id();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { this.pending.delete(requestId); reject(new Error('The extension did not confirm the mining observation')); }, this.timeout);
            this.pending.set(requestId, {
                resolve: () => { clearTimeout(timer); resolve(); },
                reject: error => { clearTimeout(timer); reject(error); },
            });
            try { this.send(requestId, attempt); }
            catch (error) { this.pending.delete(requestId); clearTimeout(timer); reject(error); }
        });
    }
    acknowledge(requestId: string, error?: string): void {
        const pending = this.pending.get(requestId);
        if (!pending) return;
        this.pending.delete(requestId);
        if (error) pending.reject(new Error(error)); else pending.resolve();
    }
    disconnect(): void {
        for (const pending of this.pending.values()) pending.reject(new Error('The extension disconnected'));
        this.pending.clear();
    }
}
