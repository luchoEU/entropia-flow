import { describe, expect, it } from 'bun:test';
import { diagnosticStore, sanitize, writeDebug, updateRequestDebug, readDebug, clearDebug, clearVoiceDebug, clearConversationDebug } from './layoutDebug';

describe('layout diagnostics', () => {
    it('merges each process request and starts a new session after clearing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const data = new Map<string, string>();
        (globalThis as any).NL_OS = 'Linux';
        (globalThis as any).Neutralino = { storage: {
            getData: async (key: string) => data.get(key), getKeys: async () => [...data.keys()],
            setData: async (key: string, value: string | null) => { if (value === null) data.delete(key); else data.set(key, value); },
        } };
        const id = 'two-file-layout', requestId = crypto.randomUUID(), submittedAt = Date.now() - 1000;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await Promise.all([
                updateRequestDebug(id, requestId, 'main', 'request', { input: 'Change it' }, submittedAt),
                updateRequestDebug(id, requestId, 'main', 'timing', { elapsed: 10 }, submittedAt),
                updateRequestDebug(id, requestId, 'chat', 'rendering', { elapsed: 12 }, submittedAt),
            ]);
            const before = await readDebug(id);
            await clearConversationDebug(id);
            await updateRequestDebug(id, requestId, 'main', 'late', { value: true }, submittedAt);
            const afterClear = await readDebug(id);
            await updateRequestDebug(id, crypto.randomUUID(), 'main', 'request', { input: 'Next' }, Date.now() + 1);
            const next = await readDebug(id);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(before).toHaveLength(2);
            expect(before.find(item => item.value.source === 'main')?.value).toMatchObject({ request: { input: 'Change it' }, timing: { elapsed: 10 } });
            expect(before[0].value.sessionId).toBe(before[1].value.sessionId);
            expect(afterClear).toEqual([]);
            expect(next[0].value.sessionId).not.toBe(before[0].value.sessionId);
        } finally { (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('moves legacy diagnostics into the chat directory', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const host = globalThis as any, previous = host.Neutralino, previousOs = host.NL_OS;
        const base = '/migration/Documents/Entropia Flow/diagnostics';
        const name = `ld_${'a'.repeat(20)}_e_${'b'.repeat(20)}.json`;
        const files = new Map([[`${base}/${name}`, '{"status":"completed"}']]);
        host.NL_OS = 'Darwin';
        host.Neutralino = { os: { getPath: async () => '/migration/Documents' }, filesystem: {
            createDirectory: async () => {}, getStats: async (path: string) => files.has(path) ? { isDirectory: false } : Promise.reject(new Error('missing')),
            readDirectory: async (dir: string) => [...files.keys()].filter(path => path.substring(0, path.lastIndexOf('/')) === dir).map(path => ({ entry: path.split('/').pop(), type: 'FILE' })),
            readFile: async (path: string) => files.get(path), writeFile: async (path: string, text: string) => { files.set(path, text); }, remove: async (path: string) => { files.delete(path); },
        } };
        try {
            // ============================================================================
        // ACT
        // ============================================================================
            const keys = await diagnosticStore.keys();
            // ============================================================================
        // ASSERT
        // ============================================================================
            expect(keys).toContain(name.slice(0, -5));
            expect(files.get(`${base}/chat/${name}`)).toBe('{"status":"completed"}');
            expect(files.has(`${base}/${name}`)).toBe(false);
        } finally { host.Neutralino = previous; host.NL_OS = previousOs; }
    });
    it('removes a late delivery diagnostic when the conversation is cleared', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const data = new Map<string, string>(); let release!: () => void, started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const writing = new Promise<void>(resolve => { started = resolve; });
        (globalThis as any).NL_OS = 'Linux';
        (globalThis as any).Neutralino = { storage: {
            getData: async (key: string) => data.get(key), getKeys: async () => [...data.keys()],
            setData: async (key: string, value: string | null) => {
                if (key.startsWith('ld_') && value !== null) { started(); await gate; }
                if (value === null) data.delete(key); else data.set(key, value);
            },
        } };
        const submittedAt = Date.now() - 1000;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = writeDebug('layout', 'activity', 'delivery-one', { event: 'queued' }, '', false, submittedAt);
            await writing; await clearConversationDebug('layout'); release(); await pending;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect([...data.keys()].filter(key => key.startsWith('ld_'))).toEqual([]);
        } finally { (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('shares UUID-based layout and session records using valid Neutralino keys', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = (globalThis as any).Neutralino;
        const data = new Map<string, string>();
        (globalThis as any).Neutralino = { storage: {
            setData: async (key: string, value: string | null) => {
                if (!/^[a-zA-Z-_0-9]{1,50}$/.test(key)) throw new Error('Invalid Neutralino key');
                if (value === null) data.delete(key); else data.set(key, value);
            },
            getData: async (key: string) => data.get(key), getKeys: async () => [...data.keys()],
        } };
        try {
            const layoutId = '6a16acd8-d5a5-4c7a-883c-58fd19802e20';
            const sessionId = 'd180425a-6d5a-4be0-8900-1757120a91b1';
            // ============================================================================
            // ACT
            // ============================================================================
            await writeDebug(layoutId, 'voice', sessionId, { sessionId, status: 'active' });
            await writeDebug(layoutId, 'editing', crypto.randomUUID(), { status: 'completed' });
            await writeDebug(layoutId, 'activity', crypto.randomUUID(), { source: 'typed', status: 'completed' });
            await writeDebug(layoutId, 'activity', crypto.randomUUID(), { source: 'voice', sessionId, status: 'pending' });
            await writeDebug(layoutId, 'update', crypto.randomUUID(), { sessionId, status: 'sent' });
            const records = await readDebug(layoutId);
            await clearVoiceDebug(layoutId, sessionId);
            const afterVoice = await readDebug(layoutId);
            await clearConversationDebug(layoutId);
            const afterClear = await readDebug(layoutId);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(records).toHaveLength(5);
            expect(records.find(entry => entry.category === 'voice')?.value.status).toBe('active');
            expect(afterVoice.map(entry => entry.category).sort()).toEqual(['activity', 'editing']);
            expect(afterClear).toEqual([]);
        } finally { (globalThis as any).Neutralino = original; }
    });

    it('stores release Mac diagnostics in Documents and clears the requested conversation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = (globalThis as any).Neutralino, os = (globalThis as any).NL_OS, root = (globalThis as any).NL_PATH;
        (globalThis as any).NL_PATH = '/Users/test/App Folder';
        const files = new Map<string, string>();
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).Neutralino = { storage: { setData: async () => {} }, os: { getPath: async () => '/Users/test/Documents' }, filesystem: {
            createDirectory: async () => {},
            getStats: async (path: string) => files.has(path) ? { isDirectory: false, modifiedAt: 0 } : Promise.reject(new Error('missing')),
            writeFile: async (path: string, value: string) => { files.set(path, value); },
            readFile: async (path: string) => files.get(path),
            readDirectory: async (dir: string) => [...files.keys()].filter(path => path.substring(0, path.lastIndexOf('/')) === dir).map(path => ({ entry: path.split('/').pop(), path, type: 'FILE' })),
            remove: async (path: string) => { files.delete(path); },
        } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await writeDebug('layout', 'editing', 'request', { status: 'failed', error: 'private-key' }, 'private-key');
            const saved = await readDebug('layout');
            const paths = [...files.keys()];
            const keys = await diagnosticStore.keys();
            const backup = await diagnosticStore.get(keys[0]);
            await clearConversationDebug('layout');
            await diagnosticStore.set(keys[0], backup);
            await diagnosticStore.remove(keys[0]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(paths[0]).toContain('/Users/test/Documents/Entropia Flow/diagnostics/chat/');
            expect(saved[0].value.error).toBe('[redacted]');
            expect(backup).toContain('[redacted]');
            await expect(diagnosticStore.get('../outside')).rejects.toThrow('Invalid diagnostic name');
            expect(files.size).toBe(0);
        } finally { (globalThis as any).Neutralino = original; (globalThis as any).NL_OS = os; (globalThis as any).NL_PATH = root; }
    });
    it('redacts credentials and clears only the selected layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = (globalThis as any).Neutralino;
        const data = new Map<string, string>();
        (globalThis as any).Neutralino = { storage: {
            setData: async (key: string, value: string | null) => { if (value === null) data.delete(key); else data.set(key, value); },
            getData: async (key: string) => data.get(key), getKeys: async () => [...data.keys()],
        } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await writeDebug('one', 'editing', 'a', { text: 'private-key', status: 'pending' }, 'private-key');
            await writeDebug('two', 'voice', 'b', { text: 'other' });
            const first = await readDebug('one');
            await clearDebug('one');
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(first[0].value.text).toBe('[redacted]');
            expect(await readDebug('one')).toEqual([]);
            expect((await readDebug('two')).length).toBe(1);
            expect(sanitize('AIza' + 'a'.repeat(35))).not.toContain('AIza');
            expect(sanitize('https://example.invalid/?key=hidden&x=1 Bearer hidden')).not.toContain('hidden');
            expect(JSON.parse(sanitize('x'.repeat(210000))).truncated).toBe(true);
        } finally { (globalThis as any).Neutralino = original; }
    });
});

it('writes Windows layout diagnostics to Documents', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const host = globalThis as any, original = host.Neutralino, os = host.NL_OS;
    const files = new Map<string, string>();
    host.NL_OS = 'Windows';
    host.Neutralino = { os: { getPath: async () => 'C:\\Users\\Test\\Documents' }, filesystem: {
        createDirectory: async () => {},
        getStats: async () => { throw new Error('missing'); },
        writeFile: async (path: string, data: string) => { files.set(path, data); },
        readDirectory: async (dir: string) => [...files.keys()].filter(path => path.substring(0, path.lastIndexOf('/')) === dir).map(path => ({ entry: path.split('/').pop(), type: 'FILE' })),
    } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await writeDebug('layout', 'editing', 'item', { status: 'saved' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([...files.keys()][0]).toContain('C:\\Users\\Test\\Documents/Entropia Flow/diagnostics/chat/');
    } finally { host.Neutralino = original; host.NL_OS = os; }
});
