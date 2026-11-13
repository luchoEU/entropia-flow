import { afterEach, describe, expect, it } from 'bun:test';
import { installResourceUpdate } from './resourceUpdater';

describe('streamed Windows resource update', () => {
    const oldNeutralino = (globalThis as any).Neutralino;
    const oldPath = (globalThis as any).NL_PATH;
    afterEach(() => { (globalThis as any).Neutralino = oldNeutralino; (globalThis as any).NL_PATH = oldPath; });

    it('streams into a staged file and keeps an atomic backup before reporting success', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let script = ''; let command = '';
        (globalThis as any).NL_PATH = 'C:/Entropia Client';
        (globalThis as any).Neutralino = {
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async (value: string) => { command = value; return { id: 12 }; } },
            filesystem: { writeFile: async (_path: string, value: string) => { script = value; }, readFile: async () => 'DONE', remove: async () => {} },
        };
        // ============================================================================
        // ACT
        // ============================================================================
        await installResourceUpdate('http://10.211.55.2:9147/dist/resources.neu', 1);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(script).toContain('CopyTo');
        expect(script).toContain('[System.IO.File]::Replace');
        expect(script).toContain('resources.neu.previous-');
        expect(script).toContain('http://10.211.55.2:9147/dist/resources.neu');
        expect(script).toContain('$httpStatus -notin @(502, 503, 504)');
        expect(script).toContain('$attempt -eq 5');
        expect(command).toContain('powershell');
        expect(command).not.toContain('resources.neu');
    });

    it('reports download errors instead of claiming success', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        (globalThis as any).NL_PATH = 'C:/App';
        (globalThis as any).Neutralino = {
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: 5 }) },
            filesystem: { writeFile: async () => {}, readFile: async () => 'ERROR:download:503', remove: async () => {} },
        };
        // ============================================================================
        // ACT / ASSERT
        // ============================================================================
        await expect(installResourceUpdate('http://10.211.55.2/resources.neu', 1)).rejects.toThrow('Update download failed (HTTP 503).');
    });
});
