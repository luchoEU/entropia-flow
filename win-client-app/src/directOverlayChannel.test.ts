import { describe, expect, it } from 'bun:test';
import { DirectOverlayChannel, visibilityRegionsOverlap } from './directOverlayChannel';
import { setItemActionTimingSink } from '../../chrome-extension/src/stream/itemActionTiming';

class FakeSocket {
    readyState = 1;
    sent: any[] = [];
    onopen: ((event: any) => void) | null = null;
    onmessage: ((event: any) => void) | null = null;
    onclose: ((event: any) => void) | null = null;
    onerror: ((event: any) => void) | null = null;
    send(value: string) { this.sent.push(JSON.parse(value)); }
    close() { this.readyState = 3; this.onclose?.({}); }
    receive(value: object) { this.onmessage?.({ data: JSON.stringify(value) }); }
    receiveRaw(value: string) { this.onmessage?.({ data: value }); }
}

describe('direct overlay channel', () => {
    it('advances on compact repeats and requests a full snapshot after a gap', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), snapshots: unknown[] = [];
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, value => snapshots.push(value), () => 'subscription');
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-subscription' });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: 'subscription', epoch: 'epoch', sequence: 1, snapshot: { value: 1 } } });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'stream-repeat', from: 'main', data: { epoch: 'epoch', sequence: 2 } });
        const beforeGap = socket.sent.filter(message => message.type === 'stream-subscribe').length;
        socket.receive({ type: 'stream-repeat', from: 'main', data: { epoch: 'epoch', sequence: 4 } });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: 'subscription', epoch: 'epoch', sequence: 4, snapshot: { value: 2 } } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        const subscriptions = socket.sent.filter(message => message.type === 'stream-subscribe');
        expect(subscriptions[0].data.compactRepeats).toBe(true);
        expect(subscriptions.length).toBe(beforeGap + 1);
        expect(snapshots).toEqual([{ value: 1 }, { value: 2 }]);
        channel.stop();
    });
    it('subscribes as prepared until activation and resubscribes as active', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'prepared');
        channel.markPrepared();
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-prepared' });
        for (let i = 0; i < 5; i++) await Promise.resolve();
        const initial = socket.sent.find(message => message.type === 'stream-subscribe');
        // ============================================================================
        // ACT
        // ============================================================================
        channel.activatePrepared();
        socket.receive({ type: 'main-available', from: 'main', data: {} });
        for (let i = 0; i < 5; i++) await Promise.resolve();
        const subscriptions = socket.sent.filter(message => message.type === 'stream-subscribe');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial.data.prepared).toBe(true);
        expect(socket.sent.some(message => message.type === 'overlay-activated' && message.to === 'main')).toBe(true);
        expect(subscriptions.at(-1).data.prepared).toBeUndefined();
        channel.stop();
    });
    it('accepts initialization offers and settlements only from authenticated main', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), events: unknown[] = [], token = '33333333-3333-4333-8333-333333333333';
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'offer');
        channel.onInitializationOffer((id, value, sentAt) => events.push(['offer', id, value, sentAt]));
        channel.onInitializationSettled(id => events.push(['settled', id]));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-offer' });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'overlay-initialization-offer', from: 'other', data: { token, value: 'data' } });
        socket.receive({ type: 'overlay-initialization-offer', from: 'main', data: { token: 'invalid', value: 'data' } });
        socket.receive({ type: 'overlay-initialization-offer', from: 'main', data: { token, value: 'data', sentAt: 123 } });
        socket.receive({ type: 'overlay-initialization-settled', from: 'other', data: { token } });
        socket.receive({ type: 'overlay-initialization-settled', from: 'main', data: { token } });
        channel.acknowledgeInitialization(token);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual([['offer', token, 'data', 123], ['settled', token]]);
        expect(socket.sent.at(-1)).toEqual({ type: 'overlay-initialization-ack', to: 'main', data: { token } });
        channel.stop();
    });
    it('skips parsing a large consecutive repeat but parses a full snapshot after a gap', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), snapshots: any[] = [];
        const id = '11111111-1111-4111-8111-111111111111', epoch = '22222222-2222-4222-8222-222222222222';
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, value => snapshots.push(value), () => id);
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: `overlay-${id}` });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: id, epoch, sequence: 1, snapshot: { value: 'initial' } } });
        const frame = (sequence: number, value: string) => JSON.stringify({ type: 'stream-snapshot', from: 'main', targets: [`overlay-${id}`], data: { epoch, sequence, unchanged: true, snapshot: { value, padding: 'x'.repeat(100000) } } });
        const repeat = frame(2, 'initial'), gap = frame(4, 'updated');
        const parse = JSON.parse, parsedLengths: number[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        JSON.parse = ((text: string, reviver?: any) => { parsedLengths.push(text.length); return parse(text, reviver); }) as typeof JSON.parse;
        try { socket.receiveRaw(repeat); socket.receiveRaw(gap); } finally { JSON.parse = parse; channel.stop(); }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(parsedLengths.filter(length => length > 100000)).toEqual([gap.length]);
        expect(snapshots.map(value => value.value)).toEqual(['initial', 'updated']);
    });
    it('accepts consecutive repeated snapshots without re-rendering and recovers a missed update', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), snapshots: unknown[] = [];
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, value => snapshots.push(value), () => 'subscription');
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-subscription' });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: 'subscription', epoch: 'epoch', sequence: 1, snapshot: { value: 1 } } });
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { epoch: 'epoch', sequence: 2, unchanged: true, snapshot: { value: 1 } } });
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { epoch: 'epoch', sequence: 4, unchanged: true, snapshot: { value: 2 } } });
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { epoch: 'epoch', sequence: 5, unchanged: true, snapshot: { value: 2 } } });
        channel.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(snapshots).toEqual([{ value: 1 }, { value: 2 }]);
    });
    it('sends a Definition request after authentication while its stream subscription is pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), commandId = '11111111-1111-4111-8111-111111111111';
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => commandId);
        const payload = { id: 'crafter', requestId: '22222222-2222-4222-8222-222222222222' };
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: `overlay-${commandId}` });
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = channel.sendIndependentDefinition(payload);
        const command = socket.sent.find(item => item.type === 'overlay-command');
        socket.receive({ type: 'overlay-command-result', from: 'main', data: { id: commandId, ok: true } });
        await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(channel.ready).toBe(false);
        expect(command).toEqual({ type: 'overlay-command', to: 'main', data: { id: commandId, type: 'edit-layout', payload, to: 'entropia-flow-client' } });
        channel.stop();
    });
    it('sends a comparison after authentication while its stream subscription is pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket();
        const commandId = '11111111-1111-4111-8111-111111111111';
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => commandId);
        const payload = { id: 'hunt', requestId: '22222222-2222-4222-8222-222222222222' };
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: `overlay-${commandId}` });
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = channel.sendIndependentComparison(payload);
        const command = socket.sent.find(item => item.type === 'overlay-command');
        socket.receive({ type: 'overlay-command-result', from: 'main', data: { id: commandId, ok: true } });
        await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(channel.ready).toBe(false);
        expect(command).toEqual({ type: 'overlay-command', to: 'main', data: { id: commandId, type: 'open-layout-diff', payload, to: 'entropia-flow-client' } });
        channel.stop();
    });
    it('delivers direct save requests only from the authenticated main endpoint', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'save');
        const requests: unknown[] = [];
        channel.onSaveRequest((token, pids) => requests.push({ token, pids }));
        const launchId = '22222222-2222-4222-8222-222222222222';
        channel.bindSavePid('11', launchId);
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-save' });
        const token = '11111111-1111-4111-8111-111111111111';
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'overlay-save-request', from: 'other', data: { token, pids: ['11'] } });
        socket.receive({ type: 'overlay-save-request', from: 'main', data: { token, pids: ['11'] } });
        channel.acknowledgeSave(token, '11');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(requests).toEqual([{ token, pids: ['11'] }]);
        expect(socket.sent).toContainEqual({ type: 'overlay-save-pid', to: 'main', data: { pid: '11', launchId } });
        expect(socket.sent.at(-1)).toEqual({ type: 'overlay-save-ack', to: 'main', data: { token, pid: '11' } });
        channel.stop();
    });
    it('wakes storage request handling only for authenticated main messages', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'wake');
        let wakes = 0;
        channel.onStorageWake(() => { wakes++; });
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-wake' });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'overlay-storage-wake', from: 'other' });
        socket.receive({ type: 'overlay-storage-wake', from: 'main' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(wakes).toBe(1);
        channel.stop();
    });
    it('reads the Definition choice only for a valid request from main', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), requests: string[] = [], token = '33333333-3333-4333-8333-333333333333';
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'choice');
        channel.onDefinitionChoiceRequest(value => requests.push(value));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-choice' });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'overlay-definition-choice-request', from: 'other', data: { token } });
        socket.receive({ type: 'overlay-definition-choice-request', from: 'main', data: { token: 'bad' } });
        socket.receive({ type: 'overlay-definition-choice-request', from: 'main', data: { token } });
        channel.respondDefinitionChoice(token, 'custom-definition');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(requests).toEqual([token]);
        expect(socket.sent.at(-1)).toEqual({ type: 'overlay-definition-choice', to: 'main', data: { token, choice: 'custom-definition' } });
        channel.stop();
    });
    it('accepts committed initialization only from authenticated main', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), accepted: string[] = [];
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'init');
        channel.onInitialization(value => accepted.push(value));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'overlay-initialization', from: 'main', data: { value: 'before authentication' } });
        socket.receive({ type: 'authenticated', clientId: 'overlay-init' });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'overlay-initialization', from: 'other', data: { value: 'wrong sender' } });
        socket.receive({ type: 'overlay-initialization', from: 'main', data: { value: 123 } });
        socket.receive({ type: 'overlay-initialization', from: 'main', data: { value: 'committed' } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(accepted).toEqual(['committed']);
        channel.stop();
    });
    it('hides the scanner only when a guarded region overlaps it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const old = (globalThis as any).Neutralino;
        let visible = true, hides = 0;
        (globalThis as any).Neutralino = { window: { isVisible: async () => visible, getPosition: async () => ({ x: 10, y: 20 }), getSize: async () => ({ width: 30, height: 30 }), hide: async () => { visible = false; hides++; }, show: async () => { visible = true; } } };
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'guard');
        const tick = () => new Promise(resolve => setTimeout(resolve, 0));
        try {
            channel.start(); await tick(); socket.onopen?.({}); socket.receive({ type: 'authenticated', clientId: 'overlay-guard' });
            // ============================================================================
            // ACT
            // ============================================================================
            socket.receive({ from: 'relay', type: 'visibility-guard', data: { id: 'a', region: { left: 40, top: 20, right: 45, bottom: 25 } } }); await tick();
            const outsideVisible = visible;
            socket.receive({ from: 'relay', type: 'visibility-restore', data: { id: 'a' } }); await tick();
            socket.receive({ from: 'relay', type: 'visibility-guard', data: { id: 'a', region: { left: 39, top: 20, right: 45, bottom: 25 } } }); await tick();
            const insideHidden = !visible;
            socket.receive({ from: 'relay', type: 'visibility-restore', data: { id: 'a' } }); await tick();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(outsideVisible && insideHidden && visible).toBe(true);
            expect(hides).toBe(1);
            expect(socket.sent.filter(item => item.type === 'visibility-ack').length).toBe(4);
        } finally { channel.stop(); (globalThis as any).Neutralino = old; }
    });

    it('keeps the scanner hidden across consecutive guards and restores it after a pause', async () => {
        // ARRANGE
        const old = (globalThis as any).Neutralino;
        let visible = true, hides = 0, shows = 0;
        (globalThis as any).Neutralino = { window: { isVisible: async () => visible, getPosition: async () => ({ x: 10, y: 20 }), getSize: async () => ({ width: 30, height: 30 }), hide: async () => { visible = false; hides++; }, show: async () => { visible = true; shows++; } } };
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'batch');
        const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
        try {
            channel.start(); await wait(0); socket.onopen?.({}); socket.receive({ type: 'authenticated', clientId: 'overlay-batch' });
            const guard = () => socket.receive({ from: 'relay', type: 'visibility-guard', data: { id: 'a', region: { left: 10, top: 20, right: 30, bottom: 40 } } });
            const release = () => socket.receive({ from: 'relay', type: 'visibility-guard-release', data: { id: 'a' } });
            // ACT
            guard(); await wait(0); release(); await wait(20);
            const hiddenAfterRelease = !visible;
            guard(); await wait(0); release(); await wait(250);
            // ASSERT
            expect(hiddenAfterRelease).toBe(true);
            expect(visible).toBe(true);
            expect(hides).toBe(1);
            expect(shows).toBe(1);
            expect(socket.sent.filter(item => item.type === 'visibility-ack').map(item => item.data.phase)).toEqual(['guard', 'guard-release', 'guard', 'guard-release']);
        } finally { channel.stop(); (globalThis as any).Neutralino = old; }
    });

    it('restores a scanner immediately on disconnect while release is pending', async () => {
        // ARRANGE
        const old = (globalThis as any).Neutralino;
        let visible = true;
        (globalThis as any).Neutralino = { window: { isVisible: async () => visible, getPosition: async () => ({ x: 0, y: 0 }), getSize: async () => ({ width: 20, height: 20 }), hide: async () => { visible = false; }, show: async () => { visible = true; } } };
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'disconnect-pending');
        const tick = () => new Promise(resolve => setTimeout(resolve, 0));
        try {
            channel.start(); await tick(); socket.onopen?.({}); socket.receive({ type: 'authenticated', clientId: 'overlay-disconnect-pending' });
            socket.receive({ from: 'relay', type: 'visibility-guard', data: { id: 'a', region: { left: 0, top: 0, right: 10, bottom: 10 } } }); await tick();
            socket.receive({ from: 'relay', type: 'visibility-guard-release', data: { id: 'a' } }); await tick();
            // ACT
            const hidden = !visible;
            socket.close(); await tick();
            // ASSERT
            expect(hidden).toBe(true);
            expect(visible).toBe(true);
        } finally { channel.stop(); (globalThis as any).Neutralino = old; }
    });

    it('rejects a guarded action when overlay bounds are unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const old = (globalThis as any).Neutralino;
        (globalThis as any).Neutralino = { window: { isVisible: async () => true, getPosition: async () => { throw new Error('unavailable'); } } };
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'guard-failure');
        const tick = () => new Promise(resolve => setTimeout(resolve, 0));
        try {
            channel.start(); await tick(); socket.onopen?.({}); socket.receive({ type: 'authenticated', clientId: 'overlay-guard-failure' });
            // ============================================================================
            // ACT
            // ============================================================================
            socket.receive({ from: 'relay', type: 'visibility-guard', data: { id: 'a', region: { left: 1, top: 2, right: 3, bottom: 4 } } }); await tick();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(socket.sent.find(item => item.type === 'visibility-ack')?.data).toEqual({ id: 'a', phase: 'guard', ok: false });
        } finally { channel.stop(); (globalThis as any).Neutralino = old; }
    });

    it('renews a hidden overlay lease and restores it if renewal stops', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const old = (globalThis as any).Neutralino;
        let visible = true;
        (globalThis as any).Neutralino = { window: { isVisible: async () => visible, hide: async () => { visible = false; }, show: async () => { visible = true; } } };
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'lease', async () => {}, async () => '', 150);
        const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
        try {
            channel.start(); await wait(0); socket.onopen?.({}); socket.receive({ type: 'authenticated', clientId: 'overlay-lease' });
            // ============================================================================
            // ACT
            // ============================================================================
            socket.receive({ from: 'relay', type: 'visibility-hide', data: { id: 'a' } }); await wait(90);
            socket.receive({ from: 'relay', type: 'visibility-renew', data: { id: 'a' } }); await wait(90);
            const held = socket.readyState === 1 && !visible;
            await wait(90);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(held).toBe(true);
            expect(socket.readyState).toBe(3);
            expect(visible).toBe(true);
        } finally { channel.stop(); (globalThis as any).Neutralino = old; }
    });
    it('detects overlap without treating touching edges as covered', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const overlay = { left: 10, top: 20, right: 40, bottom: 50 };
        // ============================================================================
        // ACT
        // ============================================================================
        const overlap = visibilityRegionsOverlap(overlay, { left: 39, top: 49, right: 41, bottom: 51 });
        const touching = visibilityRegionsOverlap(overlay, { left: 40, top: 20, right: 41, bottom: 21 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(overlap).toBe(true);
        expect(touching).toBe(false);
    });
    it('retains a safe connection failure across retries without exposing credentials', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const channel = new DirectOverlayChannel(async () => { throw new Error('secret-token'); }, () => new FakeSocket() as unknown as WebSocket, () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        channel.start(); await Promise.resolve(); await Promise.resolve();
        const diagnostic = channel.connectionDiagnostic;
        channel.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(diagnostic).toEqual({ step: 'credentials', failure: 'credentials-unavailable' });
        expect(JSON.stringify(diagnostic)).not.toContain('secret-token');
    });

    it('hides on relay request and restores only windows that were visible, including on disconnect', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const old = (globalThis as any).Neutralino;
        let visible = true, shows = 0;
        (globalThis as any).Neutralino = { window: { isVisible: async () => visible, hide: async () => { visible = false; }, show: async () => { visible = true; shows++; } } };
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => 'one');
        const tick = () => new Promise(resolve => setTimeout(resolve, 0));
        try {
            channel.start(); await tick(); socket.onopen?.({}); socket.receive({ type: 'authenticated', clientId: 'overlay-one' });
            // ============================================================================
            // ACT
            // ============================================================================
            socket.receive({ from: 'relay', type: 'visibility-hide', data: { id: 'a' } }); await tick();
            const hidden = !visible;
            socket.receive({ from: 'relay', type: 'visibility-restore', data: { id: 'a' } }); await tick();
            const restored = visible;
            visible = false;
            socket.receive({ from: 'relay', type: 'visibility-hide', data: { id: 'b' } }); await tick();
            socket.receive({ from: 'relay', type: 'visibility-restore', data: { id: 'b' } }); await tick();
            const stayedHidden = !visible;
            visible = true;
            socket.receive({ from: 'relay', type: 'visibility-hide', data: { id: 'c' } }); await tick();
            socket.close(); await tick();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(hidden && restored && stayedHidden && visible).toBe(true);
            expect(shows).toBe(2);
            expect(socket.sent.filter(item => item.type === 'visibility-ack').length).toBe(5);
        } finally { channel.stop(); (globalThis as any).Neutralino = old; }
    });

    it('authenticates, subscribes, and applies only ordered full snapshots', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), snapshots: unknown[] = [];
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, value => snapshots.push(value), () => 'one');
        // ============================================================================
        // ACT
        // ============================================================================
        channel.start(); await Promise.resolve(); await Promise.resolve();
        socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-one' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { epoch: 'a', sequence: 4, snapshot: { value: 'before barrier' } } });
        socket.receive({ type: 'stream-snapshot', from: 'other', data: { subscriptionId: 'one', epoch: 'a', sequence: 3, snapshot: { value: 'fake' } } });
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: 'one', epoch: 'a', sequence: 3, snapshot: { value: 3 } } });
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: 'one', epoch: 'a', sequence: 2, snapshot: { value: 2 } } });
        const ready = channel.ready;
        channel.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(socket.sent[0]).toEqual({ type: 'auth', token: 'private', clientId: 'overlay-one' });
        expect(socket.sent[1]).toEqual({ type: 'visibility-register', to: 'relay' });
        expect(socket.sent[2]).toEqual({ type: 'stream-subscribe', to: 'main', data: { subscriptionId: 'one', compactRepeats: true } });
        expect(ready).toBe(true);
        expect(snapshots).toEqual([{ value: 3 }]);
    });

    it('never falls back after a sent command has an unknown outcome', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(); let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id), undefined, async () => 'a');
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 3, snapshot: {} } });
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = channel.send('change-state', { value: 'x' }, 'chrome-extension')!;
        socket.close();
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toThrow('outcome is unknown');
        await expect(channel.send('change-state', {}, 'chrome-extension')!).rejects.toThrow('unknown outcome');
        expect(await channel.acceptsStorageSnapshot('4', { __directEpoch: 'old', __directSequence: 4 })).toBe(false);
        expect(await channel.acceptsStorageSnapshot('3', { __directEpoch: 'a', __directSequence: 3 })).toBe(true);
        channel.stop();
    });

    it('resolves commands only from a matching authenticated main acknowledgement', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(); let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 1, snapshot: {} } });
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = channel.send('change-state', {}, 'chrome-extension')!;
        socket.receive({ type: 'overlay-command-result', from: 'other', data: { id: '3', ok: true } });
        socket.receive({ type: 'overlay-command-result', from: 'main', data: { id: '3', ok: true } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).resolves.toBeUndefined();
        expect(socket.sent[3]).toMatchObject({ type: 'overlay-command', to: 'main', data: { id: '3', type: 'change-state' } });
        channel.stop();
    });

    it('requires resynchronization when the backend reports an unknown outcome', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(); let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 1, snapshot: {} } });
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = channel.send('change-state', {}, 'chrome-extension')!;
        socket.receive({ type: 'overlay-command-result', from: 'main', data: { id: '3', ok: false, unknown: true, error: 'The command outcome is unknown.' } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toThrow('outcome is unknown');
        await expect(channel.send('change-state', {}, 'chrome-extension')!).rejects.toThrow('unknown outcome');
        channel.stop();
    });

    it('resynchronizes on reconnect when the latest sequence has not changed', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = new FakeSocket(), second = new FakeSocket(), sockets = [first, second], snapshots: unknown[] = [];
        let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => sockets.shift() as unknown as WebSocket, value => snapshots.push(value), () => String(++id));
        channel.start(); await Promise.resolve(); await Promise.resolve(); first.onopen?.({});
        first.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        first.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 7, snapshot: { value: 7 } } });
        // ============================================================================
        // ACT
        // ============================================================================
        channel.stop(); channel.start(); await Promise.resolve(); await Promise.resolve(); second.onopen?.({});
        second.receive({ type: 'authenticated', clientId: 'overlay-3' }); await Promise.resolve();
        second.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '4', epoch: 'a', sequence: 7, snapshot: { value: 7 } } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(channel.ready).toBe(true);
        expect(snapshots).toEqual([{ value: 7 }, { value: 7 }]);
        channel.stop();
    });

    it('reconnects past recovery waiters without replaying the uncertain command', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = new FakeSocket(), second = new FakeSocket(), sockets = [first, second];
        let id = 0, fenceCalls = 0;
        const never = new Promise<void>(() => {});
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => sockets.shift() as unknown as WebSocket,
            () => {}, () => String(++id), () => ++fenceCalls === 1 ? Promise.resolve() : never);
        channel.start(); await Promise.resolve(); await Promise.resolve(); first.onopen?.({});
        first.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        first.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 1, snapshot: {} } });
        const original = channel.send('change-state', { value: 'first' }, 'chrome-extension')!;
        first.close();
        await expect(original).rejects.toThrow('outcome is unknown');
        const waiting = channel.waitForRecovery();

        // ============================================================================
        // ACT
        // ============================================================================
        channel.stop();
        await expect(waiting).rejects.toThrow('recovery');
        channel.start(); await Promise.resolve(); await Promise.resolve(); second.onopen?.({});
        second.receive({ type: 'authenticated', clientId: 'overlay-4' }); await Promise.resolve();
        const subscription = second.sent.find(message => message.type === 'stream-subscribe');
        const recovered = channel.waitForRecovery();
        second.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: subscription?.data.subscriptionId, epoch: 'a', sequence: 1, snapshot: {} } });

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(recovered).resolves.toBeUndefined();
        expect(channel.ready).toBe(true);
        expect(fenceCalls).toBe(1);
        expect(second.sent.filter(message => message.type === 'overlay-command')).toEqual([]);
        channel.stop();
    });

    it('ignores credentials from a stopped connection attempt', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: (value: { port: number; token: string }) => void;
        const pending = new Promise<{ port: number; token: string }>(resolve => { release = resolve; });
        let calls = 0, connections = 0;
        const socket = new FakeSocket();
        const channel = new DirectOverlayChannel(() => ++calls === 1 ? pending : Promise.resolve({ port: 16522, token: 'new' }), () => { connections++; return socket as unknown as WebSocket; }, () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        channel.start(); channel.stop(); channel.start();
        await Promise.resolve(); await Promise.resolve();
        release({ port: 16522, token: 'old' });
        await Promise.resolve(); await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(connections).toBe(1);
        channel.stop();
    });

    it('requires a fresh subscription before accepting a new stream epoch', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), snapshots: unknown[] = []; let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, value => snapshots.push(value), () => String(++id));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 1, snapshot: { value: 'a' } } });
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { epoch: 'b', sequence: 1, snapshot: { value: 'unverified' } } });
        const readyBeforeBarrier = channel.ready;
        await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '3', epoch: 'b', sequence: 2, snapshot: { value: 'b' } } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readyBeforeBarrier).toBe(false);
        expect(snapshots).toEqual([{ value: 'a' }, { value: 'b' }]);
        expect(channel.ready).toBe(true);
        channel.stop();
    });

    it('records receipt only for the requested editor without exposing the item', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(), events: string[] = []; let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id));
        const timing = { id: '11111111-1111-4111-8111-111111111111', origin: '22222222-2222-4222-8222-222222222222', startedAt: Date.now() };
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 1, snapshot: {} } });
        setItemActionTimingSink(value => events.push(value));
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const sent = channel.send('change-state', { overlayId: 'x', key: { ownedEditField: 'row:private item' }, timing }, 'chrome-extension')!;
            socket.receive({ type: 'overlay-command-result', from: 'main', data: { id: '3', ok: true } });
            await sent;
            socket.receive({ type: 'stream-snapshot', from: 'main', data: { epoch: 'a', sequence: 2, snapshot: { layoutData: { 'overlay:x': { ownedView: { rows: [{ base: 'other', markupEditing: true }] } } } } } });
            socket.receive({ type: 'direct-update-timing', from: 'relay', data: { id: timing.id, receivedAt: 10, forwardedAt: 11, decodeMs: 1, encodeMs: 2, enqueueMs: 3, bytes: 400 } });
            const beforeMatching = events.length;
            socket.receive({ type: 'stream-snapshot', from: 'main', diagnostics: { id: timing.id }, data: { epoch: 'a', sequence: 3, snapshot: { layoutData: { 'overlay:x': { ownedView: { rows: [{ base: 'private item', markupEditing: true }] } } } } } });
            socket.receive({ type: 'direct-update-timing', from: 'relay', data: { id: timing.id, receivedAt: 10, forwardedAt: 11, decodeMs: 1, encodeMs: 2, enqueueMs: 3, bytes: 400 } });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeMatching).toBe(1);
            expect(events.filter(value => value.startsWith('Item action timing:')).map(value => JSON.parse(value.replace('Item action timing: ', '')).stage)).toEqual(['direct-send', 'direct-receipt']);
            expect(events.filter(value => value.startsWith('Direct update timing:')).map(value => JSON.parse(value.replace('Direct update timing: ', '')).stage)).toEqual(['message-parse', 'message-match']);
            expect(events.find(value => value.startsWith('Direct relay timing:'))).toContain('"bytes":400');
            expect(events.join(' ')).not.toContain('private item');
        } finally { setItemActionTimingSink(); channel.stop(); }
    });

    it('fails pending commands and resubscribes when the main connection is replaced', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(); let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 1, snapshot: {} } });
        const command = channel.send('change-state', {}, 'chrome-extension')!;
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'main-disconnected', from: 'main', data: null });
        const blocked = channel.send('change-state', {}, 'chrome-extension')!;
        socket.receive({ type: 'main-available', from: 'main', data: null }); await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(command).rejects.toThrow('unknown');
        await expect(blocked).rejects.toThrow('unknown');
        expect(socket.sent.at(-1)).toEqual({ type: 'stream-subscribe', to: 'main', data: { subscriptionId: '4', compactRepeats: true } });
        expect(channel.ready).toBe(false);
        channel.stop();
    });

    it('returns to storage when the authenticated main declares direct transport unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(); let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        const transition = channel.waitForTransition();
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'direct-unavailable', from: 'main', data: null });
        await transition;
        const canFallback = channel.send('change-state', {}, 'chrome-extension') === undefined;
        socket.receive({ type: 'main-available', from: 'main', data: null }); await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(canFallback).toBe(true);
        expect(channel.ready).toBe(false);
        expect(channel.transitioning).toBe(true);
        expect(socket.sent.at(-1)).toEqual({ type: 'stream-subscribe', to: 'main', data: { subscriptionId: '3', compactRepeats: true } });
        channel.stop();
    });

    it('preserves an unknown outcome when direct transport becomes unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(); let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 1, snapshot: {} } });
        const sent = channel.send('change-state', {}, 'chrome-extension')!;
        // ============================================================================
        // ACT
        // ============================================================================
        socket.receive({ type: 'direct-unavailable', from: 'main', data: null });
        const next = channel.send('change-state', {}, 'chrome-extension')!;
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(sent).rejects.toThrow('unknown');
        await expect(next).rejects.toThrow('unknown outcome');
        channel.stop();
    });

    it('accepts only the current authority epoch and a matching stored version after main restarts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(); let id = 0, authority = 'old';
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id), undefined, async () => authority);
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'old', sequence: 10, snapshot: {} } });
        socket.close(); authority = 'new';
        // ============================================================================
        // ACT
        // ============================================================================
        const stale = await channel.acceptsStorageSnapshot('11', { __directEpoch: 'old', __directSequence: 11 });
        const mismatchedVersion = await channel.acceptsStorageSnapshot('1', { __directEpoch: 'new', __directSequence: 2 });
        const current = await channel.acceptsStorageSnapshot('2', { __directEpoch: 'new', __directSequence: 2 });
        authority = 'old';
        const retired = await channel.acceptsStorageSnapshot('12', { __directEpoch: 'old', __directSequence: 12 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect({ stale, mismatchedVersion, current, retired }).toEqual({ stale: false, mismatchedVersion: false, current: true, retired: false });
        channel.stop();
    });

    it('discards an in-flight storage read if a direct snapshot arrives first', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const socket = new FakeSocket(); let id = 0, release!: (value: string) => void;
        const authority = new Promise<string>(resolve => { release = resolve; });
        const channel = new DirectOverlayChannel(async () => ({ port: 16522, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id), undefined, () => authority);
        // ============================================================================
        // ACT
        // ============================================================================
        const storage = channel.acceptsStorageSnapshot('1', { __directEpoch: 'a', __directSequence: 1 });
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 2, snapshot: {} } });
        release('a');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await storage).toBe(false);
        channel.stop();
    });
});

describe('comparison after an uncertain command', () => {
    async function arrange() {
        const socket = new FakeSocket(); let id = 0;
        const channel = new DirectOverlayChannel(async () => ({ port: 1, token: 'private' }), () => socket as unknown as WebSocket, () => {}, () => String(++id));
        channel.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen?.({});
        socket.receive({ type: 'authenticated', clientId: 'overlay-1' }); await Promise.resolve();
        socket.receive({ type: 'stream-snapshot', from: 'main', data: { subscriptionId: '2', epoch: 'a', sequence: 1, snapshot: {} } });
        const earlier = channel.send('change-state', {}, 'chrome-extension')!;
        socket.receive({ type: 'main-disconnected', from: 'main' });
        await earlier.catch(() => {});
        return { socket, channel };
    }
    it('reproduces an unknown outcome for the earlier command', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { channel } = await arrange();
        // ============================================================================
        // ACT
        // ============================================================================
        const unknown = channel.outcomeUnknown;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(unknown).toBe(true);
        channel.stop();
    });
    it('sends a comparison without resolving or repeating the earlier command', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { socket, channel } = await arrange();
        // ============================================================================
        // ACT
        // ============================================================================
        const comparison = channel.sendIndependentComparison({ id: 'hunt', requestId: 'request' })!;
        const sent = socket.sent.filter(item => item.type === 'overlay-command');
        socket.receive({ type: 'overlay-command-result', from: 'main', data: { id: '4', ok: true } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(comparison).resolves.toBeUndefined();
        expect(sent.map(item => item.data.type)).toEqual(['change-state', 'open-layout-diff']);
        expect(channel.outcomeUnknown).toBe(true);
        await expect(channel.send('change-state', {}, 'chrome-extension')!).rejects.toThrow('unknown outcome');
        channel.stop();
    });
    it('allows a new comparison to use storage while disconnected', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { socket, channel } = await arrange();
        socket.close();
        // ============================================================================
        // ACT
        // ============================================================================
        const comparison = channel.sendIndependentComparison({ id: 'hunt', requestId: 'request' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(comparison).toBeUndefined();
        expect(channel.outcomeUnknown).toBe(true);
        channel.stop();
    });
});
