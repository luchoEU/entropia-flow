import { describe, expect, it, jest } from 'bun:test';
import { DirectRelayMain, DirectUnavailable, UnknownDirectOutcome, directCommandError } from './directRelayMain';
import { deliverPreparedInitialization } from './editorOpen';
import { DirectOverlayChannel } from './directOverlayChannel';
import { setItemActionTimingSink } from '../../chrome-extension/src/stream/itemActionTiming';
import { StreamPublicationTicker, WindowDataPublisher, publishContinuousStream } from './windowDataPublisher';
import { WindowDispatchQueue, WindowMessagePoll, DuplicateStoredMessages, compactIdentificationKey, confirmedIdentificationKey, dispatchDirectWindowCommand, drainStoredWindowMessages } from './directOverlayCommands';

describe('direct relay main client', () => {
    it('accepts catalog checks only from the authenticated relay and falls back on disconnect', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => { socket.readyState = 3; socket.onclose?.(); } };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main', catalogCheck: '1' }) });
        // ============================================================================
        // ACT
        // ============================================================================
        let done = false;
        const check = endpoint.catalogContains('layout').then(value => { done = true; return value; });
        const request = sent.find(message => message.type === 'catalog-check');
        socket.onmessage({ data: JSON.stringify({ type: 'catalog-check-result', from: 'overlay-other', data: { id: request.data.id, present: true } }) });
        await Promise.resolve();
        const spoofAccepted = done;
        socket.onmessage({ data: JSON.stringify({ type: 'catalog-check-result', from: 'relay', data: { id: request.data.id, present: true } }) });
        const result = await check;
        const pending = endpoint.catalogContains('other');
        socket.close();
        const disconnected = await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(spoofAccepted).toBe(false);
        expect(result).toBe(true);
        expect(disconnected).toBeUndefined();
        endpoint.stop();
    });
    it('falls back for an older relay or an unanswered catalog check', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers();
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        try {
            endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
            socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
            // ============================================================================
            // ACT
            // ============================================================================
            const oldRelay = await endpoint.catalogContains('layout');
            socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main', catalogCheck: '1' }) });
            const pending = endpoint.catalogContains('layout', 25);
            jest.advanceTimersByTime(25);
            const timedOut = await pending;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(oldRelay).toBeUndefined();
            expect(timedOut).toBeUndefined();
            expect(sent.filter(message => message.type === 'catalog-check')).toHaveLength(1);
        } finally { endpoint.stop(); jest.useRealTimers(); }
    });
    it('sends an activated prepared window a complete snapshot before compact repeats', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], from = 'overlay-11111111-1111-4111-8111-111111111111';
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const snapshot = { layouts: {}, value: 'current' };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from, data: { subscriptionId: '22222222-2222-4222-8222-222222222222', prepared: true, compactRepeats: true } }) });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        endpoint.publish(1, snapshot, undefined, true);
        endpoint.publish(2, snapshot, undefined, true);
        sent.length = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-activated', from, data: {} }) });
        endpoint.publish(3, snapshot, undefined, true);
        endpoint.publish(4, snapshot, undefined, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.map(message => message.type)).toEqual(['stream-snapshot', 'stream-repeat']);
        expect(sent[0].data.snapshot.value).toBe('current');
        expect(sent[1].data.sequence).toBe(4);
        endpoint.stop();
    });
    it('sends compact repeats only to capable overlays and full changed snapshots to all', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], capable = 'overlay-11111111-1111-4111-8111-111111111111', legacy = 'overlay-22222222-2222-4222-8222-222222222222';
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const snapshot = { layouts: {}, value: 'first' };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        for (const [from, compactRepeats] of [[capable, true], [legacy, false]] as const) socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from, data: { subscriptionId: '33333333-3333-4333-8333-333333333333', compactRepeats } }) });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        sent.length = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        endpoint.publish(1, snapshot, undefined, true);
        endpoint.publish(2, snapshot, undefined, true);
        endpoint.publish(3, { layouts: {}, value: 'changed' }, undefined, false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.find(message => message.type === 'stream-repeat')).toMatchObject({ targets: [capable], data: { sequence: 2 } });
        expect(sent.find(message => message.type === 'stream-snapshot' && message.data.sequence === 2).targets).toEqual([legacy]);
        expect(sent.find(message => message.type === 'stream-snapshot' && message.data.sequence === 3).targets).toEqual([capable, legacy]);
        endpoint.stop();
    });
    it('omits unchanged repeats only for unassigned prepared windows and resumes on activation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const active = 'overlay-11111111-1111-4111-8111-111111111111', idle = 'overlay-22222222-2222-4222-8222-222222222222';
        const snapshot = { layouts: {}, value: 'first' };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: active, data: { subscriptionId: '33333333-3333-4333-8333-333333333333' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: idle, data: { subscriptionId: '44444444-4444-4444-8444-444444444444', prepared: true } }) });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        sent.length = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        endpoint.publish(1, snapshot, undefined, true);
        endpoint.publish(2, snapshot, undefined, true);
        const changed = { layouts: {}, value: 'changed' };
        endpoint.publish(3, changed, undefined, true);
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-activated', from: idle, data: {} }) });
        endpoint.publish(4, changed, undefined, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.filter(message => message.type === 'stream-snapshot').map(message => message.targets)).toEqual([[active, idle], [active], [active, idle], [active, idle]]);
        endpoint.stop();
    });
    it('retains activation when it races an unfinished prepared subscription', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], from = 'overlay-11111111-1111-4111-8111-111111111111';
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        let finish!: () => void;
        const pending = new Promise<void>(resolve => { finish = resolve; });
        const snapshot = { layouts: {}, value: 'current' };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot }), async () => {}, () => pending);
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from, data: { subscriptionId: '22222222-2222-4222-8222-222222222222', prepared: true } }) });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-activated', from, data: {} }) });
        finish();
        for (let i = 0; i < 10; i++) await Promise.resolve();
        endpoint.publish(1, snapshot, undefined, true);
        endpoint.publish(2, snapshot, undefined, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.filter(message => message.targets?.includes(from))).toHaveLength(2);
        endpoint.stop();
    });
    it('uses compact repeats only after the relay confirms the current snapshot', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        const snapshot = { layouts: {}, value: 'current' };
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main', snapshotCache: '1' }) });
        (endpoint as any).subscribers.add('overlay-11111111-1111-4111-8111-111111111111');
        // ============================================================================
        // ACT
        // ============================================================================
        endpoint.publish(1, snapshot, undefined, true);
        const seed = sent.find(message => message.type === 'stream-snapshot');
        endpoint.publish(2, snapshot, undefined, true);
        socket.onmessage({ data: JSON.stringify({ type: 'snapshot-cache-ready', from: 'relay', data: { key: seed.cacheKey } }) });
        endpoint.publish(3, snapshot, undefined, true);
        endpoint.publish(4, { layouts: {}, value: 'changed' }, undefined, true);
        socket.onmessage({ data: JSON.stringify({ type: 'snapshot-cache-ready', from: 'relay', data: { key: seed.cacheKey } }) });
        endpoint.publish(5, snapshot, undefined, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        const publications = sent.filter(message => message.type === 'stream-snapshot' || message.type === 'stream-snapshot-cache');
        expect(seed.cacheKey).toMatch(/^[a-f0-9-]{36}$/);
        expect(publications.map(message => message.type)).toEqual(['stream-snapshot', 'stream-snapshot', 'stream-snapshot-cache', 'stream-snapshot', 'stream-snapshot']);
        expect(publications[2].data).toEqual({ key: seed.cacheKey, epoch: endpoint.epochId, sequence: 3 });
        expect(publications[3].data.snapshot.value).toBe('changed');
        endpoint.stop();
    });
    it('avoids a storage fallback for a valid acknowledgment delayed by a busy window', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers();
        const from = 'overlay-11111111-1111-4111-8111-111111111111';
        const token = '22222222-2222-4222-8222-222222222222';
        const socket: any = { readyState: 1, send: () => {}, close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        let writes = 0;
        try {
            endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
            socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
            socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from, data: { pid: '11' } }) });
            (endpoint as any).subscribers.add(from);
            const delivery = deliverPreparedInitialization(() => endpoint.offerPreparedInitialization(11, token, 'data'), async () => { writes++; }, () => {}, () => {});
            // ============================================================================
            // ACT
            // ============================================================================
            jest.advanceTimersByTime(150);
            await Promise.resolve();
            socket.onmessage({ data: JSON.stringify({ type: 'overlay-initialization-ack', from, data: { token } }) });
            const result = await delivery;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result).toBe('direct');
            expect(writes).toBe(0);
        } finally { endpoint.stop(); jest.useRealTimers(); }
    });
    it('sends initialization on the authenticated control socket and falls back when it closes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const mainSent: any[] = [], controlSent: any[] = [], key = 'a'.repeat(64);
        const main: any = { readyState: 1, bufferedAmount: 10000000, send: (value: string) => mainSent.push(JSON.parse(value)), close: () => {} };
        const control: any = { readyState: 1, bufferedAmount: 0, send: (value: string) => controlSent.push(JSON.parse(value)), close: () => {} };
        let opens = 0;
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => ++opens === 1 ? main : control, () => ({ sequence: 0, snapshot: {} }), async () => {});
        const from = 'overlay-11111111-1111-4111-8111-111111111111';
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); main.onopen();
        main.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main', controlKey: key }) });
        control.onopen();
        control.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main-control' }) });
        main.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from, data: { pid: '11' } }) });
        (endpoint as any).subscribers.add(from);
        // ============================================================================
        // ACT
        // ============================================================================
        const first = endpoint.offerPreparedInitialization(11, '22222222-2222-4222-8222-222222222222', 'one')!;
        main.onmessage({ data: JSON.stringify({ type: 'overlay-initialization-ack', from, data: { token: '22222222-2222-4222-8222-222222222222' } }) });
        await first.acknowledged; first.settle();
        control.onclose();
        const second = endpoint.offerPreparedInitialization(11, '33333333-3333-4333-8333-333333333333', 'two')!;
        main.onmessage({ data: JSON.stringify({ type: 'overlay-initialization-ack', from, data: { token: '33333333-3333-4333-8333-333333333333' } }) });
        await second.acknowledged;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(controlSent[0]).toEqual({ type: 'auth', token: 'secret', clientId: 'main-control', controlKey: key });
        expect(controlSent.filter(message => message.type === 'overlay-initialization-offer')).toHaveLength(1);
        expect(controlSent.filter(message => message.type === 'overlay-initialization-settled')).toHaveLength(1);
        expect(mainSent.filter(message => message.type === 'overlay-initialization-offer')).toHaveLength(1);
        endpoint.stop();
    });
    it('acknowledges a prepared initialization only from its targeted window', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], first = 'overlay-11111111-1111-4111-8111-111111111111', other = 'overlay-22222222-2222-4222-8222-222222222222';
        const token = '33333333-3333-4333-8333-333333333333';
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: first, data: { pid: '11' } }) });
        (endpoint as any).subscribers.add(first);
        // ============================================================================
        // ACT
        // ============================================================================
        const offer = endpoint.offerPreparedInitialization(11, token, 'data', 1000)!;
        let done = false; void offer.acknowledged.then(() => { done = true; });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-initialization-ack', from: other, data: { token } }) });
        await Promise.resolve(); const ignored = done;
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-initialization-ack', from: first, data: { token } }) });
        const confirmed = await offer.acknowledged; offer.settle();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ignored).toBe(false);
        expect(confirmed).toBe(true);
        expect(sent).toContainEqual({ type: 'overlay-initialization-offer', to: first, data: { token, value: 'data', sentAt: expect.any(Number) } });
        expect(sent).toContainEqual({ type: 'overlay-initialization-settled', to: first, data: { token } });
        endpoint.stop();
    });
    it('falls back when a prepared initialization offer disconnects or times out', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = 'overlay-11111111-1111-4111-8111-111111111111';
        const socket: any = { readyState: 1, send: () => {}, close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: first, data: { pid: '11' } }) });
        (endpoint as any).subscribers.add(first);
        // ============================================================================
        // ACT
        // ============================================================================
        const timeout = endpoint.offerPreparedInitialization(11, '22222222-2222-4222-8222-222222222222', 'data', 1)!;
        const timedOut = await timeout.acknowledged;
        const disconnect = endpoint.offerPreparedInitialization(11, '33333333-3333-4333-8333-333333333333', 'data', 1000)!;
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-disconnected', from: first }) });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(timedOut).toBe(false);
        expect(await disconnect.acknowledged).toBe(false);
        endpoint.stop();
    });
    it('accepts an originating selection only for the same authenticated opening request', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket: any = { readyState: 1, send: () => {}, close: () => {} };
        const origin = 'overlay-11111111-1111-4111-8111-111111111111', other = 'overlay-22222222-2222-4222-8222-222222222222';
        const requestId = '33333333-3333-4333-8333-333333333333';
        let choice!: Promise<string | undefined>;
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async (_type, _payload, _to, _id, originChoice) => { choice = originChoice!; });
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-command', from: origin, data: { id: requestId, type: 'edit-layout', to: 'entropia-flow-client', payload: { id: 'target', requestId } } }) });
        await Promise.resolve(); await Promise.resolve();
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-origin-definition-choice', from: other, data: { requestId, choice: 'wrong' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-origin-definition-choice', from: origin, data: { requestId, choice: 123 } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-origin-definition-choice', from: origin, data: { requestId, choice: 'selected' } }) });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await choice).toBe('selected');
        endpoint.stop();
    });
    it('abandons the originating read when its overlay disconnects', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket: any = { readyState: 1, send: () => {}, close: () => {} };
        const id = '11111111-1111-4111-8111-111111111111', from = `overlay-${id}`;
        let choice!: Promise<string | undefined>;
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async (_type, _payload, _to, _id, originChoice) => { choice = originChoice!; });
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-command', from, data: { id, type: 'edit-layout', to: 'entropia-flow-client', payload: { id: 'target', requestId: id } } }) });
        await Promise.resolve(); await Promise.resolve();
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-disconnected', from }) });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await choice).toBeUndefined();
        endpoint.stop();
    });
    it('reuses unchanged snapshot serialization and refreshes it for every actual publication', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let serializations = 0;
        const entry = { value: 'first', toJSON() { serializations++; return this.value; } };
        const snapshot = { layouts: {}, entry };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => { throw new Error('offline'); }, () => ({ sequence: 0, snapshot }), async () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        const first = endpoint.publish(1, snapshot);
        const repeat = endpoint.publish(2, snapshot, undefined, true);
        entry.value = 'changed';
        const changed = endpoint.publish(3, snapshot);
        const changedRepeat = endpoint.publish(4, snapshot, undefined, true);
        const replacement = endpoint.publish(5, { ...snapshot, entry: 'replacement' }, undefined, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(serializations).toBe(2);
        expect([first, repeat, changed, changedRepeat, replacement].map(item => JSON.parse(item.serializedSnapshot))).toEqual([
            { layouts: {}, entry: 'first', __directEpoch: endpoint.epochId, __directSequence: 1 },
            { layouts: {}, entry: 'first', __directEpoch: endpoint.epochId, __directSequence: 2 },
            { layouts: {}, entry: 'changed', __directEpoch: endpoint.epochId, __directSequence: 3 },
            { layouts: {}, entry: 'changed', __directEpoch: endpoint.epochId, __directSequence: 4 },
            { layouts: {}, entry: 'replacement', __directEpoch: endpoint.epochId, __directSequence: 5 },
        ]);
    });
    it('serializes a continuous snapshot once for direct delivery and recovery storage', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], values = new Map<string, string>();
        let serializations = 0;
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const snapshot = { layouts: {}, marker: { toJSON: () => { serializations++; return 'current'; } } };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot }), async () => {});
        const storage = new WindowDataPublisher(async (key, value) => { values.set(key, value); });
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { subscriptionId: '11111111-1111-4111-8111-111111111111' } }) });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        serializations = 0; sent.length = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        publishContinuousStream(1, snapshot, endpoint, storage, () => {});
        for (let i = 0; i < 10; i++) await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(serializations).toBe(1);
        expect(sent.find(message => message.type === 'stream-snapshot').data.snapshot).toEqual(JSON.parse(values.get('stream')!));
        expect(values.get('streamVer')).toBe('1');
        endpoint.stop();
    });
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
    it('acknowledges an independent Definition request while another window action is blocked', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], events: string[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        let release!: () => void, started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const actionStarted = new Promise<void>(resolve => { started = resolve; });
        const queue = new WindowDispatchQueue();
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 1, snapshot: { layouts: {} } }),
            (type, payload, to) => dispatchDirectWindowCommand(queue, type, to, payload, async () => {
                events.push(type);
                if (type === 'hunter-item-action-request') { started(); await gate; }
            }));
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        const actionId = '11111111-1111-4111-8111-111111111111', openId = '22222222-2222-4222-8222-222222222222';
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-command', from: `overlay-${actionId}`, data: { id: actionId, type: 'hunter-item-action-request', payload: {}, to: 'entropia-flow-client' } }) });
        await actionStarted;
        const open = JSON.stringify({ type: 'overlay-command', from: `overlay-${openId}`, data: { id: openId, type: 'edit-layout', payload: { id: 'target', requestId: openId }, to: 'entropia-flow-client' } });
        socket.onmessage({ data: open }); socket.onmessage({ data: open });
        for (let i = 0; i < 12; i++) await Promise.resolve();
        const beforeRelease = sent.filter(message => message.type === 'overlay-command-result').map(message => message.data.id);
        release(); for (let i = 0; i < 12; i++) await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['hunter-item-action-request', 'edit-layout']);
        expect(beforeRelease).toEqual([openId, openId]);
        expect(sent.filter(message => message.type === 'overlay-command-result').map(message => message.data.id)).toContain(actionId);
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
    it('wakes only the prepared overlay mapped to the requested process', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        const first = 'overlay-11111111-1111-4111-8111-111111111111', second = 'overlay-22222222-2222-4222-8222-222222222222';
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: first, data: { pid: '11' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: second, data: { pid: '22' } }) });
        // ============================================================================
        // ACT
        // ============================================================================
        endpoint.wakeOverlayStorageFor(11);
        endpoint.wakeOverlayStorageFor(33);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.filter(message => message.type === 'overlay-storage-wake')).toEqual([{ type: 'overlay-storage-wake', to: first, data: {} }]);
        endpoint.stop();
    });
    it('accepts a prepared Definition choice only from the requested ready window', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [], first = 'overlay-11111111-1111-4111-8111-111111111111', other = 'overlay-22222222-2222-4222-8222-222222222222';
        const token = '33333333-3333-4333-8333-333333333333';
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: first, data: { pid: '11' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: other, data: { pid: '22' } }) });
        (endpoint as any).subscribers.add(first);
        let settled = false;
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = endpoint.requestPreparedDefinitionChoice(11, token, 1000)!.then(value => { settled = true; return value; });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-definition-choice', from: other, data: { token, choice: 'wrong' } }) });
        await Promise.resolve();
        const ignored = settled;
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-definition-choice', from: first, data: { token, choice: 'custom-definition' } }) });
        const result = await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ignored).toBe(false);
        expect(result).toBe('custom-definition');
        expect(sent.filter(message => message.type === 'overlay-definition-choice-request')).toEqual([{ type: 'overlay-definition-choice-request', to: first, data: { token } }]);
        endpoint.stop();
    });
    it('falls back when the prepared settings reader disconnects', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const from = 'overlay-11111111-1111-4111-8111-111111111111', token = '33333333-3333-4333-8333-333333333333';
        const socket: any = { readyState: 1, send: () => {}, close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from, data: { pid: '11' } }) });
        (endpoint as any).subscribers.add(from);
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = endpoint.requestPreparedDefinitionChoice(11, token, 1000)!;
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-disconnected', from }) });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await pending).toBeUndefined();
        endpoint.stop();
    });
    it('sends committed initialization only to the ready matching process', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const socket: any = { readyState: 1, send: (value: string) => sent.push(JSON.parse(value)), close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence: 0, snapshot: {} }), async () => {});
        const first = 'overlay-11111111-1111-4111-8111-111111111111', second = 'overlay-22222222-2222-4222-8222-222222222222';
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: first, data: { pid: '11' } }) });
        socket.onmessage({ data: JSON.stringify({ type: 'overlay-save-pid', from: second, data: { pid: '22' } }) });
        (endpoint as any).subscribers.add(first);
        // ============================================================================
        // ACT
        // ============================================================================
        endpoint.sendPreparedInitialization(11, '{"layoutId":"definition"}');
        endpoint.sendPreparedInitialization(22, 'not ready');
        endpoint.sendPreparedInitialization(33, 'not mapped');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.filter(message => message.type === 'overlay-initialization')).toEqual([{ type: 'overlay-initialization', to: first, data: { value: '{"layoutId":"definition"}' } }]);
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

    it('delivers a subscription without reading an already confirmed identification', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const launch = '11111111-1111-4111-8111-111111111111';
        const key = compactIdentificationKey('message-1794810000000-0000000001-123', 1, 42, launch), events: string[] = [];
        const duplicate = new DuplicateStoredMessages();
        let release!: () => void, delivered!: () => void;
        const blockedRead = new Promise<void>(resolve => { release = resolve; });
        const snapshotDelivered = new Promise<void>(resolve => { delivered = resolve; });
        const poll = new WindowMessagePoll(() => drainStoredWindowMessages([key], async () => { events.push('read'); await blockedRead; return 'identify'; },
            async () => { events.push('remove'); }, async () => { events.push('dispatch'); }, undefined,
            (candidate, remove) => confirmedIdentificationKey(candidate, (pid, id) => pid === 42 && id === launch) && duplicate.discard(candidate, remove)));
        const socket: any = { readyState: 1, send: (value: string) => { if (JSON.parse(value).type === 'stream-snapshot') { events.push('snapshot'); delivered(); } }, close: () => {} };
        const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket,
            () => ({ sequence: 1, snapshot: { layouts: { definition: {} } } }), async () => {}, () => poll.request());
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { subscriptionId: '33333333-3333-4333-8333-333333333333' } }) });
        for (let i = 0; i < 20 && !events.includes('snapshot'); i++) await Promise.resolve();
        const completedWithoutRead = events.includes('snapshot');
        release(); await snapshotDelivered;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(completedWithoutRead).toBe(true);
        expect(events).not.toContain('read');
        expect(events).not.toContain('dispatch');
        expect(events).toContain('remove');
        endpoint.stop();
    });

    for (const slowStep of ['list', 'read'] as const) {
        it(`reproduces a subscription waiting for a slow storage ${slowStep}`, async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const events: string[] = [], sent: any[] = [];
            let release!: () => void, started!: () => void, delivered!: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });
            const storageStarted = new Promise<void>(resolve => { started = resolve; });
            const snapshotDelivered = new Promise<void>(resolve => { delivered = resolve; });
            const waitForStorage = async (step: string) => { events.push(`${step}:start`); if (step === slowStep) { started(); await gate; } events.push(`${step}:end`); };
            const poll = new WindowMessagePoll(async () => {
                await waitForStorage('list');
                await drainStoredWindowMessages(['message'], async key => { await waitForStorage('read'); return key; },
                    async () => { events.push('remove'); }, async () => { events.push('dispatch'); });
            });
            const socket: any = { readyState: 1, send: (value: string) => { const message = JSON.parse(value); sent.push(message); if (message.type === 'stream-snapshot') { events.push('snapshot'); delivered(); } }, close: () => {} };
            const snapshot = { layouts: { definition: {} }, layoutData: { definition: { targetId: 'crafter-copy' } } };
            const endpoint = new DirectRelayMain(async () => ({ port: 1234, token: 'secret' }), () => socket,
                () => ({ sequence: 1, snapshot }), async () => {}, () => poll.request());
            endpoint.start(); await Promise.resolve(); await Promise.resolve();
            socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
            const periodic = poll.periodic();
            await storageStarted;

            // ============================================================================
            // ACT
            // ============================================================================
            const id = 'overlay-11111111-1111-4111-8111-111111111111';
            socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: id, data: { subscriptionId: '33333333-3333-4333-8333-333333333333' } }) });
            for (let i = 0; i < 10; i++) await Promise.resolve();
            const beforeRelease = sent.filter(message => message.type === 'stream-snapshot');
            release();
            await periodic;
            await snapshotDelivered;

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeRelease).toHaveLength(0);
            expect(events.filter(event => event === 'list:start')).toHaveLength(2);
            expect(events.lastIndexOf('dispatch')).toBeLessThan(events.indexOf('snapshot'));
            expect(sent.filter(message => message.type === 'stream-snapshot')).toEqual([expect.objectContaining({ to: id, data: expect.objectContaining({ sequence: 1, snapshot: expect.objectContaining(snapshot) }) })]);
            endpoint.stop();
        });
    }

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
    let safeWritten = '';
    (globalThis as any).Neutralino = { os: { getPath: async () => 'C:\\Documents' }, filesystem: {
        createDirectory: async () => {}, writeFile: async (_path: string, data: string) => { written = data; },
    } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await saveRefinedFailure('value', new TypeError('secret value 123'), { phase: 'direct-send', reason: 'delivery-failed', outcome: 'unknown', requestId: '00000000-0000-4000-8000-000000000000', elapsedMs: 123 });
        const privateWritten = written;
        await saveRefinedFailure('markup', new Error('The direct command outcome is unknown.'));
        safeWritten = written;
        written = privateWritten;
        (globalThis as any).Neutralino.filesystem.writeFile = async () => { throw new Error('disk'); };
        const failure = await saveRefinedFailure('markup', new Error('secret'));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toContain('refined-calculator.json');
        expect(JSON.parse(written)).toMatchObject({ stage: 'value', category: 'type' });
        expect(JSON.parse(written)).toMatchObject({ phase: 'direct-send', reason: 'delivery-failed', outcome: 'unknown', requestId: '00000000-0000-4000-8000-000000000000', elapsedMs: 123 });
        expect(written).not.toContain('secret');
        expect(JSON.parse(written).exceptionMessage).toBe('[redacted]');
        expect(JSON.parse(safeWritten).exceptionMessage).toBe('The direct command outcome is unknown.');
        expect(failure).toBe('Diagnostic could not be saved.');
    } finally { (globalThis as any).Neutralino = previous; }
});
