import { describe, expect, it } from 'bun:test';
import { sendMessageToMain, sendOverviewRequest, setOverlayDirectChannel, flushWindowMessages } from './messages';
import { sendHunterItemAction } from './hunterItemActionBridge';
import { DirectOverlayChannel } from './directOverlayChannel';

describe('window message queue', () => {
    it('fences in-flight storage writes before subscribing and holds later commands until synchronization', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const writes: string[] = [], sent: any[] = [];
        let release!: () => void, started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const writing = new Promise<void>(resolve => { started = resolve; });
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { storage: { setData: async (_key: string, value: string) => { writes.push(value); started(); await gate; } } };
        const socket: any = { readyState: 1, onopen: null, onmessage: null, onclose: null, onerror: null,
            send(value: string) { sent.push(JSON.parse(value)); }, close() { this.readyState = 3; this.onclose?.({}); } };
        let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket, () => {}, () => String(++id), flushWindowMessages);
        setOverlayDirectChannel(channel);
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const first = sendMessageToMain('change-state', { value: 'first' }, 'chrome-extension');
            await writing;
            channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen({});
            socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'overlay-1' }) });
            const second = sendMessageToMain('change-state', { value: 'second' }, 'chrome-extension');
            await Promise.resolve();
            const beforeRelease = sent.map(value => value.type);
            release(); await first;
            for (let i = 0; i < 8; i++) await Promise.resolve();
            const beforeSnapshot = sent.map(value => value.type);
            socket.onmessage({ data: JSON.stringify({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'e', sequence: 1, snapshot: {} } }) });
            for (let i = 0; i < 8; i++) await Promise.resolve();
            const direct = sent.find(value => value.type === 'overlay-command');
            socket.onmessage({ data: JSON.stringify({ type: 'overlay-command-result', from: 'main', data: { id: direct?.data.id, ok: true } }) });
            await second;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeRelease).toEqual(['auth', 'visibility-register']);
            expect(beforeSnapshot).toEqual(['auth', 'visibility-register', 'stream-subscribe']);
            expect(writes).toHaveLength(1);
            expect(direct.data.payload.value).toBe('second');
        } finally { channel.stop(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('resynchronizes after a storage-only command before sending later direct commands', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const writes: string[] = [], sent: any[] = [];
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { storage: { setData: async (_key: string, value: string) => { writes.push(value); } } };
        const socket: any = { readyState: 1, onopen: null, onmessage: null, onclose: null, onerror: null,
            send(value: string) { sent.push(JSON.parse(value)); }, close() { this.readyState = 3; this.onclose?.({}); } };
        let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket, () => {}, () => String(++id), flushWindowMessages);
        setOverlayDirectChannel(channel);
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen({});
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'overlay-1' }) });
        for (let i = 0; i < 6; i++) await Promise.resolve();
        socket.onmessage({ data: JSON.stringify({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'e', sequence: 1, snapshot: {} } }) });
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const stored = sendMessageToMain('overview-data', { value: 'first' });
            const direct = sendMessageToMain('change-state', { value: 'second' }, 'chrome-extension');
            await stored;
            for (let i = 0; i < 8; i++) await Promise.resolve();
            const beforeSnapshot = sent.map(value => value.type);
            socket.onmessage({ data: JSON.stringify({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '3', epoch: 'e', sequence: 1, snapshot: {} } }) });
            for (let i = 0; i < 8; i++) await Promise.resolve();
            const command = sent.find(value => value.type === 'overlay-command');
            socket.onmessage({ data: JSON.stringify({ type: 'overlay-command-result', from: 'main', data: { id: command?.data.id, ok: true } }) });
            await direct;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeSnapshot).toEqual(['auth', 'visibility-register', 'stream-subscribe', 'stream-subscribe']);
            expect(writes).toHaveLength(1);
            expect(command.data.payload.value).toBe('second');
        } finally { channel.stop(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('does not replay a sent command through storage when its outcome is unknown', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const writes: string[] = [];
        (globalThis as any).Neutralino = { storage: { setData: async (key: string) => { writes.push(key); } } };
        setOverlayDirectChannel({ send: () => Promise.reject(new Error('The direct command outcome is unknown.')) } as any);
        // ============================================================================
        // ACT
        // ============================================================================
        const result = sendMessageToMain('change-state', { key: 'ownedEditField', value: 'row:item' }, 'chrome-extension');
        // ============================================================================
        // ASSERT
        // ============================================================================
        try { await expect(result).rejects.toThrow('outcome is unknown'); expect(writes).toEqual([]); }
        finally { setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('does not send a later storage-only command while a direct outcome is unknown', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const writes: string[] = [];
        (globalThis as any).Neutralino = { storage: { setData: async (key: string) => { writes.push(key); } } };
        setOverlayDirectChannel({ outcomeUnknown: true } as any);
        // ============================================================================
        // ACT
        // ============================================================================
        const result = sendMessageToMain('overview-data', { value: 'later' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        try { await expect(result).rejects.toThrow('unknown outcome'); expect(writes).toEqual([]); }
        finally { setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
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
