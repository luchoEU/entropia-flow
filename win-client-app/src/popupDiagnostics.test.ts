import { describe, expect, it } from 'bun:test';
import { errorDescription, popupDiagnostic, showLoggedPopup, showPopupError, writePopupDiagnostic, type PopupDiagnosticFiles } from './popupDiagnostics';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('popup diagnostics', () => {
    it('describes native error objects without displaying object Object', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const error = { code: 'NE_ST_NOSTKEX', message: 'Storage key does not exist' };
        // ============================================================================
        // ACT
        // ============================================================================
        const description = errorDescription(error);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(description).toBe('Storage key does not exist (NE_ST_NOSTKEX)');
    });
    it('writes a readable diagnostic while the popup remains open', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = await mkdtemp(join(tmpdir(), 'flow-popup-test-'));
        const original = (globalThis as any).Neutralino;
        let release!: (value: string) => void;
        let written!: () => void;
        let opened!: () => void;
        const saved = new Promise<void>(resolve => { written = resolve; });
        const shown = new Promise<void>(resolve => { opened = resolve; });
        (globalThis as any).Neutralino = {
            os: { getPath: async () => root, showMessageBox: () => new Promise<string>(resolve => { release = resolve; opened(); }) },
            filesystem: {
                createDirectory: async (path: string) => { await mkdir(path, { recursive: true }); },
                getStats: async (path: string) => ({ isDirectory: (await stat(path)).isDirectory() }),
                writeFile: async (path: string, value: string) => { await writeFile(path, value); written(); },
                readDirectory: async (path: string) => (await readdir(path)).map(entry => ({ entry, type: 'FILE' })),
                remove: async (path: string) => { await rm(path); },
            },
        };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const popup = showPopupError('Could not open layout', "TypeError: undefined is not an object (evaluating 'layout.resizeMode')", 'overlay');
            await saved;
            await shown;
            const directory = join(root, 'Entropia Flow', 'diagnostics');
            const names = await readdir(directory);
            const record = JSON.parse(await readFile(join(directory, names[0]), 'utf8'));
            release('OK');
            await popup;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(names).toHaveLength(1);
            expect(record).toMatchObject({ component: 'overlay', title: 'Could not open layout', description: "TypeError: undefined is not an object (evaluating 'layout.resizeMode')" });
        } finally {
            (globalThis as any).Neutralino = original;
            await rm(root, { recursive: true, force: true });
        }
    });
    it('writes before the modal and still displays it if logging stalls', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        let release!: () => void;
        const slow = new Promise<void>(resolve => { release = resolve; });
        // ============================================================================
        // ACT
        // ============================================================================
        const first = showLoggedPopup(async () => { events.push('write'); await slow; events.push('saved'); }, async () => { events.push('show'); return 'OK'; }, 100);
        await Promise.resolve();
        const before = [...events];
        release(); await first;
        await showLoggedPopup(() => new Promise<void>(() => {}), async () => { events.push('fallback'); return 'OK'; }, 5);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toEqual(['write']);
        expect(events).toEqual(['write', 'saved', 'show', 'fallback']);
    });
    it('retains the complete title and message exactly as shown', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const text = "TypeError: undefined is not an object (evaluating 'layout.resizeMode')";
        // ============================================================================
        // ACT
        // ============================================================================
        const known = popupDiagnostic('Could not open layout', text, 'overlay', 'time');
        const privateError = popupDiagnostic('Custom title', 'Error: detailed message\nSecond line', 'overlay', 'time');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(known.description).toBe(text);
        expect(privateError.title).toBe('Custom title');
        expect(privateError.description).toBe('Error: detailed message\nSecond line');
    });
    it('uses unique records and retains only recent popup errors across writers', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        for (let i = 0; i < 100; i++) records.set(`/diag/popup-error-0000000000000-${String(i).padStart(36, '0')}.json`, '{}');
        let id = 100;
        const files: PopupDiagnosticFiles = { directory: async () => '/diag', ensure: async () => {}, write: async (path, data) => { records.set(path, data); }, list: async () => [...records.keys()].map(path => path.split('/').pop()!), remove: async path => { records.delete(path); }, id: () => String(id++).padStart(36, '0') };
        const record = popupDiagnostic('Could not open layout', 'Error: private', 'overlay');
        // ============================================================================
        // ACT
        // ============================================================================
        await Promise.all([writePopupDiagnostic(record, files), writePopupDiagnostic(record, files)]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(records.size).toBe(100);
        expect([...records.values()].filter(value => value.includes('Could not open layout'))).toHaveLength(2);
    });
    it('shows the popup even when diagnostics cannot be written', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = (globalThis as any).Neutralino;
        let shown = false;
        (globalThis as any).Neutralino = { os: { showMessageBox: async () => { shown = true; return 'OK'; } } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await showPopupError('Could not open layout', 'Error: private', 'overlay');
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(shown).toBe(true);
            expect(result).toBe('OK');
        } finally { (globalThis as any).Neutralino = original; }
    });
});
