import { describe, expect, it } from 'bun:test';
import { StandaloneStorage } from './standaloneStorage';
import InventoryStorage from '../../chrome-extension/src/background/inventory/inventoryStorage';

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
