import { describe, expect, it } from 'bun:test';
import { sendMessageToMain } from './messages';

describe('window message queue', () => {
    it('writes rapid actions in their original order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const originalOs = (globalThis as any).NL_OS;
        const writes: { key: string; value: string }[] = [];
        let release!: () => void;
        const first = new Promise<void>(resolve => { release = resolve; });
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => {
            if (!writes.length) await first;
            writes.push({ key, value });
        } } };

        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const one = sendMessageToMain('change-state', { value: 'mine' });
            const two = sendMessageToMain('change-state', { value: 'all' });
            release(); await Promise.all([one, two]);

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(writes.map(item => JSON.parse(item.value).payload.value)).toEqual(['mine', 'all']);
            expect(writes.map(item => item.key)).toEqual(writes.map(item => item.key).sort());
        } finally {
            (globalThis as any).Neutralino = previous;
            (globalThis as any).NL_OS = originalOs;
        }
    });
});
