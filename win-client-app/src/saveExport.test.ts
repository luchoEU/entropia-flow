import { describe, expect, it } from 'bun:test';
import { saveJsonExport } from './saveExport';

function setup(chosen: string, failure?: Error) {
    const dialogs: unknown[] = [], written: [string, string][] = [];
    const api = {
        showSaveDialog: async (title: string, options: unknown) => { dialogs.push([title, options]); return chosen; },
        writeFile: async (path: string, content: string) => { if (failure) throw failure; written.push([path, content]); },
    };
    return { api, dialogs, written };
}

describe('saving an export', () => {
    it('writes the file chosen in the save dialog', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const test = setup('C:\\Exports\\Mine.json');

        // ============================================================================
        // ACT
        // ============================================================================
        await saveJsonExport('Mine.json', '{}', test.api);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(test.dialogs).toEqual([['Export', { defaultPath: 'Mine.json', filters: [{ name: 'JSON', extensions: ['json'] }] }]]);
        expect(test.written).toEqual([['C:\\Exports\\Mine.json', '{}']]);
    });

    it('writes nothing when cancelled and reports a failed write', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const cancelled = setup('');
        const failing = setup('C:\\Exports\\Mine.json', new Error('disk full'));

        // ============================================================================
        // ACT
        // ============================================================================
        await saveJsonExport('Mine.json', '{}', cancelled.api);
        const result = saveJsonExport('Mine.json', '{}', failing.api);

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('disk full');
        expect(cancelled.written).toEqual([]);
    });
});
