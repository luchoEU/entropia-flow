import { selectLiveOverlaySource } from './overlayLifecycle';
import { describe, expect, it } from 'bun:test';
import { removeClosedOverlayRecords, rememberCurrentOverlay, prepareAndInitializeOverlay } from './overlayLifecycle';
import { scheduleIdentificationFallback } from './overlayLifecycle';
import { launchRestoredOverlaysWithSettings } from './overlayLifecycle';
import { DirectOverlaySaveReceiver, ActiveOverlayRole, PreparedOverlayGeometry, OpeningRenderBarrier, preparedGeometryMatches, prepareOverlayOpening, readAcknowledgedOverlayRecords, readOverlayGeometry, snapshotRoleOverlays, switchRoleOverlays, MINIMIZED_OVERLAY_SIZE, chooseOverlayGeometry, excludeClosed, OverlayWrites, PendingOverlayLaunches, publishRememberedOverlayGeometry, rememberedOverlayGeometryKey, selectRestoredWindows, overlayIdentity, validOverlayGeometry, launchRestoredOverlays, respondToOverlaySave, requestOverlaySaves, restoreOverlayGeometry, SerializedOverlayCloses, planRoleWindowReuse, respondToRoleReuse, requestRoleReuse, type RememberedOverlayGeometry } from './overlayLifecycle';

it('returns prepared geometry only after its selected source has been initialized', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const prepared = { source: 'remembered', snapshotId: 'snapshot', geometry: { x: 1, y: 2 } };
    const calls: unknown[] = [];
    let completed = false;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = prepareAndInitializeOverlay(async () => prepared, async value => { calls.push(value); entered(); await gate; }).then(value => { completed = true; return value; });
    await started;
    const beforeSave = completed;
    release();
    const value = await result;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeSave).toBe(false);
    expect(value).toBe(prepared);
    expect(calls).toEqual([prepared]);
});

it('does not initialize or return geometry when preparation fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const failure = new Error('preparation failed');
    let initialized = false;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = prepareAndInitializeOverlay(async () => { throw failure; }, async () => { initialized = true; });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toBe(failure);
    expect(initialized).toBe(false);
});

it('propagates an initialization failure instead of returning prepared geometry', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const failure = new Error('save failed');
    const prepared = { source: 'new' };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = prepareAndInitializeOverlay(async () => prepared, async () => { throw failure; });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toBe(failure);
});

it('holds stream-driven renders until initial geometry succeeds and discards failed openings', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const barrier = new OpeningRenderBarrier();
    const finish = barrier.begin();
    let rendered = false;
    const pending = barrier.wait()!.then(ok => { if (ok) rendered = true; });
    // ============================================================================
    // ACT
    // ============================================================================
    await Promise.resolve();
    const renderedDuringGeometry = rendered;
    finish(true);
    await pending;
    const fail = barrier.begin();
    const failed = barrier.wait()!;
    fail(false);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderedDuringGeometry).toBe(false);
    expect(rendered).toBe(true);
    expect(await failed).toBe(false);
    expect(barrier.wait()).toBeUndefined();
});

it('prepares the title while restoring geometry and waits for both', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [];
    let finishGeometry!: () => void, finishTitle!: () => void;
    const geometry = new Promise<void>(resolve => { finishGeometry = resolve; });
    const title = new Promise<void>(resolve => { finishTitle = resolve; });
    // ============================================================================
    // ACT
    // ============================================================================
    let finished = false;
    const preparation = prepareOverlayOpening(() => { events.push('geometry'); return geometry; }, () => { events.push('title'); return title; }).then(() => { finished = true; });
    await Promise.resolve();
    const bothStarted = [...events];
    finishGeometry(); await Promise.resolve();
    const finishedBeforeTitle = finished;
    finishTitle(); await preparation;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(bothStarted).toEqual(['geometry', 'title']);
    expect(finishedBeforeTitle).toBe(false);
    expect(finished).toBe(true);
});

it('reuses prepared native size only while its recorded viewport remains unchanged', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const requested = { width: 800, height: 650 }, viewport = { width: 800, height: 622 };
    // ============================================================================
    // ACT
    // ============================================================================
    const same = preparedGeometryMatches(requested, viewport, { ...viewport });
    const changed = preparedGeometryMatches(requested, viewport, { ...viewport, height: 620 });
    const different = preparedGeometryMatches({ width: 900, height: 650 }, viewport, viewport);
    const missing = preparedGeometryMatches(requested, undefined, viewport);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect([same, changed, different, missing]).toEqual([true, false, false, false]);
});

it('waits for in-flight hidden geometry preparation before activation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const geometry = new PreparedOverlayGeometry();
    let settled = false;
    // ============================================================================
    // ACT
    // ============================================================================
    geometry.prepare(() => gate);
    const claimed = geometry.claim().then(result => { settled = true; return result; });
    await Promise.resolve();
    const beforeFinish = settled;
    finish();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeFinish).toBe(false);
    expect(await claimed).toBe(true);
    expect(geometry.activated).toBe(true);
});

it('does not start hidden geometry after activation and falls back on failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const early = new PreparedOverlayGeometry(), failed = new PreparedOverlayGeometry();
    let starts = 0;
    // ============================================================================
    // ACT
    // ============================================================================
    const unprepared = await early.claim();
    early.prepare(async () => { starts++; });
    failed.prepare(async () => { throw new Error('native geometry failed'); });
    const failure = await failed.claim();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(unprepared).toBe(false);
    expect(starts).toBe(0);
    expect(failure).toBe(false);
});

describe('overlay restoration', () => {
    it('skips remembering an unrecognized closing overlay', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const remembered: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await rememberCurrentOverlay('overlay-a', undefined, async () => { remembered.push('replacement'); });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe(false);
        expect(remembered).toEqual([]);
    });
    it('remembers recognized overlays and propagates persistence failures', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saves = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await rememberCurrentOverlay('overlay-a', 'overlay-a', async () => { saves++; });
        const failure = rememberCurrentOverlay('overlay-a', 'overlay-a', async () => { throw new Error('storage failed'); });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe(true);
        expect(saves).toBe(1);
        await expect(failure).rejects.toThrow('storage failed');
    });
    it('pairs eligible saved overlays with outgoing processes without reusing editor windows', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const outgoing = [{ restorePid: '11', overlayId: 'old', layoutId: 'inventory' }, { restorePid: '12', overlayId: 'editor', layoutId: 'entropiaflow.client.editor' }];
        const incoming = [{ overlayId: 'new', layoutId: 'hunting' }, { overlayId: 'other', layoutId: 'loot' }];
        // ============================================================================
        // ACT
        // ============================================================================
        const result = planRoleWindowReuse(outgoing, incoming);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.pairs).toEqual([{ outgoing: outgoing[0], incoming: incoming[0] }]);
        expect(result.close).toEqual([outgoing[1]]);
        expect(result.open).toEqual([incoming[1]]);
    });
    it('acknowledges a valid reload request before navigating and ignores duplicates', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const token = '11111111-1111-4111-8111-111111111111';
        let stored = token;
        const events: string[] = [];
        const api = { read: async () => stored, write: async (_key: string, value: string) => { stored = value; events.push(value); }, navigate: (value: string) => { events.push(`navigate:${value}`); } };
        // ============================================================================
        // ACT
        // ============================================================================
        await respondToRoleReuse('11', api);
        await respondToRoleReuse('11', api);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual([`done:${token}`, `navigate:${token}`]);
    });
    it('waits for the matching reload acknowledgement and reports an unknown outcome on timeout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const token = '11111111-1111-4111-8111-111111111111';
        let clock = 0, stored = '', wakes = 0;
        const api = { write: async (_key: string, value: string) => { stored = value; }, read: async () => stored, remove: async () => { stored = ''; }, now: () => clock, sleep: async (ms: number) => { clock += ms; }, wake: () => { wakes++; } };
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = requestRoleReuse('11', token, api, 50);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toThrow('outcome is unknown');
        expect(wakes).toBe(1);
        expect(stored).toBe('');
    });
    it('accepts only the matching reload acknowledgement before returning', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const token = '11111111-1111-4111-8111-111111111111';
        let clock = 0, stored = '', wakes = 0, reads = 0;
        const api = { write: async (_key: string, value: string) => { stored = value; }, read: async () => ++reads === 1 ? 'done:unrelated' : `done:${token}`, remove: async () => { stored = ''; }, now: () => clock, sleep: async (ms: number) => { clock += ms; }, wake: () => { wakes++; } };
        // ============================================================================
        // ACT
        // ============================================================================
        await requestRoleReuse('11', token, api, 100);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(reads).toBe(2);
        expect(wakes).toBe(1);
        expect(stored).toBe('');
    });
    it('does not navigate or acknowledge a reload when writing the acknowledgement fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const token = '11111111-1111-4111-8111-111111111111';
        let navigated = false;
        const api = { read: async () => token, write: async () => { throw new Error('storage failed'); }, navigate: () => { navigated = true; } };
        // ============================================================================
        // ACT
        // ============================================================================
        const operation = respondToRoleReuse('11', api);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(operation).rejects.toThrow('storage failed');
        expect(navigated).toBe(false);
    });
    it('removes a reload request when its write has an uncertain outcome', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const token = '11111111-1111-4111-8111-111111111111';
        let stored = '';
        const api = { write: async (_key: string, value: string) => { stored = value; throw new Error('connection lost'); }, read: async () => stored, remove: async () => { stored = ''; }, now: () => 0, sleep: async () => {}, wake: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestRoleReuse('11', token, api);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('outcome is unknown');
        expect(stored).toBe('');
    });
    it('does not pair a process or incoming overlay more than once', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const outgoing = [{ restorePid: '11', overlayId: 'old', layoutId: 'inventory' }, { restorePid: '11', overlayId: 'old-copy', layoutId: 'inventory' }];
        const incoming = [{ overlayId: 'new', layoutId: 'hunting' }, { overlayId: 'new', layoutId: 'hunting' }];
        // ============================================================================
        // ACT
        // ============================================================================
        const plan = planRoleWindowReuse(outgoing, incoming);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(plan.pairs).toHaveLength(0);
        expect(plan.close).toEqual(outgoing);
        expect(plan.open).toEqual(incoming);
    });
    it('keeps a shared overlay identity with its existing process across roles', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const outgoing = [{ restorePid: '11', overlayId: 'first', layoutId: 'inventory' }, { restorePid: '12', overlayId: 'shared', layoutId: 'loot' }];
        const incoming = [{ overlayId: 'shared', layoutId: 'loot' }, { overlayId: 'new', layoutId: 'hunting' }];
        // ============================================================================
        // ACT
        // ============================================================================
        const plan = planRoleWindowReuse(outgoing, incoming);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(plan.pairs).toEqual([{ outgoing: outgoing[1], incoming: incoming[0] }, { outgoing: outgoing[0], incoming: incoming[1] }]);
    });
    it('recognizes only completed identification for the same process and launch', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pending = new PendingOverlayLaunches<{ layoutId: string }>();
        pending.add('launch', { layoutId: 'hunting' });
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        // ============================================================================
        // ACT
        // ============================================================================
        const claim = pending.identify('launch', 42, async () => { await gate; });
        const before = pending.completed('launch', 42);
        release(); await claim;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toBe(false);
        expect(pending.completed('launch', 42)).toBe(true);
        expect(pending.completed('launch', 43)).toBe(false);
        expect(pending.completed('unknown', 42)).toBe(false);
    });
    it('uses one prefetched settings snapshot for all concurrent restored launches', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let reads = 0, release!: (value: { inspector: boolean }) => void;
        const settings = new Promise<{ inspector: boolean }>(resolve => { reads++; release = resolve; });
        const launches: Array<{ id: number; settings: { inspector: boolean } }> = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const result = launchRestoredOverlaysWithSettings([1, 2, 3], settings, async (id, snapshot) => { launches.push({ id, settings: snapshot }); });
        expect(launches).toEqual([]);
        const snapshot = { inspector: true };
        release(snapshot);
        await result;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(reads).toBe(1);
        expect(launches.map(item => item.id)).toEqual([1, 2, 3]);
        expect(launches.every(item => item.settings === snapshot)).toBe(true);
    });
    it('cancels a delayed storage identification when direct initialization arrives', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let callback: (() => void) | undefined;
        let sent = 0;
        const schedule = (fn: () => void) => { callback = fn; return 1; };
        const cancel = () => { callback = undefined; };
        // ============================================================================
        // ACT
        // ============================================================================
        const stop = scheduleIdentificationFallback(true, () => { sent++; }, schedule, cancel);
        stop();
        callback?.();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent).toBe(0);
    });
    it('sends delayed identification on timeout and immediately without a launch token', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let callback: (() => void) | undefined;
        let sent = 0;
        const schedule = (fn: () => void) => { callback = fn; return 1; };
        // ============================================================================
        // ACT
        // ============================================================================
        scheduleIdentificationFallback(true, () => { sent++; }, schedule, () => {});
        expect(sent).toBe(0);
        callback?.();
        scheduleIdentificationFallback(false, () => { sent++; }, schedule, () => {});
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent).toBe(2);
    });
    it('shares one initialization across concurrent direct and stored identification', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pending = new PendingOverlayLaunches<{ layoutId: string }>();
        pending.add('launch', { layoutId: 'hunting' });
        let release!: () => void, count = 0;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const initialize = async (value: { layoutId: string }) => { count++; expect(value.layoutId).toBe('hunting'); await gate; };
        // ============================================================================
        // ACT
        // ============================================================================
        const first = pending.identify('launch', 42, initialize);
        const duplicate = pending.identify('launch', 42, initialize);
        const conflict = await pending.identify('launch', 43, initialize);
        release();
        const results = await Promise.all([first, duplicate]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual([true, true]);
        expect(conflict).toBe(false);
        expect(count).toBe(1);
        expect(await pending.identify('launch', 42, initialize)).toBe(true);
        expect(count).toBe(1);
    });
    it('retries initialization after the first attempt fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pending = new PendingOverlayLaunches<string>(); pending.add('launch', 'saved');
        // ============================================================================
        // ACT
        // ============================================================================
        await expect(pending.identify('launch', 42, async () => { throw new Error('write failed'); })).rejects.toThrow('write failed');
        let received = '';
        const retried = await pending.identify('launch', 42, async value => { received = value; });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(retried).toBe(true);
        expect(received).toBe('saved');
    });
    it('removes closed records concurrently and waits for all removals on failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const started: string[] = [], completed: string[] = [];
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        // ============================================================================
        // ACT
        // ============================================================================
        const removal = removeClosedOverlayRecords(['1', '2'], async pid => {
            started.push(pid);
            if (pid === '1') throw new Error('remove failed');
            await gate; completed.push(pid);
        });
        let settled = false;
        void removal.catch(() => { settled = true; });
        await Promise.resolve(); await Promise.resolve();
        const beforeRelease = { started: [...started], settled };
        release();
        await expect(removal).rejects.toThrow('remove failed');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRelease).toEqual({ started: ['1', '2'], settled: false });
        expect(completed).toEqual(['2']);
    });
    it('reuses the committed active role and retains it if a write fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let reads = 0, writes = 0;
        const role = new ActiveOverlayRole(async () => { reads++; return 'hunter'; }, async value => { writes++; if (value === 'trader') throw new Error('write failed'); });
        // ============================================================================
        // ACT
        // ============================================================================
        const initial = await role.get();
        await role.set('collector');
        await expect(role.set('trader')).rejects.toThrow('write failed');
        const current = await role.get();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect({ initial, current, reads, writes }).toEqual({ initial: 'hunter', current: 'collector', reads: 1, writes: 2 });
    });
    it('retries an active-role read after storage fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let reads = 0;
        const role = new ActiveOverlayRole(async () => { if (++reads === 1) throw new Error('read failed'); return 'hunter'; }, async () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        await expect(role.get()).rejects.toThrow('read failed');
        const value = await role.get();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(value).toBe('hunter');
        expect(reads).toBe(2);
    });
    it('does not let a delayed startup read overwrite a newer committed role', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: (value: string) => void;
        const pending = new Promise<string>(resolve => { release = resolve; });
        const role = new ActiveOverlayRole(() => pending, async () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        const startup = role.get();
        await role.set('hunter');
        release('all');
        const loaded = await startup;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded).toBe('hunter');
        expect(await role.get()).toBe('hunter');
    });
    it('saves outgoing overlays while the role groups are loading', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: (value: Record<string, string[]>) => void;
        const groups = new Promise<Record<string, string[]>>(resolve => { release = resolve; });
        let snapshotStarted = false; const opened: string[][] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const switching = switchRoleOverlays('all', 'hunter', groups, {
            snapshot: async () => { snapshotStarted = true; return ['outgoing']; },
            persist: async () => {}, close: async () => {}, activate: async () => {}, open: async rows => { opened.push(rows); },
        });
        await Promise.resolve();
        const startedBeforeGroupsLoaded = snapshotStarted;
        release({ hunter: ['incoming'] }); await switching;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(startedBeforeGroupsLoaded).toBe(true);
        expect(opened).toEqual([['incoming']]);
    });
    it('reports each role switch stage without affecting switch behavior', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const stages: string[] = [];
        const groups = { hunter: ['incoming'] } as Record<string, string[]>;
        // ============================================================================
        // ACT
        // ============================================================================
        await switchRoleOverlays('all', 'hunter', groups, {
            snapshot: async () => ['outgoing'], persist: async () => {}, close: async () => {},
            activate: async () => {}, open: async () => {},
            stage: value => { stages.push(value); },
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stages).toEqual(['snapshot-start', 'snapshot-complete', 'persist-start', 'persist-complete', 'close-start', 'close-complete', 'activate-start', 'activate-complete', 'open-start', 'open-complete']);
        expect(groups.all).toEqual(['outgoing']);
    });
    it('keeps the previous committed snapshot when geometry publication fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const oldId = '00000000-0000-4000-8000-000000000001';
        const newId = '00000000-0000-4000-8000-000000000002';
        const oldGeometry = { x: 1, y: 2, width: 300, height: 200 };
        const newGeometry = { x: 20, y: 30, width: 400, height: 250 };
        const staged = new Map([[oldId, { mode: 'old' }]]);
        let published: RememberedOverlayGeometry = { geometry: oldGeometry, snapshotId: oldId };

        // ============================================================================
        // ACT
        // ============================================================================
        const write = publishRememberedOverlayGeometry(newGeometry, newId,
            async id => { staged.set(id, { mode: 'new' }); },
            async () => { throw new Error('geometry storage failed'); });
        const outcome = await Promise.allSettled([write]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(outcome[0].status).toBe('rejected');
        expect(published).toEqual({ geometry: oldGeometry, snapshotId: oldId });
        expect(staged.get(published.snapshotId)).toEqual({ mode: 'old' });
        expect(staged.get(newId)).toEqual({ mode: 'new' });
    });

    it('publishes geometry only after backend staging succeeds', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const snapshotId = '00000000-0000-4000-8000-000000000003';
        const geometry = { x: 0, y: 0, width: 300, height: 200 };
        const events: string[] = [];

        // ============================================================================
        // ACT
        // ============================================================================
        await publishRememberedOverlayGeometry(geometry, snapshotId,
            async () => { events.push('stage'); },
            async record => { events.push(`publish:${record.snapshotId}`); });
        const failure = publishRememberedOverlayGeometry(geometry, snapshotId,
            async () => { throw new Error('state storage failed'); },
            async () => { events.push('unexpected publish'); });
        const outcome = await Promise.allSettled([failure]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['stage', `publish:${snapshotId}`]);
        expect(outcome[0].status).toBe('rejected');
    });
    it('creates stable and distinct Neutralino-compatible geometry keys', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layoutId = 'my.layout/with characters and spaces';

        // ============================================================================
        // ACT
        // ============================================================================
        const key = await rememberedOverlayGeometryKey(layoutId);
        const same = await rememberedOverlayGeometryKey(layoutId);
        const other = await rememberedOverlayGeometryKey(`${layoutId}-other`);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(key).toMatch(/^[a-zA-Z-_0-9]{1,50}$/);
        expect(key).toBe(same);
        expect(key).not.toBe(other);
    });
    it('uses the chooser position and copies the open overlay size independently', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const chooser = { x: 40, y: 60 };
        const open = { x: 100, y: 200, width: 500, height: 300, userSize: { width: 480, height: 280 }, layoutZoom: 1.5 };
        const remembered = { x: 800, y: 900, width: 200, height: 100 };

        // ============================================================================
        // ACT
        // ============================================================================
        const selected = chooseOverlayGeometry(chooser, open, remembered);
        if (selected?.geometry.userSize) selected.geometry.userSize.width = 400;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected).toEqual({ source: 'open', geometry: { x: 40, y: 60, width: 500, height: 300, userSize: { width: 400, height: 280 }, layoutZoom: 1.5 } });
        expect(open.userSize.width).toBe(480);
    });

    it('restores remembered position and size only when no copy is open', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const remembered = { x: -100, y: 120, width: 450, height: 300 };

        // ============================================================================
        // ACT
        // ============================================================================
        const selected = chooseOverlayGeometry({ x: 10, y: 20 }, undefined, remembered);
        const firstUse = chooseOverlayGeometry({ x: 10, y: 20 }, undefined, undefined);
        const invalid = chooseOverlayGeometry({ x: 10, y: 20 }, undefined, { ...remembered, width: 0 });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected?.source).toBe('remembered');
        expect(selected?.geometry).toEqual({ ...remembered, userSize: undefined });
        expect(firstUse).toBeUndefined();
        expect(invalid).toBeUndefined();
    });

    it('serializes close saves in request order and continues after a failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const queue = new SerializedOverlayCloses();
        const events: string[] = [];
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });

        // ============================================================================
        // ACT
        // ============================================================================
        const first = queue.run('layout', async () => { events.push('first-start'); await gate; events.push('first-end'); throw new Error('save failed'); });
        const second = queue.run('layout', async () => { events.push('second'); });
        await Promise.resolve();
        const whileBlocked = [...events];
        release();
        const results = await Promise.allSettled([first, second]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(whileBlocked).toEqual(['first-start']);
        expect(events).toEqual(['first-start', 'first-end', 'second']);
        expect(results.map(result => result.status)).toEqual(['rejected', 'fulfilled']);
    });
    it('does not block another layout while a close save is pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const queue = new SerializedOverlayCloses();
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const events: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const first = queue.run('first', async () => { await gate; events.push('first'); });
        const second = queue.run('second', async () => { events.push('second'); });
        await second;
        const beforeRelease = [...events];
        release();
        await first;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRelease).toEqual(['second']);
        expect(events).toEqual(['second', 'first']);
    });
    it('restores position after sizing even when the platform recenters on resize', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let position = { x: 0, y: 0 };
        // ============================================================================
        // ACT
        // ============================================================================
        await restoreOverlayGeometry({ x: 120, y: 250, width: 600, height: 400 }, {
            setSize: async () => { position = { x: 500, y: 500 }; },
            move: async (x, y) => { position = { x, y }; },
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(position).toEqual({ x: 120, y: 250 });
    });
    it('skips only a verified matching resize before restoring position', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [], geometry = { x: 100, y: 100, width: 800, height: 650 };
        const api = { setSize: async () => { events.push('size'); }, move: async () => { events.push('move'); } };
        // ============================================================================
        // ACT
        // ============================================================================
        await restoreOverlayGeometry(geometry, api, { width: 800, height: 650 });
        const matching = [...events]; events.length = 0;
        await restoreOverlayGeometry(geometry, api, { width: 799, height: 650 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(matching).toEqual(['move']);
        expect(events).toEqual(['size', 'move']);
    });
    it('starts both native geometry reads without waiting for either one', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const started: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const read = readOverlayGeometry({
            getPosition: async () => { started.push('position'); await gate; return { x: 12, y: 34 }; },
            getSize: async () => { started.push('size'); return { width: 200, height: 100 }; },
        });
        const beforeRelease = [...started];
        release();
        const geometry = await read;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRelease).toEqual(['position', 'size']);
        expect(geometry).toEqual({ position: { x: 12, y: 34 }, size: { width: 200, height: 100 } });
    });
    it('acknowledges duplicate direct save requests only after one successful save', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, saves = 0, acknowledgements = 0;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const receiver = new DirectOverlaySaveReceiver();
        const token = '11111111-1111-4111-8111-111111111111';
        const save = async () => { saves++; await gate; };
        // ============================================================================
        // ACT
        // ============================================================================
        const first = receiver.respond(token, save, () => { acknowledgements++; });
        const second = receiver.respond(token, save, () => { acknowledgements++; });
        await Promise.resolve();
        const before = acknowledgements;
        release(); await Promise.all([first, second]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toBe(0);
        expect(saves).toBe(1);
        expect(acknowledgements).toBe(2);
    });
    it('does not acknowledge a failed direct save and permits a retry', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const receiver = new DirectOverlaySaveReceiver();
        const token = '11111111-1111-4111-8111-111111111111';
        let acknowledgements = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        await expect(receiver.respond(token, async () => { throw new Error('save failed'); }, () => { acknowledgements++; })).rejects.toThrow('save failed');
        await receiver.respond(token, async () => {}, () => { acknowledgements++; });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(acknowledgements).toBe(1);
    });
    it('falls back to storage only for windows not acknowledged by direct saves', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const writes: string[] = [];
        const storage = { read: async () => 'done:token', write: async (key: string) => { writes.push(key); }, remove: async () => {}, now: () => 0, sleep: async () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        const remaining = await requestOverlaySaves(['11', '22'], 'token', storage, 100, () => {}, () => {}, undefined, async () => ['22']);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(remaining).toEqual([]);
        expect(writes).toEqual(['overlay-save-22']);
    });
    it('waits for each open window to save its latest position before taking a snapshot', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new Map<string, string>();
        const saved: string[] = [];
        let now = 0;
        const api = { read: async (key: string) => storage.get(key), write: async (key: string, value: string) => { storage.set(key, value); }, remove: async (key: string) => { storage.delete(key); } };
        // ============================================================================
        // ACT
        // ============================================================================
        const timedOut = await requestOverlaySaves(['11', '22'], 'session', { ...api, now: () => now, sleep: async () => {
            now += 10;
            await Promise.all(['22', '11'].map(pid => respondToOverlaySave(pid, api, async () => { saved.push(pid); })));
        } }, 100);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(timedOut).toEqual([]);
        expect(saved.sort()).toEqual(['11', '22']);
        expect(storage.size).toBe(0);
    });
    it('wakes overlays after every save request is stored and tolerates a failed wake', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new Map<string, string>();
        const observed: string[][] = [];
        let now = 0;
        const api = {
            read: async (key: string) => storage.get(key),
            write: async (key: string, value: string) => { storage.set(key, value); },
            remove: async (key: string) => { storage.delete(key); },
            now: () => now,
            sleep: async () => { now += 10; storage.set('overlay-save-11', 'done:session'); storage.set('overlay-save-22', 'done:session'); },
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const timedOut = await requestOverlaySaves(['11', '22'], 'session', api, 100, () => {
            observed.push([...storage.keys()].sort());
            throw new Error('direct channel unavailable');
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(observed).toEqual([['overlay-save-11', 'overlay-save-22']]);
        expect(timedOut).toEqual([]);
        expect(storage.size).toBe(0);
    });
    it('excludes stale records while saving each live outgoing overlay', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = [{ restorePid: '1', x: 1 }, { restorePid: '2', x: 2 }, { restorePid: '3', x: 3 }, { restorePid: '4', x: 4 }];
        let requested: string[] = [];
        const discarded: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await snapshotRoleOverlays('1', {
            read: async () => records,
            save: async pids => { requested = pids; records[1].x = 20; return ['3']; },
            isAlive: async pid => pid !== '3', discard: async row => { discarded.push(row.restorePid); },
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(requested).toEqual(['2', '3', '4']);
        expect(discarded).toEqual(['3']);
        expect(result).toEqual([{ restorePid: '2', x: 20 }, { restorePid: '4', x: 4 }]);
    });
    it('omits a window closed while acknowledged records are being read', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const seen: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const records = await readAcknowledgedOverlayRecords(['2', '3'], {
            read: async pid => { seen.push(`record:${pid}`); return { restorePid: pid }; },
            closed: async pid => { seen.push(`closed:${pid}`); return pid === '3'; },
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(records).toEqual([{ restorePid: '2' }]);
        expect(seen.sort()).toEqual(['closed:2', 'closed:3', 'record:2', 'record:3']);
    });
    it('reads saved windows while request cleanup is still in progress', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, readStarted!: () => void;
        const cleanupGate = new Promise<void>(resolve => { release = resolve; });
        const reading = new Promise<void>(resolve => { readStarted = resolve; });
        let cleanupFinished = false, readBeforeCleanup = false;
        const storage = {
            read: async () => 'done:token', write: async () => {},
            remove: async () => { await cleanupGate; cleanupFinished = true; },
            now: () => 0, sleep: async () => {},
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const snapshot = snapshotRoleOverlays('1', {
            read: async pids => {
                if (pids) { readBeforeCleanup = !cleanupFinished; readStarted(); }
                return [{ restorePid: '2' }];
            },
            save: (pids, afterWait) => requestOverlaySaves(pids, 'token', storage, 100, () => {}, () => {}, afterWait),
            isAlive: async () => true, discard: async () => {},
        });
        await reading;
        const beforeRelease = cleanupFinished;
        release();
        const result = await snapshot;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readBeforeCleanup).toBe(true);
        expect(beforeRelease).toBe(false);
        expect(cleanupFinished).toBe(true);
        expect(result).toEqual([{ restorePid: '2' }]);
    });
    it('waits for request cleanup before reporting a snapshot failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, cleanupStarted!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const started = new Promise<void>(resolve => { cleanupStarted = resolve; });
        let settled = false;
        const storage = { read: async () => 'done:token', write: async () => {}, remove: async () => { cleanupStarted(); await gate; }, now: () => 0, sleep: async () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        const operation = requestOverlaySaves(['2'], 'token', storage, 100, () => {}, () => {}, async () => { throw new Error('record read failed'); });
        void operation.catch(() => { settled = true; });
        await started; await Promise.resolve();
        const beforeRelease = settled;
        release();
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(operation).rejects.toThrow('record read failed');
        expect(beforeRelease).toBe(false);
    });
    it('rereads only acknowledged outgoing windows after saving', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const reads: Array<string[] | undefined> = [];
        const records = [{ restorePid: '1', x: 1 }, { restorePid: '2', x: 2 }, { restorePid: '3', x: 3 }];
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await snapshotRoleOverlays('1', {
            read: async pids => { reads.push(pids); return pids ? [{ restorePid: '2', x: 20 }] : records; },
            save: async () => ['3'], isAlive: async () => false, discard: async () => {},
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(reads).toEqual([undefined, ['2']]);
        expect(result).toEqual([{ restorePid: '2', x: 20 }]);
    });
    it('does not proceed when a live outgoing overlay fails to save', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        const groups: Record<string, { restorePid: string }[]> = {};
        // ============================================================================
        // ACT
        // ============================================================================
        const operation = switchRoleOverlays('all', 'hunter', groups, {
            snapshot: () => snapshotRoleOverlays('1', { read: async () => [{ restorePid: '2' }], save: async () => ['2'], isAlive: async () => true, discard: async () => { events.push('discard'); } }),
            persist: async () => { events.push('persist'); }, close: async () => { events.push('close'); },
            activate: async () => { events.push('activate'); }, open: async () => { events.push('open'); },
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(operation).rejects.toThrow('Some overlays could not save their position');
        expect(events).toEqual([]);
        expect(groups).toEqual({});
    });
    it('does not acknowledge an obsolete save request', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new Map([['overlay-save-11', 'old']]);
        const api = { read: async (key: string) => storage.get(key), write: async (key: string, value: string) => { storage.set(key, value); }, remove: async (key: string) => { storage.delete(key); } };
        // ============================================================================
        // ACT
        // ============================================================================
        await respondToOverlaySave('11', api, async () => { storage.set('overlay-save-11', 'new'); });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(storage.get('overlay-save-11')).toBe('new');
    });
    it('keeps saved geometry attached to each launch when windows identify out of order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const overlays = [{ id: 'first', x: 50, y: 100 }, { id: 'second', x: 600, y: 300 }];
        const pending = new PendingOverlayLaunches<(typeof overlays)[number]>();
        const launched: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        await launchRestoredOverlays(overlays, async overlay => { const token = `launch-${overlay.id}`; pending.add(token, overlay); launched.push(token); });
        const identified = [...launched].reverse().map(token => pending.take(token));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(identified).toEqual([{ id: 'second', x: 600, y: 300 }, { id: 'first', x: 50, y: 100 }]);
        expect(pending.take('launch-first')).toBeUndefined();
    });
    it('restores windows at zero coordinates and rejects invalid sizes', () => {
        // ARRANGE / ACT / ASSERT
        expect(validOverlayGeometry(0, 0, 400, 300)).toBe(true);
        expect(validOverlayGeometry(-50, 0, 400, 300)).toBe(true);
        expect(validOverlayGeometry(0, 0, 0, 300)).toBe(false);
        expect(validOverlayGeometry(NaN, 0, 400, 300)).toBe(false);
    });
    it('ignores stale heartbeat records but preserves a clean shutdown across long gaps', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const now = 1_000_000;
        const old = { time: 1, layoutId: 'old' };
        const live = { time: now - 1000, layoutId: 'live' };
        // ============================================================================
        // ACT
        // ============================================================================
        const recovery = selectRestoredWindows([old, live], undefined, now);
        const clean = selectRestoredWindows([old], { state: 'clean', windows: [old] }, now);
        const allClosed = selectRestoredWindows([live], { state: 'clean', windows: [] }, now);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(recovery).toEqual([live]);
        expect(clean).toEqual([old]);
        expect(allClosed).toEqual([]);
    });
    it('saves and closes the old role before opening the selected group', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        const groups: Record<string, string[]> = { trader: ['trade'] };
        // ============================================================================
        // ACT
        // ============================================================================
        await switchRoleOverlays('hunter', 'trader', groups, {
            snapshot: async () => { events.push('save'); return ['hunt']; },
            persist: async () => { events.push('persist'); },
            close: async () => { events.push('close'); },
            activate: async () => { events.push('activate'); },
            open: async rows => { events.push(`open:${rows.join(',')}`); },
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(groups.hunter).toEqual(['hunt']);
        expect(events).toEqual(['save', 'persist', 'close', 'activate', 'open:trade']);
    });
    it('does not activate another role if closing fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const operation = switchRoleOverlays('hunter', 'trader', {}, {
            snapshot: async () => ['hunt'], persist: async () => {},
            close: async () => { throw new Error('close failed'); },
            activate: async () => { events.push('activate'); },
            open: async () => { events.push('open'); },
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(operation).rejects.toThrow('close failed');
        expect(events).toEqual([]);
    });
    it('uses an icon-sized square as the native minimum', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const iconWidth = 20, margin = 4;
        // ============================================================================
        // ACT
        // ============================================================================
        const nativeMinimum = MINIMIZED_OVERLAY_SIZE;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(nativeMinimum).toBe(iconWidth + 2 * margin);
    });
    it('restores every role group from a clean snapshot', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const windows = Array.from({ length: 8 }, (_, index) => ({ layoutId: `layout-${index}`, time: index, role: index < 4 ? 'hunter' : 'trader' }));
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = selectRestoredWindows([], { state: 'clean', windows }, 10);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored).toEqual(windows);
    });
    it('retains a restored overlay identity and assigns new identities to legacy windows', () => {
        // ARRANGE
        const ids = ['first', 'second']; let index = 0;
        const create = () => ids[index++];
        // ACT
        const restored = overlayIdentity('existing', create);
        const legacy = overlayIdentity(undefined, create);
        const another = overlayIdentity('', create);
        // ASSERT
        expect(restored).toBe('existing');
        expect(legacy).toBe('first');
        expect(another).toBe('second');
    });
    it('waits for in-flight writes before removing an explicitly closed window', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        let release!: () => void;
        const pending = new Promise<void>(resolve => { release = resolve; });
        const writes = new OverlayWrites(async () => { events.push('write'); await pending; }, async () => { events.push('remove'); });
        // ============================================================================
        // ACT
        // ============================================================================
        const save = writes.save();
        await Promise.resolve();
        const close = writes.close(true);
        const late = writes.save();
        release();
        await Promise.all([save, close, late]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['write', 'remove']);
    });
    it('keeps the last saved record when the entire client exits', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        const writes = new OverlayWrites(async () => { events.push('write'); }, async () => { events.push('remove'); });
        // ============================================================================
        // ACT
        // ============================================================================
        await writes.save(); await writes.close(false); await writes.save();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['write']);
    });
    it('excludes windows closed after the shutdown snapshot was taken', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const windows = [{ restorePid: '10', layoutId: 'closed' }, { restorePid: '11', layoutId: 'open' }];
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = excludeClosed(windows, ['overlay-closed-10']);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored).toEqual([{ restorePid: '11', layoutId: 'open' }]);
    });
});

it('does not create an extra scanner during startup', async () => {
    // ARRANGE
    const source = await Bun.file(new URL('./windows.ts', import.meta.url)).text();
    // ACT
    const opensExtraScanner = source.includes('unattendedScannerLaunch(');
    // ASSERT
    expect(opensExtraScanner).toBe(false);
});
it('closes a never-displayed unchanged window without asking the stalled backend to remember it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { prepareOverlayClose } = await import('./overlayLifecycle');
    const calls: string[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const remembered = await prepareOverlayClose({ remove: true, internal: false, displayed: false, changed: false }, async () => { calls.push('save'); }, async () => { calls.push('remember'); });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(remembered).toBe(false);
    expect(calls).toEqual([]);
});

it('requires the normal save for displayed or changed windows', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { prepareOverlayClose } = await import('./overlayLifecycle');
    const calls: string[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    for (const state of [{ displayed: true, changed: false }, { displayed: false, changed: true }]) {
        await prepareOverlayClose({ remove: true, internal: false, ...state }, async () => { calls.push('save'); }, async () => { calls.push('remember'); });
    }
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calls).toEqual(['save', 'remember', 'save', 'remember']);
});

it('queues a close without waiting for main-client processing', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { queueOverlayClose } = await import('./overlayLifecycle');
    const messages: unknown[] = [];
    const payload = { pid: 42, overlayId: 'overlay-a', layoutId: 'layout-a', geometry: { x: 1, y: 2, width: 100, height: 100 } };
    // ============================================================================
    // ACT
    // ============================================================================
    await queueOverlayClose(payload, async message => { messages.push(message); });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(messages).toEqual([{ type: 'overlay-close-request', payload, to: 'entropia-flow-client' }]);
});

describe('opening an overlay from a registered source', () => {
    it('skips an exited source and saves the next source', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const entries = [{ pid: 1, overlayId: 'stale' }, { pid: 2, overlayId: 'live' }];
        const discarded: number[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await selectLiveOverlaySource({
            select: () => entries[0], save: async source => source.pid === 2,
            isAlive: async () => false, discard: source => { discarded.push(source.pid); entries.shift(); },
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ pid: 2, overlayId: 'live' });
        expect(discarded).toEqual([1]);
    });
    it('reports a failed save for a live source without discarding it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let discarded = false;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = selectLiveOverlaySource({ select: () => ({ pid: 1, overlayId: 'live' }), save: async () => false, isAlive: async () => true, discard: () => { discarded = true; } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('Could not read the open overlay position');
        expect(discarded).toBe(false);
    });
    it('falls back when the only registered source has exited', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let present = true;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await selectLiveOverlaySource({ select: () => present ? { pid: 1, overlayId: 'stale' } : undefined, save: async () => false, isAlive: async () => false, discard: () => { present = false; } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBeUndefined();
    });
});
