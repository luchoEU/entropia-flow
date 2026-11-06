type Pending = { published: boolean; acknowledged: boolean; resolve(): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> };

/** A saved state is synchronized only after both its publication marker and result arrive. */
export class StatePublicationGate {
    private readonly pending = new Map<string, Pending>();
    constructor(private readonly unknown: () => Error, private readonly timeoutMs = 10000) {}

    wait(id: string): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => { this.pending.delete(id); reject(this.unknown()); }, this.timeoutMs);
            this.pending.set(id, { published: false, acknowledged: false, resolve, reject, timer });
        });
    }
    published(id: string): void { const item = this.pending.get(id); if (item) { item.published = true; this.complete(id, item); } }
    acknowledged(id: string, error?: string): void {
        const item = this.pending.get(id); if (!item) return;
        if (error) { this.reject(id, new Error('The extension rejected the state change.')); return; }
        item.acknowledged = true; this.complete(id, item);
    }
    reject(id: string, error: Error): void { const item = this.pending.get(id); if (!item) return; this.pending.delete(id); clearTimeout(item.timer); item.reject(error); }
    rejectAll(): void { for (const id of this.pending.keys()) this.reject(id, this.unknown()); }
    private complete(id: string, item: Pending): void { if (item.published && item.acknowledged) { this.pending.delete(id); clearTimeout(item.timer); item.resolve(); } }
}
