import { describe, expect, it } from 'bun:test';
import { WindowDataPublisher, receiveStreamSnapshot, stripDirectSnapshotMetadata } from './windowDataPublisher';
import { applyDelta } from '../../chrome-extension/src/stream/delta';
import { setItemActionTimingSink } from '../../chrome-extension/src/stream/itemActionTiming';

describe('window data publication', () => {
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
