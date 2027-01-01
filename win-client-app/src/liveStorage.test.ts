import { describe, expect, it } from 'bun:test';
import { createWindowsSharedStorage } from './windowsSharedStorage';

describe('live stream storage', () => {
    it('keeps the stream data in host memory and writes no file for it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const written: string[] = [];
        const files = {
            readFile: async () => 'from disk', writeFile: async (path: string) => { written.push(path); }, move: async () => {},
            remove: async () => {}, getStats: async () => ({}),
            readDirectory: async () => ['stream', 'settings'].map(key => ({ entry: `${key}.neustorage`, type: 'FILE' })),
        };
        const values = new Map<string, string>();
        const memory = {
            getData: async (key: string) => values.get(key)!,
            setData: async (key: string, value: string | null) => { if (value === null) values.delete(key); else values.set(key, value); },
            getKeys: async () => [...values.keys()],
        };
        const storage = createWindowsSharedStorage(async () => '/data', files, memory);

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.setData('stream', 'live');
        await storage.setData('streamVer', '2');
        const read = await storage.getData('stream');
        const keys = await storage.getKeys();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(written).toEqual([]);
        expect(read).toBe('live');
        expect(keys.sort()).toEqual(['settings', 'stream', 'streamVer']);
    });
});
