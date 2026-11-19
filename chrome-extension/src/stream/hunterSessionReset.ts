/** Hold each overlay's return and tooltip until a new kill or session reset. */
export class HuntingReturnLatch {
    private readonly entries = new Map<string, { count: number; time: number; values: { return_: string; loot_: string; decay_: string } }>()
    private readonly dppEntries = new Map<string, { snapshot: number; value: string }>()
    dpp(id: string, snapshot: number, calculated: string, fixed: number): string {
        let entry = this.dppEntries.get(id)
        if (!entry || (Number.isFinite(snapshot) && entry.snapshot !== snapshot)) {
            const numeric = Number(calculated)
            entry = { snapshot, value: Number.isFinite(numeric) && numeric > 0 ? numeric.toFixed(2) : entry?.value ?? '2.80' }
            this.dppEntries.set(id, entry)
        }
        return Number.isFinite(fixed) && fixed > 0 ? fixed.toFixed(2) : entry.value
    }
    update(id: string, count: number, time: number, values: { return_: string; loot_: string; decay_: string }) {
        if (!Number.isFinite(count) || count <= 0 || !Number.isFinite(time) || time <= 0) {
            if (this.entries.has(id)) this.dppEntries.delete(id)
            this.entries.delete(id)
            return { return_: '', loot_: '', decay_: '' }
        }
        const previous = this.entries.get(id)
        if (!previous || previous.count !== count || previous.time !== time) {
            this.entries.set(id, { count, time, values: { ...values } })
            return values
        }
        return previous.values
    }
}

/** Select a recorded inventory baseline without resetting the game log. */
export async function selectInventorySessionStart(value: unknown, history: () => Promise<any[]>, setBaseline: (value: number) => Promise<void>, refresh: () => Promise<void>): Promise<void> {
    if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new Error('Invalid inventory snapshot timestamp');
    const timestamp = Number(value);
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || !(await history()).some(entry => entry?.log === undefined && Array.isArray(entry?.itemlist) && entry?.meta?.date === timestamp)) throw new Error('Inventory snapshot is unavailable');
    await setBaseline(timestamp);
    await refresh();
}

/** Reset and restore one Hunter session without exposing its snapshot to overlays. */
export class HunterSessionReset {
    private pending: Promise<unknown> = Promise.resolve();
    private snapshot?: { baseline: number; log: any; last: any; expires: number; owner: string; resetBaseline: number };
    constructor(private readonly io: {
        latest(): Promise<number>; baseline(): Promise<number>; setBaseline(value: number): Promise<void>;
        log(): unknown; setLog(value: any): Promise<void>; clearLog(): Promise<void>;
        last(): Promise<any>; setLast(value: any): Promise<void>; refresh(): Promise<void>;
    }, private readonly now: () => number = Date.now) {}

    private run(operation: () => Promise<void>): Promise<void> {
        const result = this.pending.then(operation);
        this.pending = result.catch(() => {});
        return result;
    }
    reset(owner = ""): Promise<void> { return this.run(() => this.doReset(owner)); }
    undo(owner = ""): Promise<void> { return this.run(() => this.doUndo(owner)); }
    private async doReset(owner: string): Promise<void> {
        const latest = await this.io.latest();
        if (!Number.isFinite(latest) || latest <= 0) throw new Error('A valid inventory snapshot is required to reset the session');
        const previous = { baseline: await this.io.baseline(), log: JSON.parse(JSON.stringify(this.io.log())), last: JSON.parse(JSON.stringify(await this.io.last())), expires: 0, owner, resetBaseline: latest };
        this.snapshot = undefined;
        try {
            await this.io.setBaseline(latest); await this.io.clearLog();
            await this.io.setLast({ ...previous.last, expanded: false, peds: [], notificationsDone: [] });
            await this.io.refresh();
        } catch (error) {
            try { await this.io.setBaseline(previous.baseline); await this.io.setLog(previous.log); await this.io.setLast(previous.last); await this.io.refresh(); }
            catch { throw new Error('Session reset failed and the previous session could not be restored'); }
            throw error;
        }
        previous.expires = this.now() + 5000; this.snapshot = previous;
    }
    private async doUndo(owner: string): Promise<void> {
        const saved = this.snapshot;
        if (!saved || saved.owner !== owner || this.now() >= saved.expires) throw new Error('Undo is no longer available');
        if (await this.io.baseline() !== saved.resetBaseline) { this.snapshot = undefined; throw new Error('The session changed; undo is no longer available'); }
        const current = { baseline: await this.io.baseline(), log: JSON.parse(JSON.stringify(this.io.log())), last: JSON.parse(JSON.stringify(await this.io.last())) };
        try { await this.io.setBaseline(saved.baseline); await this.io.setLog(saved.log); await this.io.setLast(saved.last); await this.io.refresh(); }
        catch (error) {
            try { await this.io.setBaseline(current.baseline); await this.io.setLog(current.log); await this.io.setLast(current.last); await this.io.refresh(); }
            catch { throw new Error('Undo failed and the current session could not be restored'); }
            throw error;
        }
        this.snapshot = undefined;
    }
}
