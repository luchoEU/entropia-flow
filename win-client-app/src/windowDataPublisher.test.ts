import { describe, expect, it } from 'bun:test';
import { RecoverySnapshotSchedule, StreamPublicationAuthority, StreamPublicationTicker, WindowDataPublisher, publishContinuousStream, receiveStreamSnapshot, stripDirectSnapshotMetadata } from './windowDataPublisher';
import { applyDelta } from '../../chrome-extension/src/stream/delta';
import { setItemActionTimingSink } from '../../chrome-extension/src/stream/itemActionTiming';

describe('window data publication', () => {
    it('limits repeated writes of a representative large unchanged recovery snapshot', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let now = 0, bytesWritten = 0, heartbeats = 0;
        const snapshot = { payload: 'x'.repeat(7_600_000) };
        const relay = { ready: true, publish: (_sequence: number, data: unknown) => { heartbeats++; return { snapshot: data }; } };
        const storage = new WindowDataPublisher(async (key, value) => { if (key === 'stream') bytesWritten += value.length; });
        const schedule = new RecoverySnapshotSchedule(() => now);
        // ============================================================================
        // ACT
        // ============================================================================
        for (let sequence = 1; sequence <= 20; sequence++) {
            now = (sequence - 1) * 50;
            publishContinuousStream(sequence, snapshot, relay, storage, () => {}, schedule);
            for (let i = 0; i < 8; i++) await Promise.resolve();
        }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(heartbeats).toBe(20);
        expect(bytesWritten).toBe(JSON.stringify(snapshot).length * 5);
    });
    it('coalesces unchanged recovery writes while keeping heartbeats and immediate fallback', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let now = 0;
        const heartbeats: number[] = [], writes: string[] = [];
        const relay = { ready: true, publish: (sequence: number, value: unknown) => { heartbeats.push(sequence); return { snapshot: value }; } };
        const storage = new WindowDataPublisher(async (key, value) => { if (key === 'streamVer') writes.push(value); });
        const schedule = new RecoverySnapshotSchedule(() => now);
        const first = { value: 1 }, changed = { value: 2 };
        const pulse = async (version: number, snapshot: object) => { publishContinuousStream(version, snapshot, relay, storage, () => {}, schedule); for (let i = 0; i < 8; i++) await Promise.resolve(); };
        // ============================================================================
        // ACT
        // ============================================================================
        await pulse(1, first); now = 50; await pulse(2, first); now = 100; await pulse(3, first);
        now = 150; await pulse(4, changed); now = 200; await pulse(5, changed);
        relay.ready = false; now = 201; await pulse(6, changed); now = 202; await pulse(7, changed);
        relay.ready = true; now = 402; await pulse(8, changed);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(heartbeats).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
        expect(writes).toEqual(['1', '4', '6', '7', '8']);
    });
    it('retries a failed recovery write without waiting for the interval', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let now = 0, attempts = 0;
        const relay = { ready: true, publish: (_sequence: number, value: unknown) => ({ snapshot: value }) };
        const errors: unknown[] = [], writes: string[] = [];
        const storage = new WindowDataPublisher(async (key, value) => { if (key === 'stream' && ++attempts === 1) throw new Error('temporary'); if (key === 'streamVer') writes.push(value); });
        const schedule = new RecoverySnapshotSchedule(() => now), snapshot = { value: 1 };
        // ============================================================================
        // ACT
        // ============================================================================
        publishContinuousStream(1, snapshot, relay, storage, error => errors.push(error), schedule);
        for (let i = 0; i < 10; i++) await Promise.resolve();
        now = 50; publishContinuousStream(2, snapshot, relay, storage, error => errors.push(error), schedule);
        for (let i = 0; i < 10; i++) await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(errors).toHaveLength(1);
        expect(writes).toEqual(['2']);
    });
    it('publishes a changed recovery snapshot as soon as a busy write completes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, now = 0;
        const held = new Promise<void>(resolve => { release = resolve; });
        const writes: string[] = [], sent: number[] = [];
        const relay = { ready: true, publish: (sequence: number, snapshot: unknown) => { sent.push(sequence); return { snapshot }; } };
        const storage = new WindowDataPublisher(async (key, value) => { if (key === 'stream' && value === '{"value":1}') await held; if (key === 'streamVer') writes.push(value); });
        const schedule = new RecoverySnapshotSchedule(() => now), first = { value: 1 }, changed = { value: 2 };
        // ============================================================================
        // ACT
        // ============================================================================
        publishContinuousStream(1, first, relay, storage, () => {}, schedule);
        now = 50; publishContinuousStream(2, changed, relay, storage, () => {}, schedule);
        release(); for (let i = 0; i < 10; i++) await Promise.resolve();
        now = 100; publishContinuousStream(3, changed, relay, storage, () => {}, schedule);
        for (let i = 0; i < 10; i++) await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent).toEqual([1, 2, 3]);
        expect(writes).toEqual(['1', '3']);
    });
    it('publishes continuously at 50 ms intervals even when the snapshot is unchanged', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let callback!: () => void, delay = 0, cleared = false, now = 0;
        const publications: number[] = [];
        const ticker = new StreamPublicationTicker(() => publications.push(now), (fn, ms) => { callback = fn; delay = ms; return 1 as any; }, () => { cleared = true; });
        // ============================================================================
        // ACT
        // ============================================================================
        ticker.start(); ticker.start();
        for (let i = 0; i < 5; i++) { now += delay; callback(); }
        ticker.stop();
        callback();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(delay).toBe(50);
        expect(publications).toEqual([50, 100, 150, 200, 250]);
        expect(cleared).toBe(true);
    });
    it('reproduces one-second gaps when the hidden host delays the periodic timer', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let scheduled!: () => void, now = 0
        const publications: number[] = []
        const ticker = new StreamPublicationTicker(() => publications.push(now), callback => { scheduled = callback; return 1 as any }, () => {})
        // ============================================================================
        // ACT
        // ============================================================================
        ticker.start()
        for (let i = 0; i < 3; i++) { now += 1000; scheduled() }
        ticker.stop()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(publications).toEqual([1000, 2000, 3000])
        expect(publications[2] - publications[1]).toBeGreaterThanOrEqual(200)
    })

    it('publishes from native wakeups when a background timer is delayed and stops with the session', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let scheduled!: () => void, now = 0
        const publications: number[] = []
        const ticker = new StreamPublicationTicker(() => publications.push(now), callback => { scheduled = callback; return 1 as any }, () => {})
        // ============================================================================
        // ACT
        // ============================================================================
        ticker.start()
        for (let i = 0; i < 5; i++) { now += 50; (ticker as any).pulse() }
        ticker.stop()
        ;(ticker as any).pulse()
        scheduled()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(publications).toEqual([50, 100, 150, 200, 250])
    })

    it('coalesces frequent native wakeups and publishes promptly after a delay', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let now = 0
        const publications: number[] = []
        const ticker = new StreamPublicationTicker(() => publications.push(now), () => 1 as any, () => {}, () => now)
        // ============================================================================
        // ACT
        // ============================================================================
        ticker.start()
        for (now = 25; now <= 150; now += 25) ticker.nativePulse()
        now = 300
        ticker.nativePulse()
        ticker.stop()
        ticker.nativePulse()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(publications).toEqual([25, 75, 125, 300])
    })

    it('does not queue periodic recovery writes behind an active stream write', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void;
        const held = new Promise<void>(resolve => { release = resolve; });
        const values = new Map<string, string>();
        const publisher = new WindowDataPublisher(async (key, value) => { if (key === 'stream' && value === '{"value":1}') await held; values.set(key, value); });
        // ============================================================================
        // ACT
        // ============================================================================
        const first = publisher.send('stream', 1, { value: 1 });
        const skipped = publisher.sendIfIdle('stream', 2, { value: 2 });
        const changed = publisher.send('stream', 3, { value: 3 });
        release(); await Promise.all([first, changed]);
        const recovery = publisher.sendIfIdle('stream', 4, { value: 3 });
        await recovery;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(skipped).toBeUndefined();
        expect(JSON.parse(values.get('stream')!)).toEqual({ value: 3 });
        expect(values.get('streamVer')).toBe('4');
    });
    it('ignores a queued timer callback from a previous ticker session', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const callbacks: (() => void)[] = [], publications: number[] = [];
        const ticker = new StreamPublicationTicker(() => publications.push(1), callback => { callbacks.push(callback); return callbacks.length as any; }, () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        ticker.start(); ticker.stop(); ticker.start();
        callbacks[0](); callbacks[1]();
        ticker.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(publications).toEqual([1]);
    });
    it('stops a superseded publication session and ignores obsolete authority checks', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const resolveChecks: ((value: string) => void)[] = [], superseded: string[] = [];
        let reads = 0;
        const authority = new StreamPublicationAuthority(() => { reads++; return new Promise(resolve => resolveChecks.push(resolve)); }, 'current', () => superseded.push('stopped'));
        // ============================================================================
        // ACT
        // ============================================================================
        authority.start(); authority.check(); authority.check();
        await Promise.resolve();
        authority.stop(); authority.start(); authority.check();
        await Promise.resolve();
        resolveChecks[0]('old');
        for (let i = 0; i < 5; i++) await Promise.resolve();
        const beforeCurrentCheck = [...superseded];
        resolveChecks[1]('new');
        for (let i = 0; i < 5; i++) await Promise.resolve();
        authority.check();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(reads).toBe(2);
        expect(beforeCurrentCheck).toEqual([]);
        expect(superseded).toEqual(['stopped']);
    });
    it('stops periodic publication after a replacement main session is observed', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let owner = 'first', tick!: () => void;
        const publications: string[] = [];
        const authority = new StreamPublicationAuthority(async () => owner, 'first', () => ticker.stop());
        const ticker = new StreamPublicationTicker(() => { authority.check(); publications.push(owner); }, callback => { tick = callback; return 1 as any; }, () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        authority.start(); ticker.start(); tick();
        await new Promise(resolve => setTimeout(resolve, 0));
        owner = 'second'; tick();
        await new Promise(resolve => setTimeout(resolve, 0));
        tick();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(publications).toEqual(['first', 'second']);
        authority.stop(); ticker.stop();
    });
    it('recognizes an empty stream even when transport metadata is present', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const snapshot = { __directEpoch: 'epoch', __directSequence: 4 };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = stripDirectSnapshotMetadata(snapshot);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({});
    });
    it('records correlated publication stages without logging snapshot data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        const timing = { id: '11111111-1111-4111-8111-111111111111', origin: '22222222-2222-4222-8222-222222222222', startedAt: Date.now() };
        const publisher = new WindowDataPublisher(async () => {});
        setItemActionTimingSink(value => events.push(value));
        // ============================================================================
        // ACT
        // ============================================================================
        try { await publisher.send('stream', 1, { value: 'private item' }, timing); }
        finally { setItemActionTimingSink(); }
        // ============================================================================
        // ASSERT
        // ============================================================================
        const records = events.map(value => JSON.parse(value.replace('Publication timing: ', '')));
        expect(records.map(value => value.stage)).toEqual(['serialize', 'queue', 'snapshot-write', 'version-write']);
        expect(records.every(value => value.id === timing.id && value.durationMs >= 0)).toBe(true);
        expect(events.join(' ')).not.toContain('private item');
    });
    it('replaces previous layout data when a complete snapshot clears a value', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const expanded = { layoutData: { window: { expandedValue: { value: 'full' }, search: 'ore' } } };
        const back = { layoutData: { window: { search: 'ore' } } };

        // ============================================================================
        // ACT
        // ============================================================================
        const incorrectlyMerged = applyDelta(expanded, back);
        const received = receiveStreamSnapshot(expanded, back);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(incorrectlyMerged.layoutData.window.expandedValue).toEqual({ value: 'full' });
        expect(received.layoutData).toEqual(back.layoutData);
    });
    it('reproduces how overlapping startup writes can replace real layouts with an old empty stream', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values = new Map<string, string>();
        let release!: () => void;
        const delayed = new Promise<void>(resolve => { release = resolve; });
        const write = async (key: string, value: string) => {
            if (key === 'stream' && value === '{}') await delayed;
            values.set(key, value);
        };

        // ============================================================================
        // ACT
        // ============================================================================
        const old = write('stream', '{}');
        await write('stream', JSON.stringify({ layouts: { hunt: {} } }));
        release(); await old;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.get('stream')).toBe('{}');
    });

    it('publishes each stream and version in order even when the first storage write is delayed', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values = new Map<string, string>(); const writes: string[] = [];
        let release!: () => void;
        const delayed = new Promise<void>(resolve => { release = resolve; });
        const publisher = new WindowDataPublisher(async (key, value) => {
            if (key === 'stream' && value === '{}') await delayed;
            values.set(key, value); writes.push(`${key}:${value}`);
        });

        // ============================================================================
        // ACT
        // ============================================================================
        const initial = publisher.send('stream', 1, {});
        const current = publisher.send('stream', 2, { layouts: { hunt: {} } });
        release(); await Promise.all([initial, current]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.parse(values.get('stream')!)).toEqual({ layouts: { hunt: {} } });
        expect(values.get('streamVer')).toBe('2');
        expect(writes).toEqual(['stream:{}', 'streamVer:1', 'stream:{"layouts":{"hunt":{}}}', 'streamVer:2']);
    });

    it('allows a later publication after an earlier storage write fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let calls = 0; const values = new Map<string, string>();
        const publisher = new WindowDataPublisher(async (key, value) => {
            if (++calls === 1) throw new Error('Storage temporarily unavailable');
            values.set(key, value);
        });

        // ============================================================================
        // ACT
        // ============================================================================
        const failed = publisher.send('stream', 1, {});
        const next = publisher.send('stream', 2, { layouts: {} });
        const results = await Promise.allSettled([failed, next]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results.map(result => result.status)).toEqual(['rejected', 'fulfilled']);
        expect(values.get('streamVer')).toBe('2');
    });
});
