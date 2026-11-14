import { describe, expect, it } from 'bun:test';
import { StandaloneBackend } from './standaloneBackend';
import ViewSettings from '../../chrome-extension/src/background/settings/viewSettings';
import { StandaloneStorage } from './standaloneStorage';
import { URL_MY_ITEMS_DATA } from '../../chrome-extension/src/common/const';

function setup(requestFails = false) {
    let time = 0;
    const records = new Map<string, string>();
    const storage = {
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => {
            const value = records.get(key);
            if (value === undefined) throw { code: 'NE_ST_NOSTKEX' };
            return value;
        },
        setData: async (key: string, value: string | null) => {
            if (value === null) records.delete(key); else records.set(key, value);
        },
    };
    const alarm = {
        listen: (_callback: () => Promise<boolean>) => {},
        start: async (_seconds: number) => {},
        end: async () => true,
        getTimeLeft: async () => undefined,
        isActive: async () => true,
    };
    const request: typeof fetch = async input => {
        if (requestFails) throw new Error('Network failure');
        return {
            ok: true,
            status: 200,
            json: async () => input === URL_MY_ITEMS_DATA
                ? { items: [{ id: 1, name: 'Test Item', quantity: 1, value: 2.5, container: 'Storage' }] }
                : { statusCode: 200, accountBalance: 10 },
        } as Response;
    };
    return {
        storage,
        settings: (avatar: string) => new ViewSettings(new StandaloneStorage(storage, avatar)),
        advance: (seconds: number) => { time += seconds * 1000; },
        create: (avatarName: string, onInventorySummary?: (lastUpdated?: number) => void) => new StandaloneBackend({
            avatarName, storage, request, alarm, now: () => time,
            onStatus: () => {}, onInventory: () => {}, onInventorySummary,
        }),
    };
}

describe('standalone backend', () => {
    it('keeps fetched history owned until a consumer requests mutable inventory', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup(), updates: (number | undefined)[] = [];
        const backend = f.create('Test Full Avatar', date => updates.push(date));
        // ============================================================================
        // ACT
        // ============================================================================
        await backend.start(60);
        const latest = await backend.loadLatestInventoryDate();
        const ownedBeforeRead = backend.getInventoryManager().hasExclusiveHistory();
        const exposed = await backend.loadInventory();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ownedBeforeRead).toBe(true);
        expect(backend.getInventoryManager().hasExclusiveHistory()).toBe(false);
        expect(updates.at(-1)).toBe(latest);
        expect(exposed.some(item => Array.isArray(item.itemlist))).toBe(true);
        await backend.stop();
    });
    it('persists the shared reader output as avatar-specific inventory', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup();
        const first = f.create('First Full Avatar');
        await first.start(60);
        f.advance(60);

        // ============================================================================
        // ACT
        // ============================================================================
        await first.requestRefresh();
        await first.stop();
        const restored = await f.create('First Full Avatar').loadInventory();
        const another = await f.create('Second Full Avatar').loadInventory();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored).toHaveLength(1);
        expect(restored[0].itemlist?.map(item => item.n)).toEqual(['PED Card', 'Test Item']);
        expect(another[0].itemlist).toBeUndefined();
    });

    it('reproduces the missing initial session boundary after a successful refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup();
        const backend = f.create('First Full Avatar');
        const settings = f.settings('First Full Avatar');

        // ============================================================================
        // ACT
        // ============================================================================
        await backend.start(60);
        const list = await backend.loadInventory();
        const baseline = await settings.getLast();
        await backend.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(list[0].itemlist).toBeDefined();
        expect(baseline).toBe(list[0].meta.date);
        expect(baseline).toBeGreaterThan(0);
    });

    it('does not create a baseline when the inventory request fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup(true);
        const backend = f.create('First Full Avatar');

        // ============================================================================
        // ACT
        // ============================================================================
        await backend.start(60);
        const inventory = await backend.loadInventory();
        await backend.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await f.settings('First Full Avatar').getLast()).toBe(0);
        expect(inventory.every(entry => entry.itemlist === undefined)).toBe(true);
    });

    it('retains each avatar baseline across later refreshes and restart', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup();
        const first = f.create('First Full Avatar');
        const second = f.create('Second Full Avatar');
        await first.start(60);
        const firstBoundary = await f.settings('First Full Avatar').getLast();
        const secondBeforeRefresh = await f.settings('Second Full Avatar').getLast();
        f.advance(60);
        await second.start(60);
        const secondBoundary = await f.settings('Second Full Avatar').getLast();
        f.advance(60);

        // ============================================================================
        // ACT
        // ============================================================================
        await first.requestRefresh();
        await first.stop();
        await second.stop();
        const firstRestored = await f.settings('First Full Avatar').getLast();
        const secondRestored = await f.settings('Second Full Avatar').getLast();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(firstBoundary).toBeGreaterThan(0);
        expect(secondBeforeRefresh).toBe(0);
        expect(secondBoundary).toBeGreaterThan(0);
        expect(firstRestored).toBe(firstBoundary);
        expect(secondRestored).toBe(secondBoundary);
    });

    it('starts at the new refresh instead of inferring a baseline from old history', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup();
        const first = f.create('First Full Avatar');
        await first.start(60);
        const previousDate = (await first.loadInventory())[0].meta.date;
        await first.stop();
        await f.settings('First Full Avatar').setLast(0);
        f.advance(60);
        await new Promise(resolve => setTimeout(resolve, 5));
        const restored = f.create('First Full Avatar');

        // ============================================================================
        // ACT
        // ============================================================================
        await restored.start(60);
        const history = await restored.loadInventory();
        const boundary = await f.settings('First Full Avatar').getLast();
        await restored.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(boundary).toBeGreaterThan(previousDate);
        expect(boundary).toBe(history[history.length - 1].meta.lastDate ?? history[history.length - 1].meta.date);
    });

    it('keeps a previously selected boundary even when its snapshot is missing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup();
        await f.settings('First Full Avatar').setLast(12345);
        const backend = f.create('First Full Avatar');

        // ============================================================================
        // ACT
        // ============================================================================
        await backend.start(60);
        await backend.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await f.settings('First Full Avatar').getLast()).toBe(12345);
    });

    it('protects the selected baseline when saving later snapshots', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup();
        const backend = f.create('First Full Avatar');
        await backend.start(60);
        const boundary = await f.settings('First Full Avatar').getLast();
        const manager = backend.getInventoryManager();
        const original = manager.onNew.bind(manager);
        const keepDates: number[] = [];
        manager.onNew = async (inventory, keepDate) => { keepDates.push(keepDate); return original(inventory, keepDate); };
        f.advance(60);

        // ============================================================================
        // ACT
        // ============================================================================
        await backend.requestRefresh();
        await backend.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(boundary).toBeGreaterThan(0);
        expect(keepDates).toEqual([boundary]);
    });

    it('rejects a partial avatar name before creating an account store', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup();

        // ============================================================================
        // ACT
        // ============================================================================
        const create = () => f.create('OnlyFirst');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(create).toThrow('A full avatar name is required');
    });
});
