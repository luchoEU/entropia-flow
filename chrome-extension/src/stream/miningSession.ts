/** One observed probe attempt, identified by the observation owner. */
export interface MiningAttempt {
    id: string;
    startedAt: number;
    outcome: 'pending' | 'found' | 'empty' | 'unknown';
    recoverable?: boolean;
    claimId?: string;
    claimIds?: string[];
}

export interface MiningSession {
    boundary: number;
    attempts: MiningAttempt[];
    incomplete?: boolean;
    inventoryBaseline?: number;
}

export function newMiningSession(boundary: number, incomplete = false): MiningSession {
    return { boundary, attempts: [], ...(incomplete ? { incomplete: true } : {}) };
}

/** Ignore duplicate and pre-reset observations; results can only finish an existing attempt. */
export function recordMiningAttempt(session: MiningSession, attempt: MiningAttempt): MiningSession {
    if (!attempt || typeof attempt.id !== 'string' || !attempt.id || !Number.isFinite(attempt.startedAt) || !['pending', 'found', 'empty', 'unknown'].includes(attempt.outcome) || attempt.startedAt < session.boundary) return session;
    const index = session.attempts.findIndex(item => item.id === attempt.id);
    if (index < 0) {
        if (attempt.outcome !== 'pending') return session;
        return { ...session, attempts: [...session.attempts, attempt] };
    }
    const previous = session.attempts[index];
    if (attempt.claimId) {
        if (attempt.startedAt !== previous.startedAt || previous.claimIds?.includes(attempt.claimId)) return session;
        const attempts = session.attempts.slice();
        attempts[index] = { ...previous, outcome: 'found', claimIds: [...(previous.claimIds ?? []), attempt.claimId] };
        return { ...session, attempts };
    }
    if (previous.startedAt !== attempt.startedAt || (previous.outcome !== 'pending' && !(previous.outcome === 'unknown' && previous.recoverable)) || attempt.outcome === 'pending') return session;
    const attempts = session.attempts.slice();
    const { recoverable: _recoverable, ...original } = previous;
    attempts[index] = { ...original, outcome: attempt.outcome };
    return { ...session, attempts };
}

/** Serialize changes through one owner so storage writes cannot reorder attempts or resets. */
export class MiningSessionStore {
    private state?: MiningSession;
    private pending: Promise<void> = Promise.resolve();
    constructor(private readonly load: () => Promise<MiningSession | undefined>, private readonly save: (state: MiningSession) => Promise<void>) {}

    private update(change: (state: MiningSession) => MiningSession): Promise<MiningSession> {
        const job = this.pending.then(async () => {
            let state = this.state;
            if (!state) {
                const stored = await this.load();
                if (stored && (!Number.isFinite(stored.boundary) || !Array.isArray(stored.attempts) || stored.attempts.some(attempt => !attempt || typeof attempt.id !== 'string' || !attempt.id || !Number.isFinite(attempt.startedAt) || attempt.startedAt < stored.boundary || !['pending', 'found', 'empty', 'unknown'].includes(attempt.outcome)) || new Set(stored.attempts.map(attempt => attempt.id)).size !== stored.attempts.length)) throw new Error('Invalid saved mining session');
                state = stored ?? newMiningSession(0, true);
                if (state.attempts.some(attempt => attempt.outcome === 'pending')) {
                    state = { ...state, attempts: state.attempts.map(attempt => attempt.outcome === 'pending' ? { ...attempt, outcome: 'unknown' as const, recoverable: true } : attempt) };
                    await this.save(state);
                }
            }
            const updated = change(state);
            if (updated !== state) await this.save(updated);
            this.state = updated;
            return updated;
        });
        this.pending = job.then(() => undefined, () => undefined);
        return job;
    }

    read(): Promise<MiningSession> { return this.update(state => state); }
    record(attempt: MiningAttempt): Promise<MiningSession> { return this.update(state => recordMiningAttempt(state, attempt)); }
    reset(boundary: number, inventoryBaseline?: number): Promise<MiningSession> {
        const job = this.pending.then(async () => {
            const next = { ...newMiningSession(boundary), ...(Number.isFinite(inventoryBaseline) ? { inventoryBaseline } : {}) };
            await this.save(next);
            this.state = next;
            return next;
        });
        this.pending = job.then(() => undefined, () => undefined);
        return job;
    }
    invalidate(): Promise<MiningSession> { return this.update(state => state.incomplete ? state : { ...state, incomplete: true }); }
}

/** Exposes the single persisted mining session to layout calculations. */
export class MiningSessionTracker {
    private readonly store: MiningSessionStore;
    private failure = '';
    constructor(load: () => Promise<MiningSession | undefined>, save: (state: MiningSession) => Promise<void>) {
        this.store = new MiningSessionStore(load, save);
    }
    getName() { return 'miningSession'; }
    async getVariables(): Promise<import('./data').StreamStateVariable[]> {
        try {
            const state = await this.store.read();
            return [{ name: 'miningSession', value: { ...state, attempts: state.attempts.map(attempt => ({ ...attempt })), error: this.failure } as any, description: 'Observed mining attempts in the current session.' }];
        } catch (error) {
            return [{ name: 'miningSession', value: { attempts: [], incomplete: true, error: `Mining tracking unavailable: ${error instanceof Error ? error.message : String(error)}` } as any }];
        }
    }
    async record(attempt: MiningAttempt): Promise<void> {
        try { await this.store.record(attempt); this.failure = ''; }
        catch (error) { this.failure = `Mining tracking unavailable: ${error instanceof Error ? error.message : String(error)}`; throw error; }
    }
    async invalidate(): Promise<void> {
        try { await this.store.invalidate(); this.failure = ''; }
        catch (error) { this.failure = `Mining tracking unavailable: ${error instanceof Error ? error.message : String(error)}`; throw error; }
    }
    async reset(boundary: number, inventoryBaseline?: number): Promise<void> {
        try { await this.store.reset(boundary, inventoryBaseline); this.failure = ''; }
        catch (error) { this.failure = `Mining tracking unavailable: ${error instanceof Error ? error.message : String(error)}`; throw error; }
    }
}
