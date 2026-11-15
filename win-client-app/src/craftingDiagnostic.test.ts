import { expect, it } from 'bun:test';
import { saveCraftingPreflightFailure } from './craftingDiagnostic';

it('records connection failures and reports a diagnostic write failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const writes: Array<{ path: string; value: string }> = [];
    (globalThis as any).Neutralino = { os: { getPath: async () => 'C:/Users/Tester/Documents' }, filesystem: { createDirectory: async () => {}, writeFile: async (path: string, value: string) => { writes.push({ path, value }); } } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const saved = await saveCraftingPreflightFailure('connection', 'not connected');
        (globalThis as any).Neutralino.filesystem.writeFile = async () => { throw new Error('disk unavailable'); };
        const failed = await saveCraftingPreflightFailure('connection', 'not connected');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved).toContain('crafting-scan-failure');
        expect(JSON.parse(writes[0].value)).toMatchObject({ stage: 'connection', error: 'not connected' });
        expect(failed).toContain('could not be saved');
    } finally { (globalThis as any).Neutralino = previous; }
});
