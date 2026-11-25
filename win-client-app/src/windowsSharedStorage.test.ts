import { expect, it } from 'bun:test';
import { mkdtemp, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
        move: async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); },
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

it('keeps the old value visible until a staged replacement completes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const files = new Map<string, string>([['storage/value.neustorage', 'old']]);
    let release!: () => void, signalMove!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const moving = new Promise<void>(resolve => { signalMove = resolve; });
    const fs = {
        readFile: async (path: string) => files.get(path) ?? '',
        writeFile: async (path: string, data: string) => { files.set(path, data); },
        move: async (from: string, to: string) => { signalMove(); await blocked; files.set(to, files.get(from)!); files.delete(from); },
        remove: async (path: string) => { files.delete(path); },
        getStats: async (path: string) => { if (!files.has(path)) throw { code: 'NE_FS_NOPATHE' }; return {}; },
        readDirectory: async () => [...files.keys()].map(path => ({ entry: path.split('/').at(-1)!, type: 'FILE' })),
    };
    const storage = createWindowsSharedStorage(async () => 'storage', fs);
    // ============================================================================
    // ACT
    // ============================================================================
    const write = storage.setData('value', 'new');
    const staged = await Promise.race([moving.then(() => true), write.then(() => false)]);
    const during = await storage.getData('value');
    const keysDuring = await storage.getKeys();
    release();
    await write;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(staged).toBe(true);
    expect(during).toBe('old');
    expect(keysDuring).toEqual(['value']);
    expect(await storage.getData('value')).toBe('new');
    expect([...files.keys()]).toEqual(['storage/value.neustorage']);
});

it('retains the old value and cleans up when staging a write fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const files = new Map<string, string>([['storage/value.neustorage', 'old']]);
    const fs = {
        readFile: async (path: string) => files.get(path) ?? '',
        writeFile: async (path: string, data: string) => { files.set(path, data); if (path.endsWith('.tmp')) throw new Error('staging failed'); },
        move: async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); },
        remove: async (path: string) => { files.delete(path); },
        getStats: async (path: string) => { if (!files.has(path)) throw { code: 'NE_FS_NOPATHE' }; return {}; },
        readDirectory: async () => [],
    };
    const storage = createWindowsSharedStorage(async () => 'storage', fs);
    // ============================================================================
    // ACT
    // ============================================================================
    const write = storage.setData('value', 'new');
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(write).rejects.toThrow('staging failed');
    expect(await storage.getData('value')).toBe('old');
    expect([...files.keys()]).toEqual(['storage/value.neustorage']);
});

it('preserves the original write error when no staging file was created', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const files = new Map<string, string>([['storage/value.neustorage', 'old']]);
    const fs = {
        readFile: async (path: string) => files.get(path) ?? '',
        writeFile: async () => { throw new Error('write denied'); },
        move: async () => {},
        remove: async (path: string) => { if (!files.delete(path)) throw { code: 'NE_FS_REMVERR' }; },
        getStats: async (path: string) => { if (!files.has(path)) throw { code: 'NE_FS_NOPATHE' }; return {}; },
        readDirectory: async () => [],
    };
    const storage = createWindowsSharedStorage(async () => 'storage', fs);
    // ============================================================================
    // ACT
    // ============================================================================
    const write = storage.setData('value', 'new');
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(write).rejects.toThrow('write denied');
    expect(await storage.getData('value')).toBe('old');
})

it('isolates concurrent staged writes and exposes complete values in replacement order', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const files = new Map<string, string>([['storage/value.neustorage', 'old']]);
    const releases: (() => void)[] = [];
    let bothStarted!: () => void;
    const moving = new Promise<void>(resolve => { bothStarted = resolve; });
    const fs = {
        readFile: async (path: string) => files.get(path) ?? '',
        writeFile: async (path: string, data: string) => { files.set(path, data); },
        move: async (from: string, to: string) => {
            await new Promise<void>(resolve => { releases.push(resolve); if (releases.length === 2) bothStarted(); });
            files.set(to, files.get(from)!); files.delete(from);
        },
        remove: async (path: string) => { files.delete(path); },
        getStats: async (path: string) => { if (!files.has(path)) throw { code: 'NE_FS_NOPATHE' }; return {}; },
        readDirectory: async () => [...files.keys()].map(path => ({ entry: path.split('/').at(-1)!, type: 'FILE' })),
    };
    const storage = createWindowsSharedStorage(async () => 'storage', fs);
    // ============================================================================
    // ACT
    // ============================================================================
    const first = storage.setData('value', 'first');
    const second = storage.setData('value', 'second');
    await moving;
    const before = await storage.getData('value');
    const keys = await storage.getKeys();
    releases[0](); await first;
    const between = await storage.getData('value');
    releases[1](); await second;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(before).toBe('old');
    expect(keys).toEqual(['value']);
    expect(between).toBe('first');
    expect(await storage.getData('value')).toBe('second');
    expect([...files.keys()]).toEqual(['storage/value.neustorage']);
})

it('reports an unknown outcome when replacement completes but its response is lost', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const files = new Map<string, string>([['storage/value.neustorage', 'old']]);
    const fs = {
        readFile: async (path: string) => files.get(path) ?? '',
        writeFile: async (path: string, data: string) => { files.set(path, data); },
        move: async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); throw new Error('response lost'); },
        remove: async (path: string) => { files.delete(path); },
        getStats: async (path: string) => { if (!files.has(path)) throw { code: 'NE_FS_NOPATHE' }; return {}; },
        readDirectory: async () => [],
    };
    const storage = createWindowsSharedStorage(async () => 'storage', fs);
    // ============================================================================
    // ACT
    // ============================================================================
    const write = storage.setData('value', 'new');
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(write).rejects.toThrow('outcome is unknown');
    expect(await storage.getData('value')).toBe('new');
})

it('keeps real files complete during overlapping replacements in a path with spaces', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = await mkdtemp(join(tmpdir(), 'flow storage '));
    const files = {
        readFile: (path: string) => readFile(path, 'utf8'),
        writeFile: (path: string, data: string) => writeFile(path, data),
        move: (from: string, to: string) => rename(from, to),
        remove: (path: string) => unlink(path),
        getStats: (path: string) => stat(path),
        readDirectory: async (path: string) => (await readdir(path, { withFileTypes: true })).map(entry => ({ entry: entry.name, type: entry.isFile() ? 'FILE' : 'DIRECTORY' })),
    };
    const storage = createWindowsSharedStorage(async () => root, files);
    const old = 'old'.repeat(40000), first = 'first'.repeat(20000), second = 'second'.repeat(12000);
    try {
        await storage.setData('value', old);
        // ============================================================================
        // ACT
        // ============================================================================
        let complete = false;
        const writes = Promise.all(Array.from({ length: 12 }, (_, index) => storage.setData('value', index % 2 ? first : second))).finally(() => { complete = true; });
        const observed: string[] = [];
        while (!complete) observed.push(await storage.getData('value'));
        await writes;
        observed.push(await storage.getData('value'));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(observed.length).toBeGreaterThan(0);
        expect(observed.every(value => [old, first, second].includes(value))).toBe(true);
        expect(await storage.getKeys()).toEqual(['value']);
    } finally { await rm(root, { recursive: true, force: true }); }
});
