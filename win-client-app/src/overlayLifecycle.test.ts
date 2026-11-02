import { describe, expect, it } from 'bun:test';
import { excludeClosed, OverlayWrites, selectRestoredWindows, overlayIdentity, validOverlayGeometry } from './overlayLifecycle';

describe('overlay restoration', () => {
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
