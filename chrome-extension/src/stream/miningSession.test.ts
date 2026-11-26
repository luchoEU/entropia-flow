import { MiningSessionStore, MiningSessionTracker, newMiningSession, recordMiningAttempt } from './miningSession';

describe('mining session', () => {
    it('retains distinct log claims for one drop and ignores repeated delivery', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let session = newMiningSession(100);
        const drop = { id: 'drop', startedAt: 101, outcome: 'pending' as const };
        // ============================================================================
        // ACT
        // ============================================================================
        session = recordMiningAttempt(session, drop);
        session = recordMiningAttempt(session, { ...drop, claimId: 'log-1' });
        session = recordMiningAttempt(session, { ...drop, claimId: 'log-2' });
        session = recordMiningAttempt(session, { ...drop, claimId: 'log-1' });
        session = recordMiningAttempt(session, { ...drop, outcome: 'found' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(session.attempts[0]).toMatchObject({ outcome: 'found', claimIds: ['log-1', 'log-2'] });
    });
    it('counts each attempt and its found result once', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pending = { id: 'probe-1', startedAt: 101, outcome: 'pending' as const };
        const found = { ...pending, outcome: 'found' as const };
        let session = newMiningSession(100);
        // ============================================================================
        // ACT
        // ============================================================================
        session = recordMiningAttempt(session, pending);
        session = recordMiningAttempt(session, pending);
        session = recordMiningAttempt(session, found);
        session = recordMiningAttempt(session, found);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(session.attempts).toEqual([found]);
    });

    it('ignores old attempts and results without a matching drop', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let session = newMiningSession(200);
        // ============================================================================
        // ACT
        // ============================================================================
        session = recordMiningAttempt(session, { id: 'old', startedAt: 199, outcome: 'pending' });
        session = recordMiningAttempt(session, { id: 'missing', startedAt: 201, outcome: 'found' });
        session = recordMiningAttempt(session, { id: 'empty', startedAt: 202, outcome: 'pending' });
        session = recordMiningAttempt(session, { id: 'empty', startedAt: 202, outcome: 'empty' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(session.attempts).toEqual([{ id: 'empty', startedAt: 202, outcome: 'empty' }]);
    });
    it('serializes reset after pending writes and persists the new boundary', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved = newMiningSession(0);
        const store = new MiningSessionStore(async () => saved, async value => { saved = value; });
        // ============================================================================
        // ACT
        // ============================================================================
        const first = store.record({ id: 'one', startedAt: 1, outcome: 'pending' });
        const reset = store.reset(2);
        const late = store.record({ id: 'one', startedAt: 1, outcome: 'found' });
        await Promise.all([first, reset, late]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved).toEqual({ boundary: 2, attempts: [] });
        expect(await store.read()).toEqual(saved);
    });

    it('restores saved attempts and resolves interrupted attempts as unknown', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved = { boundary: 10, attempts: [{ id: 'a', startedAt: 11, outcome: 'pending' as const }] } as any;
        const tracker = new MiningSessionTracker(async () => saved, async state => { saved = state; });
        // ============================================================================
        // ACT
        // ============================================================================
        const [variable] = await tracker.getVariables();
        const recoveredOutcome = saved.attempts[0].outcome;
        await tracker.record({ id: 'a', startedAt: 11, outcome: 'found' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variable.value).toMatchObject({ boundary: 10, attempts: [{ id: 'a', startedAt: 11, outcome: 'unknown' }] });
        expect(recoveredOutcome).toBe('unknown');
        expect(saved.attempts).toEqual([{ id: 'a', startedAt: 11, outcome: 'found' }]);
    });

    it('requires a reset when no prior tracking session exists', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved: any;
        const tracker = new MiningSessionTracker(async () => saved, async state => { saved = state; });
        // ============================================================================
        // ACT
        // ============================================================================
        const before = (await tracker.getVariables())[0].value;
        await tracker.reset(100);
        const after = (await tracker.getVariables())[0].value;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toMatchObject({ incomplete: true, attempts: [] });
        expect(after).toMatchObject({ boundary: 100, attempts: [] });
        expect((after as any).incomplete).toBeUndefined();
        expect(saved.boundary).toBe(100);
    });

    it('repairs invalid saved data when the session is reset', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved: any = { boundary: 1, attempts: 'invalid' };
        const tracker = new MiningSessionTracker(async () => saved, async state => { saved = state; });
        const broken = (await tracker.getVariables())[0].value;
        // ============================================================================
        // ACT
        // ============================================================================
        await tracker.reset(100, 20);
        const repaired = (await tracker.getVariables())[0].value;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(broken).toMatchObject({ incomplete: true, error: expect.stringContaining('Invalid saved mining session') });
        expect(repaired).toMatchObject({ boundary: 100, inventoryBaseline: 20, attempts: [], error: '' });
    });

    it('rejects duplicate persisted attempts rather than double-counting', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const attempt = { id: 'one', startedAt: 101, outcome: 'found' as const };
        const tracker = new MiningSessionTracker(async () => ({ boundary: 100, attempts: [attempt, attempt] }), async () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        const value = (await tracker.getVariables())[0].value;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(value).toMatchObject({ incomplete: true, error: expect.stringContaining('Invalid saved mining session') });
    });

});
