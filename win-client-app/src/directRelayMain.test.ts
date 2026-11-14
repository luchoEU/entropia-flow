import { describe, expect, it } from 'bun:test';
import { DirectRelayMain, DirectUnavailable, UnknownDirectOutcome, directCommandError } from './directRelayMain';
import { DirectOverlayChannel } from './directOverlayChannel';
import { setItemActionTimingSink } from '../../chrome-extension/src/stream/itemActionTiming';
import { StreamPublicationTicker, WindowDataPublisher, publishContinuousStream } from './windowDataPublisher';

describe('direct relay main client', () => {
    it('continues delivering unchanged snapshots while a recovery write is stalled', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], writes: string[] = [];
        let release!: () => void, tick!: () => void, sequence = 0;
        const held = new Promise<void>(resolve => { release = resolve; });
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const snapshot = { layouts: { demo: {} }, layoutData: { demo: { value: 1 } } };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence, snapshot }), async () => {});
        const storage = new WindowDataPublisher(async (key, value) => { if (key === 'stream' && !writes.length) await held; writes.push(`${key}:${value}`); });
        const ticker = new StreamPublicationTicker(() => publishContinuousStream(++sequence, snapshot, endpoint, storage, () => {}), callback => { tick = callback; return 1 as any; }, () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { subscriptionId: '11111111-1111-4111-8111-111111111111' } }) });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        sent.length = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        ticker.start(); tick(); tick(); tick();
        const beforeRelease = sent.filter(message => message.type === 'stream-snapshot');
        release();
        for (let i = 0; i < 10; i++) await Promise.resolve();
        tick();
        for (let i = 0; i < 10; i++) await Promise.resolve();
        ticker.stop(); endpoint.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRelease.map(message => message.data.sequence)).toEqual([1, 2, 3]);
        expect(beforeRelease.every(message => message.data.unchanged === true)).toBe(true);
        expect(beforeRelease.every(message => message.data.snapshot.layoutData.demo.value === 1)).toBe(true);
        expect(writes.filter(write => write.startsWith('streamVer:'))).toEqual(['streamVer:1', 'streamVer:4']);
    });
    it('publishes complete repeated snapshots to storage when the relay is unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const values = new Map<string, string>(), errors: unknown[] = [];
        const snapshot = { layouts: { demo: {} }, layoutData: { demo: { value: 1 } } };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => { throw new Error('offline'); }, () => ({ sequence: 0, snapshot }), async () => {});
        const storage = new WindowDataPublisher(async (key, value) => { values.set(key, value); });
        // ============================================================================
        // ACT
        // ============================================================================
        for (let version = 1; version <= 3; version++) {
            publishContinuousStream(version, snapshot, endpoint, storage, error => errors.push(error));
            for (let i = 0; i < 10; i++) await Promise.resolve();
        }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(errors).toEqual([]);
        expect(values.get('streamVer')).toBe('3');
        expect(JSON.parse(values.get('stream')!)).toMatchObject({ ...snapshot, __directEpoch: endpoint.epochId, __directSequence: 3 });
    });
    it('serializes one shared snapshot for simultaneous pending subscriptions', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        let serializations = 0;
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        const subscriptions = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        for (const id of subscriptions) socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: `overlay-${id}`, data: { subscriptionId: id } }) });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        // ============================================================================
        // ACT
        // ============================================================================
        endpoint.publish(1, { layouts: {}, marker: { toJSON: () => { serializations++; return 'ready'; } } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        const messages = sent.filter(value => value.type === 'stream-snapshot');
        expect(serializations).toBe(1);
        expect(messages.map(value => [value.to, value.data.subscriptionId, value.data.snapshot.marker])).toEqual(subscriptions.map(id => [`overlay-${id}`, id, 'ready']));
        endpoint.stop();
    });
    it('dispatches an independent comparison before the overlay subscription completes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], executed: unknown[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async (type, payload, to) => { executed.push({ type, payload, to }); });
        const id = '11111111-1111-4111-8111-111111111111';
        const payload = { id: 'hunt', requestId: '22222222-2222-4222-8222-222222222222' };
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-command', from: `overlay-${id}`, data: { id, type: 'open-layout-diff', payload, to: 'entropia-flow-client' } }) });
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(executed).toEqual([{ type: 'open-layout-diff', payload, to: 'entropia-flow-client' }]);
        expect(sent).toContainEqual({ type: 'overlay-command-result', to: `overlay-${id}`, data: { id, ok: true } });
        endpoint.stop();
    });
    it('reports a prepared overlay ready only while its subscription is live', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket: any = { readyState: 1, send: () => {}, close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 1, snapshot: { layouts: {} } }), async () => {});
        const overlay = 'overlay-11111111-1111-4111-8111-111111111111';
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: overlay, data: { pid: '42' } }) });
        const before = endpoint.hasReadyOverlay(42);
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: overlay, data: { subscriptionId: '22222222-2222-4222-8222-222222222222' } }) });
        await new Promise(resolve => setTimeout(resolve, 0));
        const ready = endpoint.hasReadyOverlay(42);
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-disconnected', from: overlay }) });
        const after = endpoint.hasReadyOverlay(42);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([before, ready, after]).toEqual([false, true, false]);
        endpoint.stop();
    });
    it('accepts a valid launch identification hint only from an authenticated overlay', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket: any = { readyState: 1, send: () => {}, close: () => {} };
        const hints: unknown[] = [];
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {}, undefined, undefined, async (pid, launch) => { hints.push([pid, launch]); });
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        const launch = '11111111-1111-4111-8111-111111111111';
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: 'other', data: { pid: '42', launchId: launch } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { pid: '42', launchId: 'invalid' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { pid: '42', launchId: launch } }) });
        await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(hints).toEqual([[42, launch]]);
        endpoint.stop();
    });
    it('accepts only matching direct save acknowledgements and returns unconfirmed windows', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        const token = '11111111-1111-4111-8111-111111111111';
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = endpoint.requestDirectOverlaySaves(['11', '22'], token, 20)!;
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { pid: '11' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: 'overlay-22222222-2222-4222-8222-222222222222', data: { pid: '33' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-ack', from: 'overlay-22222222-2222-4222-8222-222222222222', data: { token, pid: '22' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-ack', from: 'other', data: { token, pid: '22' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-ack', from: 'overlay-22222222-2222-4222-8222-222222222222', data: { token: 'wrong', pid: '22' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-ack', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { token, pid: '11' } }) });
        const unconfirmed = await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.at(-1)).toEqual({ type: 'overlay-save-request', to: '*overlays', data: { token, pids: ['11', '22'] } });
        expect(unconfirmed).toEqual(['22']);
        endpoint.stop();
    });
    it('returns unacknowledged direct saves immediately when the relay disconnects', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket: any = { readyState: 1, send: () => {}, close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = endpoint.requestDirectOverlaySaves(['11'], '11111111-1111-4111-8111-111111111111', 10000)!;
        socket.onclose();
        const unconfirmed = await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(unconfirmed).toEqual(['11']);
        endpoint.stop();
    });
    it('broadcasts a storage wake only over an authenticated connection', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        // ============================================================================
        // ACT
        // ============================================================================
        endpoint.wakeOverlayStorage();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        endpoint.wakeOverlayStorage();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.filter(value => value.type === 'overlay-storage-wake')).toEqual([{ type: 'overlay-storage-wake', to: '*overlays', data: {} }]);
        endpoint.stop();
    });
    it('records the subscription barrier and delayed snapshot without logging content', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        const logs: string[] = [];
        (globalThis as any).Neutralino = { debug: { log: async (value: string) => { logs.push(value); } } };
        const socket: any = { readyState: 1, send: () => {}, close: () => {} };
        const id = '33333333-3333-4333-8333-333333333333';
        const endpoint = new DirectRelayMain(async () => ({ port: 1234, token: 'secret-token' }), () => socket, () => ({ sequence: 1, snapshot: {} }), async () => {}, async mark => { mark?.('poll-start'); mark?.('poll-complete'); });
        try {
            endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
            socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
            // ============================================================================
            // ACT
            // ============================================================================
            socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { subscriptionId: id } }) });
            for (let i = 0; i < 8; i++) await Promise.resolve();
            endpoint.publish(2, { layouts: {}, privateValue: 'secret-content' });
            // ============================================================================
            // ASSERT
            // ============================================================================
            const records = logs.map(value => JSON.parse(value.slice('Main subscription timing: '.length)));
            expect(records.map(value => value.stage)).toEqual(['received', 'poll-start', 'poll-complete', 'prepare-complete', 'inflight-complete', 'snapshot-pending', 'snapshot-available', 'snapshot-sent']);
            expect(records.every(value => value.subscriptionId === id)).toBe(true);
            expect(logs.join(' ')).not.toContain('secret');
        } finally { endpoint.stop(); (globalThis as any).Neutralino = previous; }
    });
    it('records correlated serialization and send timing without snapshot contents', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], events: string[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1234, token: 'secret' }), () => socket, () => ({ sequence: 1, snapshot: { layouts: {} } }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { subscriptionId: '33333333-3333-4333-8333-333333333333' } }) });
        for (let i = 0; i < 5; i++) await Promise.resolve();
        const timing = { id: '44444444-4444-4444-8444-444444444444', origin: '55555555-5555-4555-8555-555555555555', startedAt: Date.now() };
        setItemActionTimingSink(value => events.push(value));
        // ============================================================================
        // ACT
        // ============================================================================
        try { endpoint.publish(2, { privateValue: 'secret item' }, timing); }
        finally { setItemActionTimingSink(); endpoint.stop(); }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.at(-1).diagnostics).toEqual({ id: timing.id });
        expect(events.map(value => JSON.parse(value.replace('Direct update timing: ', '')).stage)).toEqual(['snapshot-prepare', 'relay-serialize', 'size-measure', 'relay-send']);
        expect(events[2]).toContain('"bytes":');
        expect(events.join(' ')).not.toContain('secret item');
    });
    it('broadcasts snapshots and sends an initial snapshot to a subscribing overlay', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1234, token: 'secret' }), () => socket, () => ({ sequence: 4, snapshot: { value: 1, layouts: {} } }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve();
        socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        const id = 'overlay-11111111-1111-4111-8111-111111111111';
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: id, data: { subscriptionId: '33333333-3333-4333-8333-333333333333' } }) });
        for (let i = 0; i < 5; i++) await Promise.resolve();
        endpoint.publish(5, { value: 2 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent[0]).toMatchObject({ type: 'auth', clientId: 'main' });
        expect(sent[1]).toMatchObject({ type: 'stream-snapshot', to: id, data: { sequence: 4, snapshot: { value: 1, __directSequence: 4 } } });
        expect(sent[2]).toMatchObject({ type: 'stream-snapshot', targets: [id], data: { sequence: 5, snapshot: { value: 2, __directSequence: 5 } } });
        expect(sent[1].data.epoch).toBe(sent[2].data.epoch);
        endpoint.stop();
    });

    it('executes a repeated command once and returns its result to the sender', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], calls: unknown[] = [], ids: string[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1234, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async (_type, payload, _to, id) => { calls.push(payload); ids.push(id); });
        endpoint.start(); await Promise.resolve(); await Promise.resolve();
        socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        const message = JSON.stringify({ type: 'overlay-command', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { id: '22222222-2222-4222-8222-222222222222', type: 'change-state', to: 'chrome-extension', payload: { key: 'edit' } } });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: message }); socket.onmessage({ data: message });
        for (let i = 0; i < 5; i++) await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toEqual([{ key: 'edit' }]);
        expect(ids).toEqual(['22222222-2222-4222-8222-222222222222']);
        expect(sent.filter(value => value.type === 'overlay-command-result')).toHaveLength(2);
        endpoint.stop();
    });

    it('holds subscription until previous work drains and a complete snapshot exists', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        let release!: () => void;
        const barrier = new Promise<void>(resolve => { release = resolve; });
        const endpoint = new DirectRelayMain(async () => ({ port: 1234, token: 'secret' }), () => socket, () => ({ sequence: 1, snapshot: {} }), async () => {}, () => barrier);
        endpoint.start(); await Promise.resolve(); await Promise.resolve();
        socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        const id = 'overlay-11111111-1111-4111-8111-111111111111';
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: id, data: { subscriptionId: '33333333-3333-4333-8333-333333333333' } }) });
        endpoint.publish(2, { layouts: {} });
        const beforeBarrier = sent.filter(value => value.type === 'stream-snapshot').length;
        release(); for (let i = 0; i < 5; i++) await Promise.resolve();
        const beforeSnapshot = sent.filter(value => value.type === 'stream-snapshot').length;
        endpoint.publish(3, { layouts: { trader: {} } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeBarrier).toBe(0);
        expect(beforeSnapshot).toBe(0);
        expect(sent.filter(value => value.type === 'stream-snapshot')).toEqual([expect.objectContaining({ to: id, data: expect.objectContaining({ sequence: 3, subscriptionId: '33333333-3333-4333-8333-333333333333' }) })]);
        endpoint.stop();
    });

    it('declines direct subscription without disconnecting when the backend lacks capability', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = []; let closed = false;
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => { closed = true; } };
        const endpoint = new DirectRelayMain(async () => ({ port: 1234, token: 'secret' }), () => socket, () => ({ sequence: 1, snapshot: { layouts: {} } }), async () => {}, async () => { throw new DirectUnavailable(); });
        endpoint.start(); await Promise.resolve(); await Promise.resolve();
        socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { subscriptionId: '33333333-3333-4333-8333-333333333333' } }) });
        for (let i = 0; i < 5; i++) await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.find(value => value.type === 'direct-unavailable')).toBeDefined();
        expect(closed).toBe(false);
        endpoint.stop();
    });

    it('routes a command and broadcasts the resulting snapshot to two overlays', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sockets = new Map<string, any>();
        let sequence = 1, snapshot: any = { layouts: {}, value: 'before' };
        const makeSocket = () => {
            const socket: any = { readyState: 1, close: () => {}, send: (raw: string) => {
                const message = JSON.parse(raw);
                if (message.type === 'auth') {
                    socket.id = message.clientId; sockets.set(socket.id, socket);
                    queueMicrotask(() => socket.onmessage?.({ data: JSON.stringify({ type: 'authenticated', clientId: socket.id }) }));
                    return;
                }
                const destinations = message.targets ?? (message.to === '*overlays' ? [...sockets.keys()].filter(id => id.startsWith('overlay-')) : [message.to]);
                for (const destination of destinations) queueMicrotask(() => sockets.get(destination)?.onmessage?.({ data: JSON.stringify({ ...message, from: socket.id }) }));
            } };
            queueMicrotask(() => socket.onopen?.());
            return socket;
        };
        const credentials = async () => ({ port: 1234, token: 'secret' });
        const endpoint = new DirectRelayMain(credentials, makeSocket, () => ({ sequence, snapshot }), async () => { snapshot = { layouts: {}, value: 'after' }; endpoint.publish(++sequence, snapshot); });
        const first: any[] = [], second: any[] = [];
        const one = new DirectOverlayChannel(credentials, makeSocket, value => first.push(value));
        const two = new DirectOverlayChannel(credentials, makeSocket, value => second.push(value));
        // ============================================================================
        // ACT
        // ============================================================================
        endpoint.start(); one.start(); two.start();
        for (let i = 0; i < 25; i++) await Promise.resolve();
        const pending = one.send('change-state', { key: 'edit' }, 'chrome-extension');
        for (let i = 0; i < 25; i++) await Promise.resolve();
        await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(pending).toBeDefined();
        expect(first.map(value => value.value)).toEqual(['before', 'after']);
        expect(second.map(value => value.value)).toEqual(['before', 'after']);
        one.stop(); two.stop(); endpoint.stop();
    });

    it('reports an unknown backend outcome without claiming failure or replaying', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1234, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => { throw new UnknownDirectOutcome(); });
        endpoint.start(); await Promise.resolve(); await Promise.resolve();
        socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        const id = '22222222-2222-4222-8222-222222222222';
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-command', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { id, type: 'change-state', to: 'chrome-extension', payload: {} } }) });
        for (let i = 0; i < 5; i++) await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.find(value => value.type === 'overlay-command-result')).toMatchObject({ data: { id, ok: false, unknown: true } });
        endpoint.stop();
    });
});

it('reports known command failures without exposing arbitrary error data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const known = new Error('Overlay state is unavailable');
    const secret = new Error('private input 123');
    // ============================================================================
    // ACT
    // ============================================================================
    const knownMessage = directCommandError(known), unknownMessage = directCommandError(secret);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(knownMessage).toContain('Overlay state is unavailable');
    expect(unknownMessage).not.toContain('private input 123');
});

it('saves a sanitized refined diagnostic and reports write failures', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { saveRefinedFailure } = await import('./directRelayMain');
    const previous = (globalThis as any).Neutralino;
    let written = '';
    (globalThis as any).Neutralino = { os: { getPath: async () => 'C:\\Documents' }, filesystem: {
        createDirectory: async () => {}, writeFile: async (_path: string, data: string) => { written = data; },
    } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await saveRefinedFailure('value', new TypeError('secret value 123'), { phase: 'direct-send', reason: 'delivery-failed', outcome: 'unknown', requestId: '00000000-0000-4000-8000-000000000000', elapsedMs: 123 });
        (globalThis as any).Neutralino.filesystem.writeFile = async () => { throw new Error('disk'); };
        const failure = await saveRefinedFailure('markup', new Error('secret'));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toContain('refined-calculator.json');
        expect(JSON.parse(written)).toMatchObject({ stage: 'value', category: 'type' });
        expect(JSON.parse(written)).toMatchObject({ phase: 'direct-send', reason: 'delivery-failed', outcome: 'unknown', requestId: '00000000-0000-4000-8000-000000000000', elapsedMs: 123 });
        expect(written).not.toContain('secret');
        expect(failure).toBe('Diagnostic could not be saved.');
    } finally { (globalThis as any).Neutralino = previous; }
});
