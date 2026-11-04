import { describe, expect, it } from 'bun:test';
import { excludeClosed, OverlayWrites, PendingOverlayLaunches, selectRestoredWindows, overlayIdentity, validOverlayGeometry, launchRestoredOverlays, respondToOverlaySave, requestOverlaySaves, restoreOverlayGeometry } from './overlayLifecycle';

describe('overlay restoration', () => {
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
