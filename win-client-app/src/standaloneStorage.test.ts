import { describe, expect, it } from 'bun:test';
import { StandaloneStorage } from './standaloneStorage';
import InventoryStorage from '../../chrome-extension/src/background/inventory/inventoryStorage';
import { STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';

function createStorage() {
    const records = new Map<string, string>();
    return {
        records,
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => {
            const value = records.get(key);
            if (value === undefined) throw { code: 'NE_ST_NOSTKEX' };
            return value;
        },
        setData: async (key: string, value: string | null) => {
            if (value === null) records.delete(key);
            else records.set(key, value);
        },
    };
}

describe('standalone storage', () => {
    it('reports the phase of a slow catalog read without exposing its content', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, entered!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const started = new Promise<void>(resolve => { entered = resolve; });
        const records = createStorage();
        const diagnostics: any[] = [];
        const writer = new StandaloneStorage(records, 'private namespace');
        await writer.set(STORAGE_VIEW_STREAM, { privateLayout: 'secret' });
        const area = new StandaloneStorage({ ...records, getData: async key => { entered(); await gate; return records.getData(key); } }, 'private namespace', { report: value => diagnostics.push(value), pendingMs: 5, slowMs: 0 });
        // ============================================================================
        // ACT
        // ============================================================================
        const read = area.get(STORAGE_VIEW_STREAM);
        await started;
        await new Promise(resolve => setTimeout(resolve, 15));
        release();
        const value = await read;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(value).toEqual({ privateLayout: 'secret' });
        expect(diagnostics).toEqual([expect.objectContaining({ state: 'pending', phase: 'native-read' }), expect.objectContaining({ state: 'complete', phase: 'parse' })]);
        expect(JSON.stringify(diagnostics)).not.toContain('private');
        expect(JSON.stringify(diagnostics)).not.toContain('secret');
    });
    it('persists inventory through the shared extension storage implementation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = createStorage();
        const inventory = { itemlist: [{ id: '1', n: 'Item', q: '1', v: '1.00', c: 'Storage', r: '0' }], meta: { date: 123 } };
        const writer = new InventoryStorage(new StandaloneStorage(storage, 'Full Avatar Name'));

        // ============================================================================
        // ACT
        // ============================================================================
        await writer.add(inventory);
        const reader = new InventoryStorage(new StandaloneStorage(storage, 'Full Avatar Name'));
        const history = await reader.get();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(history).toHaveLength(1);
        expect(history[0].itemlist).toEqual(inventory.itemlist);
        expect(history[0].meta.date).toBe(inventory.meta.date);
    });

    it('stores and retrieves shared background values', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = new StandaloneStorage(createStorage(), 'Avatar Full Name');
        const value = { snapshots: [{ date: 123, items: ['item'] }] };

        // ============================================================================
        // ACT
        // ============================================================================
        await area.set('history', value);
        const result = await area.get('history');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual(value);
        expect(await area.get('missing')).toBeUndefined();
    });

    it('clears only the selected avatar namespace', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = createStorage();
        const first = new StandaloneStorage(storage, 'Avatar One');
        const second = new StandaloneStorage(storage, 'Avatar Two');
        await first.set('history', [1]);
        await second.set('history', [2]);
        await storage.setData('client-settings', 'shared');

        // ============================================================================
        // ACT
        // ============================================================================
        await first.clear();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await first.get('history')).toBeUndefined();
        expect(await second.get('history')).toEqual([2]);
        expect(await storage.getData('client-settings')).toBe('shared');
    });

    it('propagates corrupt stored data instead of treating it as missing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = createStorage();
        const area = new StandaloneStorage(storage, 'avatar');
        await area.set('history', 'valid');
        const key = [...storage.records.keys()][0];
        await storage.setData(key, '{broken');

        // ============================================================================
        // ACT
        // ============================================================================
        const read = area.get('history');

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(read).rejects.toThrow();
    });
});
