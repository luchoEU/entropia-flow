import { describe, expect, it } from 'bun:test';
import { sanitize, writeDebug, readDebug, clearDebug, clearVoiceDebug, clearConversationDebug } from './layoutDebug';

describe('layout diagnostics', () => {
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
        } finally { (globalThis as any).Neutralino = original; }
    });
});
