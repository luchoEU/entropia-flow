import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { installNativeSocketRecovery, NativeStreamRecovery, RecoverableNativeSocket } from './nativeSocketRecovery';
import { WindowMessagePoll } from './directOverlayCommands';

class FakeSocket extends EventTarget {
    readyState = 0;
    sent: string[] = [];
    send(data: string) { this.sent.push(data); }
    close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
    open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
    receive(data: string) { this.dispatchEvent(new MessageEvent('message', { data })); }
}

describe('native API connection recovery', () => {
    it('retries an initial native socket error even if no close event follows', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sockets: FakeSocket[] = [], timers: Array<() => void> = [];
        const socket = new RecoverableNativeSocket(() => { const native = new FakeSocket(); sockets.push(native); return native as unknown as WebSocket; }, callback => { timers.push(callback); return 1 as any; }, () => {});
        sockets[0].close = () => {};
        let opens = 0;
        socket.addEventListener('open', () => opens++);
        // ============================================================================
        // ACT
        // ============================================================================
        sockets[0].dispatchEvent(new Event('error'));
        if (timers.length) { timers.shift()!(); sockets[1].open(); }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sockets).toHaveLength(2);
        expect(opens).toBe(1);
        socket.close();
    });
    it('restarts only a stream that failed during the interruption', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const recovery = new NativeStreamRecovery();
        // ============================================================================
        // ACT
        // ============================================================================
        recovery.disconnected();
        const healthy = recovery.reconnected();
        recovery.failed();
        const unrelated = recovery.reconnected();
        recovery.disconnected(); recovery.failed();
        const interrupted = recovery.reconnected();
        const repeated = recovery.reconnected();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([healthy, unrelated, interrupted, repeated]).toEqual([false, false, true, false]);
    });
    it('marks interruption before rejecting calls and reports the later reconnection', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sockets: FakeSocket[] = [], timers: Array<() => void> = [], events: string[] = [];
        const socket = new RecoverableNativeSocket(() => { const native = new FakeSocket(); sockets.push(native); return native as unknown as WebSocket; }, callback => { timers.push(callback); return 1 as any; }, () => {}, () => events.push('disconnected'), () => events.push('reconnected'));
        socket.addEventListener('message', () => events.push('rejected'));
        sockets[0].open(); socket.send(JSON.stringify({ id: 'request' }));
        // ============================================================================
        // ACT
        // ============================================================================
        sockets[0].close(); timers.shift()!(); sockets[1].open();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['disconnected', 'rejected', 'reconnected']);
    });
    it('recovers the bundled Neutralino client after its native socket closes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sockets: FakeSocket[] = [];
        class Native extends FakeSocket {
            static OPEN = 1;
            constructor(_url: string) { super(); sockets.push(this); }
        }
        const target = Object.assign(new EventTarget(), {
            WebSocket: Native, NL_PORT: 12345, NL_TOKEN: 'synthetic.token', NL_GINJECTED: true,
            NL_ARGS: [], NL_CMETHODS: [], NL_EXTENABLED: false, location: { hostname: '127.0.0.1' },
            sessionStorage: { setItem() {}, getItem() { return null; } },
            URL, Event, CustomEvent, MessageEvent, crypto, setTimeout, clearTimeout, queueMicrotask,
        }) as any;
        target.window = target;
        installNativeSocketRecovery(target, 12345);
        runInNewContext(readFileSync(new URL('../resources/js/neutralino.js', import.meta.url), 'utf8'), target);
        const sdk = target.Neutralino;
        let ready = 0, dispatched = 0;
        const poll = new WindowMessagePoll(async () => { const keys = await sdk.storage.getKeys(); if (keys.includes('edit-layout')) dispatched++; });
        target.addEventListener('ready', () => ready++);
        sdk.init(); sockets[0].open();
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = sdk.storage.setData('key', 'synthetic');
        const blockedPoll = poll.request().catch((error: any) => error.code);
        await Promise.resolve();
        sockets[0].close();
        const unknown = await pending.catch((error: any) => error.code);
        const pollError = await blockedPoll;
        const offline = await sdk.storage.getKeys().catch((error: any) => error.code);
        await new Promise(resolve => setTimeout(resolve, 300));
        sockets[1].open();
        const recovered = poll.request();
        await Promise.resolve();
        const request = JSON.parse(sockets[1].sent[0]);
        sockets[1].receive(JSON.stringify({ data: { success: true, returnValue: ['edit-layout'] }, id: request.id }));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(unknown).toBe('NE_CL_NATIVE_UNKNOWN');
        expect(pollError).toBe('NE_CL_NATIVE_UNKNOWN');
        expect(offline).toBe('NE_CL_NATIVE_OFFLINE');
        await recovered;
        expect(dispatched).toBe(1);
        expect(ready).toBe(1);
        expect(sockets[1].sent).toHaveLength(1);
    });
    it('allows the bundled client to become ready after an initial socket error', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sockets: FakeSocket[] = [];
        class Native extends FakeSocket {
            static OPEN = 1;
            constructor(_url: string) { super(); sockets.push(this); }
        }
        const target = Object.assign(new EventTarget(), {
            WebSocket: Native, NL_PORT: 12345, NL_TOKEN: 'synthetic.token', NL_GINJECTED: true,
            NL_ARGS: [], NL_CMETHODS: [], NL_EXTENABLED: false, location: { hostname: '127.0.0.1' },
            sessionStorage: { setItem() {}, getItem() { return null; } },
            URL, Event, CustomEvent, MessageEvent, crypto, setTimeout, clearTimeout, queueMicrotask,
        }) as any;
        target.window = target;
        installNativeSocketRecovery(target, 12345);
        runInNewContext(readFileSync(new URL('../resources/js/neutralino.js', import.meta.url), 'utf8'), target);
        let ready = 0;
        target.addEventListener('ready', () => ready++);
        // ============================================================================
        // ACT
        // ============================================================================
        target.Neutralino.init();
        sockets[0].dispatchEvent(new Event('error'));
        await new Promise(resolve => setTimeout(resolve, 300));
        sockets[1].open();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ready).toBe(1);
        expect(sockets).toHaveLength(2);
    });
    it('wraps only the native API socket and leaves relay sockets unchanged', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        class Socket extends FakeSocket { constructor(readonly address: string) { super(); } }
        const target = { WebSocket: Socket } as unknown as typeof globalThis;
        // ============================================================================
        // ACT
        // ============================================================================
        installNativeSocketRecovery(target, 12345);
        const native = new target.WebSocket('ws://127.0.0.1:12345?connectToken=synthetic');
        const relay = new target.WebSocket('ws://127.0.0.1:16522/overlay');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(native).toBeInstanceOf(RecoverableNativeSocket);
        expect(relay).toBeInstanceOf(Socket);
        expect((relay as unknown as Socket).address).toBe('ws://127.0.0.1:16522/overlay');
        native.close();
    });
    it('rejects pending requests after a disconnect and resumes without replaying them', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sockets: FakeSocket[] = [], timers: Array<() => void> = [], messages: any[] = [];
        let opens = 0, closes = 0;
        const socket = new RecoverableNativeSocket(() => { const native = new FakeSocket(); sockets.push(native); return native as unknown as WebSocket; }, callback => { timers.push(callback); return 1 as any; }, () => {});
        socket.addEventListener('open', () => opens++);
        socket.addEventListener('close', () => closes++);
        socket.addEventListener('message', event => messages.push(JSON.parse((event as MessageEvent).data)));
        const first = '11111111-1111-4111-8111-111111111111', pending = '22222222-2222-4222-8222-222222222222', offline = '33333333-3333-4333-8333-333333333333';
        // ============================================================================
        // ACT
        // ============================================================================
        sockets[0].open();
        socket.send(JSON.stringify({ id: first, method: 'storage.getData' }));
        sockets[0].receive(JSON.stringify({ id: first, data: { success: true } }));
        socket.send(JSON.stringify({ id: pending, method: 'storage.setData' }));
        sockets[0].close();
        socket.send(JSON.stringify({ id: offline, method: 'storage.getKeys' }));
        await Promise.resolve();
        timers.shift()!(); sockets[1].open();
        socket.send(JSON.stringify({ id: offline, method: 'storage.getKeys' }));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(opens).toBe(1);
        expect(closes).toBe(1);
        expect(messages[0].id).toBe(first);
        expect(messages.slice(1).map(item => item.id)).toEqual([pending, offline]);
        expect(messages[1].data.error.code).toBe('NE_CL_NATIVE_UNKNOWN');
        expect(messages[2].data.error.code).toBe('NE_CL_NATIVE_OFFLINE');
        expect(sockets[1].sent).toEqual([JSON.stringify({ id: offline, method: 'storage.getKeys' })]);
    });
    it('does not reconnect after an explicit close', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sockets: FakeSocket[] = [], timers: Array<() => void> = [];
        const socket = new RecoverableNativeSocket(() => { const native = new FakeSocket(); sockets.push(native); return native as unknown as WebSocket; }, callback => { timers.push(callback); return 1 as any; }, () => {});
        sockets[0].open();
        // ============================================================================
        // ACT
        // ============================================================================
        socket.close();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(timers).toHaveLength(0);
        expect(socket.readyState).toBe(3);
    });
    it('reconnects if a send throws without producing a close event', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sockets: FakeSocket[] = [], timers: Array<() => void> = [], messages: any[] = [];
        const socket = new RecoverableNativeSocket(() => { const native = new FakeSocket(); sockets.push(native); return native as unknown as WebSocket; }, callback => { timers.push(callback); return 1 as any; }, () => {});
        socket.addEventListener('message', event => messages.push(JSON.parse((event as MessageEvent).data)));
        sockets[0].open();
        sockets[0].send = () => { throw new Error('closed'); };
        sockets[0].close = () => {};
        const id = '11111111-1111-4111-8111-111111111111';
        // ============================================================================
        // ACT
        // ============================================================================
        socket.send(JSON.stringify({ id, method: 'storage.getKeys' }));
        timers.shift()!(); sockets[1].open();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toHaveLength(1);
        expect(messages[0].data.error.code).toBe('NE_CL_NATIVE_UNKNOWN');
        expect(socket.readyState).toBe(1);
    });
});
