import { describe, expect, it } from 'bun:test';
import { readBackgroundFavorites, toggleBackgroundFavorite } from './backgroundFavorites';

describe('background favorites', () => {
    it('persists independent preferences in catalog order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const data = new Map<string, string>();
        const storage = {
            getKeys: async () => [...data.keys()],
            getData: async (key: string) => data.get(key)!,
            setData: async (key: string, value: string) => { data.set(key, value); },
        };

        // ============================================================================
        // ACT
        // ============================================================================
        await toggleBackgroundFavorite(7, storage);
        await toggleBackgroundFavorite(1, storage);
        const saved = await readBackgroundFavorites(storage);
        await toggleBackgroundFavorite(7, storage);
        const remaining = await readBackgroundFavorites(storage);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved).toEqual([1, 7]);
        expect(remaining).toEqual([1]);
        expect(data.get('background-favorite-1')).toBe('1');
        expect(data.get('background-favorite-7')).toBe('0');
        await expect(toggleBackgroundFavorite(99, storage)).rejects.toThrow('Unknown background');
    });
});
