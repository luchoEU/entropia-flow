import { describe, expect, it } from 'bun:test';
import { sendMessageToMain, sendComparisonOpen, sendDefinitionOpen, sendOverviewRequest, setOverlayDirectChannel, flushWindowMessages, windowMessageQueueState, receiveUpdates, WINDOW_STREAM_POLL_MS } from './messages';
import { sendHunterItemAction } from './hunterItemActionBridge';
import { DirectOverlayChannel } from './directOverlayChannel';
import { saveRefinedMarkup } from './refinedMarkupBridge';

describe('window message queue', () => {
    it('receives a refined markup acknowledgement through storage that enforces the key limit', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS, previousPath = (globalThis as any).NL_PATH;
        const checkKey = (key: string) => { if (!/^[a-zA-Z0-9_-]{1,50}$/.test(key)) throw { code: 'NE_ST_INVSTKY', message: 'Invalid storage key' }; };
        (globalThis as any).NL_OS = 'Linux'; (globalThis as any).NL_PATH = '/test';
        (globalThis as any).Neutralino = { os: { getPath: async () => '/test' }, debug: { log: async () => {} }, filesystem: { createDirectory: async () => {}, writeFile: async () => {} }, storage: {
            setData: async (key: string) => { checkKey(key); },
            getData: async (key: string) => { checkKey(key); return JSON.stringify({ ok: true }); },
        } };
        setOverlayDirectChannel();
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = saveRefinedMarkup('Force Nexus', '101', '%');
            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(result).resolves.toBeUndefined();
        } finally { (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; (globalThis as any).NL_PATH = previousPath; }
    });
    it('records a sanitized backend validation failure with a correlated request', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS, previousPath = (globalThis as any).NL_PATH;
        let diagnostic = '', requestId = ''; const logs: string[] = [];
        (globalThis as any).NL_OS = 'Linux'; (globalThis as any).NL_PATH = '/test';
        (globalThis as any).Neutralino = { os: { getPath: async () => '/test' }, debug: { log: async (message: string) => { logs.push(message); } }, filesystem: { createDirectory: async () => {}, writeFile: async (_path: string, data: string) => { diagnostic = data; } }, storage: {
            setData: async (key: string, value: string) => { if (key.startsWith('message-')) requestId = JSON.parse(value).payload.requestId; },
            getData: async () => JSON.stringify({ error: 'Enter a valid markup' }),
        } };
        setOverlayDirectChannel();
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await saveRefinedMarkup('Force Nexus', 'private value', '%').catch(() => {});
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(JSON.parse(diagnostic)).toMatchObject({ stage: 'markup', phase: 'backend-validation', reason: 'invalid-markup', outcome: 'rejected', requestId });
            expect(diagnostic).not.toContain('private value');
            expect(logs.some(line => line.includes(requestId) && !line.includes('private value'))).toBe(true);
        } finally { (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; (globalThis as any).NL_PATH = previousPath; }
    });
    it('records a queued conversation message without delaying its delivery', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const diagnostics: any[] = []; let release!: () => void; let started!: () => void;
        const blocked = new Promise<void>(resolve => { release = resolve; });
        const ready = new Promise<void>(resolve => { started = resolve; }); let messages = 0;
        (globalThis as any).NL_OS = 'Linux';
        (globalThis as any).Neutralino = { debug: { log: async () => {} }, storage: { getData: async () => undefined, setData: async (key: string, value: string) => {
            if (key.startsWith('ld_')) { try { const record = JSON.parse(value); if (record.source === 'chat') diagnostics.push(record); } catch {} return; }
            if (key.startsWith('message-') && ++messages === 1) { started(); await blocked; }
        } } };
        setOverlayDirectChannel();
        const payload = { id: 'layout', input: 'private', timing: { requestId: '22222222-2222-4222-8222-222222222222', submittedAt: Date.now() } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const first = sendMessageToMain('identify', {}); await ready;
            const second = sendMessageToMain('layout-agent-message', payload, 'chrome-extension');
            release(); await Promise.all([first, second]);
            for (let i = 0; i < 300 && !diagnostics.length; i++) await new Promise(resolve => setTimeout(resolve, 2));
            // ============================================================================
            // ASSERT
            // ============================================================================
            const trace = diagnostics.find(item => item.requestId === payload.timing.requestId);
            expect(trace['delivery-sender']['sender-enqueued'].count).toBeGreaterThanOrEqual(1);
            expect(trace['delivery-sender']['sender-queue-start'].at).toBeGreaterThanOrEqual(trace['delivery-sender']['sender-enqueued'].at);
            expect(trace['delivery-sender']['sender-storage-complete'].path).toBe('storage');
            expect(JSON.stringify(trace)).not.toContain('private');
        } finally { setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('opens a Definition through the authenticated channel during a stalled transition', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, sent: unknown[] = [], writes: unknown[] = [];
        (globalThis as any).Neutralino = { storage: { setData: async (...args: unknown[]) => { writes.push(args); } } };
        setOverlayDirectChannel({ transitioning: true, sendIndependentDefinition: (payload: unknown) => { sent.push(payload); return Promise.resolve(); } } as any);
        const payload = { id: 'crafter', requestId: '11111111-1111-4111-8111-111111111111', requestedAt: 123 };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await sendDefinitionOpen(payload);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(sent).toEqual([payload]);
            expect(writes).toEqual([]);
        } finally { setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('sends the Definition request without waiting for the originating settings read', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, events: unknown[] = [];
        let finish!: (value: string) => void;
        const read = new Promise<string>(resolve => { finish = resolve; });
        (globalThis as any).Neutralino = { storage: { getData: () => read } };
        const requestId = '11111111-1111-4111-8111-111111111111';
        setOverlayDirectChannel({ sendIndependentDefinition: () => { events.push('request'); return Promise.resolve(); }, sendOriginDefinitionChoice: (id: string, choice: string) => events.push([id, choice]) } as any);
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await sendDefinitionOpen({ id: 'crafter', requestId });
            const beforeRead = [...events];
            finish(JSON.stringify({ definitionLayoutId: 'selected' }));
            for (let i = 0; i < 5; i++) await Promise.resolve();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeRead).toEqual(['request']);
            expect(events).toEqual(['request', [requestId, 'selected']]);
        } finally { setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('opens a Definition while the requesting window busy-state update is still pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        let release!: () => void, started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const sending = new Promise<void>(resolve => { started = resolve; });
        const sent: unknown[] = [];
        (globalThis as any).Neutralino = { debug: { log: async () => {} }, storage: { setData: async () => {} } };
        setOverlayDirectChannel({ send: () => { started(); return gate; }, sendIndependentDefinition: (payload: unknown) => { sent.push(payload); return Promise.resolve(); } } as any);
        const payload = { id: 'crafter', requestId: '11111111-1111-4111-8111-111111111111', requestedAt: 123 };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const busy = sendMessageToMain('change-state', { key: 'layoutActionBusy', value: '1' }, 'chrome-extension');
            await sending;
            await sendDefinitionOpen(payload);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(sent).toEqual([payload]);
            release();
            await busy;
        } finally { release(); await flushWindowMessages(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('does not replay a Definition request after an unknown direct outcome', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, writes: unknown[] = [];
        (globalThis as any).Neutralino = { storage: { setData: async (...args: unknown[]) => { writes.push(args); } } };
        setOverlayDirectChannel({ sendIndependentDefinition: () => Promise.reject(new Error('The direct command outcome is unknown.')) } as any);
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const result = sendDefinitionOpen({ id: 'crafter', requestId: '11111111-1111-4111-8111-111111111111' });
            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(result).rejects.toThrow('outcome is unknown');
            expect(writes).toEqual([]);
        } finally { setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('uses the normal stored queue when the direct Definition channel is unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const writes: Array<{ key: string; value: string }> = [];
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { debug: { log: async () => {} }, storage: { setData: async (key: string, value: string) => { writes.push({ key, value }); } } };
        setOverlayDirectChannel();
        const payload = { id: 'crafter', requestId: '11111111-1111-4111-8111-111111111111' };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await sendDefinitionOpen(payload);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(writes).toHaveLength(1);
            expect(writes[0].key).toMatch(/^message-/);
            expect(JSON.parse(writes[0].value)).toEqual({ type: 'edit-layout', payload, to: 'entropia-flow-client' });
        } finally { await flushWindowMessages(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('uses the authenticated direct channel for an independent comparison during a transition', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const sent: unknown[] = [], writes: unknown[] = [];
        (globalThis as any).Neutralino = { storage: { setData: async (...args: unknown[]) => { writes.push(args); } } };
        setOverlayDirectChannel({ transitioning: true, sendIndependentComparison: (payload: unknown) => { sent.push(payload); return Promise.resolve(); } } as any);
        const payload = { id: 'hunt', requestId: '11111111-1111-4111-8111-111111111111' };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await sendComparisonOpen(payload);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(sent).toEqual([payload]);
            expect(writes).toEqual([]);
        } finally { setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('sends an independent comparison request while a subscription transition is pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const writes: Array<{ key: string; value: string }> = [];
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => { writes.push({ key, value }); } } };
        setOverlayDirectChannel({ transitioning: true, waitForTransition: () => new Promise(() => {}) } as any);
        const payload = { id: 'hunt', requestId: '11111111-1111-4111-8111-111111111111' };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await sendComparisonOpen(payload);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(writes).toHaveLength(1);
            expect(writes[0].key).toBe(`message-c-${payload.requestId}`);
            expect(writes[0].key).toMatch(/^[a-zA-Z0-9_-]{1,50}$/);
            expect(JSON.parse(writes[0].value)).toEqual({ type: 'open-layout-diff', payload, to: 'entropia-flow-client' });
        } finally { setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('does not retry an independent comparison after its direct outcome becomes unknown', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const writes: unknown[] = []; let sent = 0;
        (globalThis as any).Neutralino = { storage: { setData: async (...args: unknown[]) => { writes.push(args); } } };
        setOverlayDirectChannel({ sendIndependentComparison: () => { sent++; return Promise.reject(new Error('The direct command outcome is unknown.')); } } as any);
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = sendComparisonOpen({ id: 'hunt', requestId: '11111111-1111-4111-8111-111111111111' });
            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(result).rejects.toThrow('outcome is unknown');
            expect(sent).toBe(1);
            expect(writes).toEqual([]);
        } finally { setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('identifies role and focus messages without logging their payloads', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const logs: string[] = [];
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { debug: { log: async (message: string) => { logs.push(message); } }, storage: { setData: async () => {} } };
        setOverlayDirectChannel();
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await sendMessageToMain('overlay-focused', { privateValue: 'secret' });
            await sendMessageToMain('overlay-role-request', { role: 'secret' });
            // ============================================================================
            // ASSERT
            // ============================================================================
            const diagnostics = logs.filter(value => value.startsWith('Window message timing:')).map(value => JSON.parse(value.slice('Window message timing: '.length)));
            expect(diagnostics.map(value => value.category)).toEqual(['overlay-focused', 'overlay-role-request']);
            expect(logs.join(' ')).not.toContain('secret');
        } finally { await flushWindowMessages(); (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('sends a role request after a direct focus notification without waiting for its acknowledgement', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const sent: string[] = [];
        let releaseFocus!: () => void, releaseRole!: () => void;
        const focusAck = new Promise<void>(resolve => { releaseFocus = resolve; });
        const roleAck = new Promise<void>(resolve => { releaseRole = resolve; });
        (globalThis as any).Neutralino = { debug: { log: async () => {} }, storage: { setData: async () => {} } };
        setOverlayDirectChannel({ transitioning: false, outcomeUnknown: false, isBeforeTransitionFence: () => false,
            send: (type: string, _payload: unknown, _to: string, onSent: () => void) => { sent.push(type); onSent(); return type === 'overlay-focused' ? focusAck : roleAck; } } as any);
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const focus = sendMessageToMain('overlay-focused', { pid: 42 });
            await Promise.resolve();
            const role = sendMessageToMain('overlay-role-request', { pid: 42, role: 'hunter' });
            const after = sendMessageToMain('layout-changed', {});
            await Promise.resolve();
            const beforeAcknowledgement = [...sent];
            releaseFocus(); releaseRole();
            await Promise.all([focus, role, after]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeAcknowledgement).toEqual(['overlay-focused', 'overlay-role-request']);
            expect(sent).toEqual(['overlay-focused', 'overlay-role-request', 'layout-changed']);
        } finally { releaseFocus(); releaseRole(); await flushWindowMessages(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('pipelines consecutive focus notifications before the role request in order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const sent: string[] = [];
        let release!: () => void;
        const acknowledgements = new Promise<void>(resolve => { release = resolve; });
        (globalThis as any).Neutralino = { debug: { log: async () => {} }, storage: { setData: async () => {} } };
        setOverlayDirectChannel({ transitioning: false, outcomeUnknown: false, isBeforeTransitionFence: () => false,
            send: (type: string, _payload: unknown, _to: string, onSent: () => void) => { sent.push(type); onSent(); return acknowledgements; } } as any);
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const first = sendMessageToMain('overlay-focused', { pid: 42 });
            await Promise.resolve();
            const second = sendMessageToMain('overlay-focused', { pid: 42 });
            const role = sendMessageToMain('overlay-role-request', { pid: 42, role: 'hunter' });
            const beforeAcknowledgements = [...sent];
            release();
            await Promise.all([first, second, role]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeAcknowledgements).toEqual(['overlay-focused', 'overlay-focused', 'overlay-role-request']);
        } finally { release(); await flushWindowMessages(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('does not replay a pipelined role request whose direct outcome is unknown', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const sent: string[] = [], stored: string[] = [];
        let releaseFocus!: () => void, failRole!: (error: Error) => void;
        const focusAck = new Promise<void>(resolve => { releaseFocus = resolve; });
        const roleAck = new Promise<void>((_resolve, reject) => { failRole = reject; });
        (globalThis as any).Neutralino = { debug: { log: async () => {} }, storage: { setData: async (_key: string, value: string) => { stored.push(value); } } };
        setOverlayDirectChannel({ transitioning: false, outcomeUnknown: false, isBeforeTransitionFence: () => false,
            send: (type: string, _payload: unknown, _to: string, onSent: () => void) => { sent.push(type); onSent(); return type === 'overlay-focused' ? focusAck : roleAck; } } as any);
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const focus = sendMessageToMain('overlay-focused', { pid: 42 });
            await Promise.resolve();
            const role = sendMessageToMain('overlay-role-request', { pid: 42, role: 'hunter' });
            const outcome = role.then(() => 'success', error => error.message);
            failRole(new Error('The direct command outcome is unknown.'));
            releaseFocus();
            await focus;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(await outcome).toBe('The direct command outcome is unknown.');
            expect(sent).toEqual(['overlay-focused', 'overlay-role-request']);
            expect(stored).toEqual([]);
        } finally { releaseFocus(); await flushWindowMessages(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; }
    });
    it('can write startup identification while the direct subscription is stalled', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const writes: string[] = [];
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { debug: { log: async () => {} }, storage: { setData: async (key: string, value: string) => { if (key.length > 50) throw new Error('Invalid Neutralino storage key'); writes.push(value); } } };
        let release!: () => void;
        const transition = new Promise<void>(resolve => { release = resolve; });
        setOverlayDirectChannel({ transitioning: true, isBeforeTransitionFence: () => false, noteTransitionWait: () => {}, waitForTransition: () => transition, outcomeUnknown: false, resynchronizeAfter: () => {} } as any);
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = sendMessageToMain('identify', { pid: 42, launchId: '11111111-1111-4111-8111-111111111111' });
            for (let i = 0; i < 10; i++) await Promise.resolve();
            const beforeRelease = [...writes];
            release(); await pending;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeRelease).toHaveLength(1);
            expect(JSON.parse(beforeRelease[0]).type).toBe('identify');
        } finally { release(); await flushWindowMessages(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('delivers fallback snapshots after direct transport becomes unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        let enabled = false, reads = 0;
        const received: unknown[] = [];
        (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { reads++; return key === 'stream' ? '{"value":42}' : '1'; } } };
        const interval = receiveUpdates('stream', WINDOW_STREAM_POLL_MS, value => received.push(value), undefined, undefined, () => enabled);
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await new Promise(resolve => setTimeout(resolve, WINDOW_STREAM_POLL_MS + 30));
            const readsWhileDirect = reads;
            enabled = true;
            await new Promise(resolve => setTimeout(resolve, WINDOW_STREAM_POLL_MS + 30));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(readsWhileDirect).toBe(0);
            expect(received).toEqual([{ value: 42 }]);
        } finally { clearInterval(interval); (globalThis as any).Neutralino = previous; }
    });
    it('drains messages queued before authentication before subscribing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const logs: string[] = [], sent: any[] = [], writes: string[] = [];
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { debug: { log: async (message: string) => { logs.push(message); } }, storage: { setData: async (_key: string, value: string) => { writes.push(JSON.parse(value).payload.layoutId); } } };
        const socket: any = { readyState: 1, onopen: null, onmessage: null, onclose: null, onerror: null, send(value: string) { sent.push(JSON.parse(value)); }, close() { this.readyState = 3; this.onclose?.({}); } };
        let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket, () => {}, () => String(++id), flushWindowMessages);
        channel.configureQueueFence(windowMessageQueueState, 'anonymous-window');
        setOverlayDirectChannel(channel); channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen({});
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const pending = sendMessageToMain('layout-changed', { layoutId: 'private-layout' });
            const next = sendMessageToMain('layout-changed', { layoutId: 'second' });
            socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'overlay-1' }) });
            for (let i = 0; i < 30; i++) await Promise.resolve();
            const observed = [...logs];
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(observed.some(message => message.includes('"event":"fence-cycle"'))).toBe(false);
            expect(observed.some(message => message.includes('"windowId":"anonymous-window"'))).toBe(true);
            expect(observed.join(' ')).not.toContain('private-layout');
            expect(writes).toEqual(['private-layout', 'second']);
            expect(sent.some(message => message.type === 'stream-subscribe')).toBe(true);
            await pending; await next;
        } finally { channel.stop(); await flushWindowMessages(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
    it('distinguishes a target waiting behind another message from its storage write', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const events: string[] = [], logs: string[] = [];
        let release!: () => void, started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const firstStarted = new Promise<void>(resolve => { started = resolve; });
        let writes = 0;
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { debug: { log: async (message: string) => { logs.push(message); } }, storage: { setData: async () => { if (++writes === 1) { started(); await gate; } } } };
        setOverlayDirectChannel();
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const first = sendMessageToMain('overview-data', {});
            await firstStarted;
            const second = sendMessageToMain('layout-changed', { openingTraceId: '00000000-0000-4000-8000-000000000000' }, undefined, event => events.push(event));
            await Promise.resolve();
            const whileQueued = [...events];
            release(); await first; await second;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(whileQueued).toEqual([]);
            expect(events).toEqual(['target-queue-started', 'target-transition-complete', 'target-storage-write-start', 'target-storage-write-complete']);
            const targetLog = logs.find(value => value.startsWith('Layout target sender:'))!;
            expect(targetLog).toContain('"pendingAhead":1');
            expect(targetLog).toContain('"blockedBy":"other"');
            const diagnostics = logs.filter(value => value.startsWith('Window message timing:')).map(value => JSON.parse(value.slice('Window message timing: '.length)));
            expect(diagnostics.map(value => value.category)).toEqual(['other', 'layout-changed']);
            expect(diagnostics[1].stages).toHaveProperty('storage-complete');
            expect(diagnostics[1].pendingAhead).toBe(1);
        } finally { release(); setOverlayDirectChannel(); (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOs; }
    });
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
    it('sends a later message through storage if the transition disconnects', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const writes: string[] = [], sent: any[] = [];
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { storage: { setData: async (_key: string, value: string) => { writes.push(JSON.parse(value).payload.value); } } };
        const socket: any = { readyState: 1, send(value: string) { sent.push(JSON.parse(value)); }, close() { this.readyState = 3; this.onclose?.({}); } };
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket, () => {}, () => 'id', flushWindowMessages);
        channel.configureQueueFence(windowMessageQueueState);
        setOverlayDirectChannel(channel);
        try {
            channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen({});
            socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'overlay-id' }) });
            // ============================================================================
            // ACT
            // ============================================================================
            const later = sendMessageToMain('change-state', { value: 'later' }, 'chrome-extension');
            for (let i = 0; i < 10; i++) await Promise.resolve();
            const beforeDisconnect = [...writes];
            socket.close(); await later;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeDisconnect).toEqual([]);
            expect(writes).toEqual(['later']);
            expect(sent.some(message => message.type === 'overlay-command')).toBe(false);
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
    it('waits for recovery before sending later commands without replaying the uncertain command', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const writes: string[] = [];
        (globalThis as any).Neutralino = { storage: { setData: async (key: string) => { writes.push(key); } } };
        let recover!: () => void;
        const recovery = new Promise<void>(resolve => { recover = resolve; });
        let uncertain = true;
        setOverlayDirectChannel({ get outcomeUnknown() { return uncertain; }, waitForRecovery: async () => { await recovery; uncertain = false; }, resynchronizeAfter: () => {} } as any);
        // ============================================================================
        // ACT
        // ============================================================================
        const result = sendMessageToMain('overview-data', { value: 'later' });
        const next = sendMessageToMain('overview-data', { value: 'last' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        try {
            await Promise.resolve(); await Promise.resolve();
            expect(writes).toEqual([]);
            recover();
            await expect(result).resolves.toBeUndefined();
            await expect(next).resolves.toBeUndefined();
            expect(writes).toHaveLength(2);
        }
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
