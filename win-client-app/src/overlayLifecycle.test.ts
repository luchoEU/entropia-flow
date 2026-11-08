import { describe, expect, it } from 'bun:test';
import { snapshotRoleOverlays, switchRoleOverlays, MINIMIZED_OVERLAY_SIZE, chooseOverlayGeometry, excludeClosed, OverlayWrites, PendingOverlayLaunches, publishRememberedOverlayGeometry, rememberedOverlayGeometryKey, selectRestoredWindows, overlayIdentity, validOverlayGeometry, launchRestoredOverlays, respondToOverlaySave, requestOverlaySaves, restoreOverlayGeometry, SerializedOverlayCloses, type RememberedOverlayGeometry } from './overlayLifecycle';

describe('overlay restoration', () => {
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
        const first = queue.run(async () => { events.push('first-start'); await gate; events.push('first-end'); throw new Error('save failed'); });
        const second = queue.run(async () => { events.push('second'); });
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
