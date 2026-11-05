import { describe, expect, it } from 'bun:test';
import { sendMessageToMain, sendOverviewRequest } from './messages';
import { sendHunterItemAction } from './hunterItemActionBridge';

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
    it('coalesces repeated Mac overview requests into one per window', async () => {
        // ARRANGE
        const previous = (globalThis as any).Neutralino;
        const originalOs = (globalThis as any).NL_OS;
        const values = new Map<string, string>();
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => { values.set(key, value); }, getData: async () => '16522' } };
        // ACT
        try {
            await sendOverviewRequest('first', 42);
            await sendOverviewRequest('second', 42);
            // ASSERT
            expect([...values.keys()]).toEqual(['overview-request-42']);
            expect(JSON.parse(values.get('overview-request-42')!).payload.id).toBe('second');
        } finally { (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = originalOs; }
    });

    it('confirms a saved favorite using a valid Neutralino storage key', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const originalOs = (globalThis as any).NL_OS;
        const records = new Map<string, string>();
        let saved = false;
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { storage: {
            setData: async (key: string, value: string | null) => {
                if (!/^[a-zA-Z-_0-9]{1,50}$/.test(key)) throw { code: 'NE_ST_INVSTKY', message: 'Invalid storage key' };
                if (key.startsWith('message-') && value) {
                    const request = JSON.parse(value).payload;
                    saved = request.action.name === 'Oil';
                    records.set(`item-action-${request.requestId}`, JSON.stringify({ ok: true }));
                } else if (value === null) records.delete(key);
            },
            getData: async (key: string) => {
                if (!/^[a-zA-Z-_0-9]{1,50}$/.test(key)) throw { code: 'NE_ST_INVSTKY', message: 'Invalid storage key' };
                if (!records.has(key)) throw { code: 'NE_ST_NOSTKEX' };
                return records.get(key);
            },
        } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = sendHunterItemAction({ type: 'favorite', name: 'Oil' });
            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(result).resolves.toBeUndefined();
            expect(saved).toBe(true);
            expect(records.size).toBe(0);
        } finally { (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = originalOs; }
    });

    it('returns the saved hidden criterion from an ordered Trader refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const originalOs = (globalThis as any).NL_OS;
        const records = new Map<string, string>();
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { storage: {
            setData: async (key: string, value: string | null) => {
                if (key.startsWith('message-') && value) {
                    const request = JSON.parse(value).payload;
                    records.set(`item-action-${request.requestId}`, JSON.stringify({ ok: true, hidden: true }));
                } else if (value === null) records.delete(key);
            },
            getData: async (key: string) => { if (!records.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return records.get(key); },
        } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await sendHunterItemAction({ type: 'trader-refresh', name: 'Oil' });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result).toEqual({ hidden: true });
            expect(records.size).toBe(0);
        } finally { (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = originalOs; }
    });

    it('reports native storage errors as readable messages', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const originalOs = (globalThis as any).NL_OS;
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { storage: { setData: async () => {}, getData: async () => { throw { code: 'NE_ST_STKEYWE', message: 'Storage unavailable' }; } } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = sendHunterItemAction({ type: 'favorite', name: 'Oil' });
            // ============================================================================
            // ASSERT
            // ============================================================================
            const error = await result.catch(value => value);
            expect(error).toBeInstanceOf(Error);
            expect(error.message).toBe('Storage unavailable');
        } finally { (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = originalOs; }
    });

});
