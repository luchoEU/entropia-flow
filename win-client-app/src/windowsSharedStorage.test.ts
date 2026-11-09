import { expect, it } from 'bun:test';
import { createWindowsSharedStorage } from './windowsSharedStorage';

it('shares files, rejects unsafe keys, and preserves missing-key behavior', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const files = new Map<string, string>();
    const missing = () => { throw { code: 'NE_FS_NOPATHE' }; };
    const fs = {
        readFile: async (path: string) => files.get(path) ?? missing(),
        writeFile: async (path: string, data: string) => { files.set(path, data); },
        remove: async (path: string) => { if (!files.delete(path)) missing(); },
        getStats: async (path: string) => { if (!files.has(path)) missing(); return {}; },
        readDirectory: async () => [...files.keys()].map(path => ({ entry: path.split('/').at(-1)!, type: 'FILE' })),
    };
    const first = createWindowsSharedStorage(async () => 'C:/Documents/Entropia Flow/storage', fs);
    const second = createWindowsSharedStorage(async () => 'C:/Documents/Entropia Flow/storage', fs);
    // ============================================================================
    // ACT
    // ============================================================================
    await first.setData('test-key', 'saved');
    const value = await second.getData('test-key');
    const keys = await second.getKeys();
    await second.setData('test-key', null);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(value).toBe('saved'); expect(keys).toEqual(['test-key']);
    await expect(first.getData('test-key')).rejects.toMatchObject({ code: 'NE_ST_NOSTKEX' });
    await expect(first.setData('../bad', 'x')).rejects.toMatchObject({ code: 'NE_ST_INVSTKY' });
});
