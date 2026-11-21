import { expect, it } from 'bun:test';
import { createWindowsSharedStorage } from './windowsSharedStorage';

it('replaces a shorter value without exposing a partial write and preserves the old value on failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const files = new Map<string, string>([['storage/value.neustorage', 'a longer original value']]);
    let failMove = false;
    const fs = {
        readFile: async (path: string) => files.get(path) ?? '',
        writeFile: async (path: string, data: string) => { files.set(path, data); },
        move: async (from: string, to: string) => { if (failMove) throw new Error('replace failed'); files.set(to, files.get(from)!); files.delete(from); },
        remove: async (path: string) => { files.delete(path); },
        getStats: async (path: string) => { if (!files.has(path)) throw { code: 'NE_FS_NOPATHE' }; return {}; },
        readDirectory: async () => [],
    };
    const storage = createWindowsSharedStorage(async () => 'storage', fs);
    // ============================================================================
    // ACT
    // ============================================================================
    await storage.setData('value', 'short');
    failMove = true;
    const failure = storage.setData('value', 'next');
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(failure).rejects.toThrow('replace failed');
    expect(await storage.getData('value')).toBe('short');
    expect([...files.keys()]).toEqual(['storage/value.neustorage']);
});

it('reads nonempty values without an existence check while distinguishing empty and missing files', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const files = new Map<string, string>([['storage/value.neustorage', 'contents'], ['storage/empty.neustorage', '']]);
    let stats = 0;
    const fs = {
        readFile: async (path: string) => files.get(path) ?? '',
        writeFile: async () => {}, remove: async () => {},
        getStats: async (path: string) => { stats++; if (!files.has(path)) throw { code: 'NE_FS_NOPATHE' }; return {}; },
        readDirectory: async () => [],
    };
    const storage = createWindowsSharedStorage(async () => 'storage', fs);
    // ============================================================================
    // ACT
    // ============================================================================
    const value = await storage.getData('value');
    const statsAfterValue = stats;
    const empty = await storage.getData('empty');
    const missing = storage.getData('missing').catch(error => error);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(value).toBe('contents');
    expect(statsAfterValue).toBe(0);
    expect(empty).toBe('');
    expect(await missing).toMatchObject({ code: 'NE_ST_NOSTKEX' });
    expect(stats).toBe(2);
});

it('checks existence after an ambiguous read error and preserves errors for existing files', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const failure = { code: 'NE_FS_FILRDER' };
    const fs = {
        readFile: async () => { throw failure; }, writeFile: async () => {}, remove: async () => {},
        getStats: async (path: string) => { if (path.endsWith('missing.neustorage')) throw { code: 'NE_FS_NOPATHE' }; return {}; },
        readDirectory: async () => [],
    };
    const storage = createWindowsSharedStorage(async () => 'storage', fs);
    // ============================================================================
    // ACT
    // ============================================================================
    const missing = storage.getData('missing').catch(error => error);
    const unreadable = storage.getData('unreadable').catch(error => error);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(await missing).toMatchObject({ code: 'NE_ST_NOSTKEX' });
    expect(await unreadable).toBe(failure);
});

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
