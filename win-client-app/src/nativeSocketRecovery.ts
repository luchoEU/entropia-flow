/** Remember only stream failures that happened while native IPC was unavailable. */
export class NativeStreamRecovery {
    private interrupted = false;
    private restart = false;
    disconnected(): void { this.interrupted = true; }
    failed(): void { if (this.interrupted) this.restart = true; }
    reconnected(): boolean { const restart = this.restart; this.restart = false; this.interrupted = false; return restart; }
}

/** Keep the main window's Neutralino API usable after an unexpected socket close. */
export class RecoverableNativeSocket extends EventTarget {
    private socket?: WebSocket;
    private opened = false;
    private stopped = false;
    private timer?: ReturnType<typeof setTimeout>;
    private delay = 250;
    private readonly pending = new Set<string>();

    constructor(
        private readonly connect: () => WebSocket,
        private readonly schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout> = (callback, delay) => setTimeout(callback, delay),
        private readonly cancel: (timer: ReturnType<typeof setTimeout>) => void = timer => clearTimeout(timer),
        private readonly onDisconnect: () => void = () => {},
        private readonly onReconnect: () => void = () => {},
    ) { super(); this.open(); }

    // Once first connected, keep the Neutralino library from silently queuing
    // requests during reconnection: send() instead rejects each unsent request.
    get readyState(): number { return this.stopped ? 3 : this.opened ? 1 : this.socket?.readyState ?? 0; }

    send(data: string): void {
        let id: string | undefined;
        const match = /^\s*\{\s*"id"\s*:\s*"([^"]+)"/.exec(data);
        if (match) id = match[1];
        else try { const message = JSON.parse(data); if (typeof message.id === 'string') id = message.id; } catch { /* The native API sends JSON requests. */ }
        const socket = this.socket;
        if (!socket || socket.readyState !== 1 || this.stopped) {
            if (id) queueMicrotask(() => this.reject(id!, 'NE_CL_NATIVE_OFFLINE'));
            return;
        }
        if (id) this.pending.add(id);
        try { socket.send(data); }
        catch {
            try { socket.close(); } catch { /* Recovery must not depend on a close event. */ }
            this.disconnected(socket);
        }
    }

    close(): void {
        this.stopped = true;
        if (this.timer !== undefined) this.cancel(this.timer);
        this.timer = undefined;
        const socket = this.socket; this.socket = undefined;
        for (const id of this.pending) this.reject(id, 'NE_CL_NATIVE_UNKNOWN');
        this.pending.clear();
        try { socket?.close(); } catch { /* Already closed. */ }
    }

    private reject(id: string, code: string): void {
        const message = code === 'NE_CL_NATIVE_OFFLINE' ? 'Native client is reconnecting; the request was not sent.' : 'Native connection closed; the request outcome is unknown.';
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id, data: { error: { code, message } } }) }));
    }

    private open(): void {
        if (this.stopped) return;
        let socket: WebSocket;
        try { socket = this.connect(); } catch { this.retry(); return; }
        this.socket = socket;
        socket.addEventListener('open', () => {
            if (this.socket !== socket || this.stopped) return;
            this.delay = 250;
            if (!this.opened) { this.opened = true; this.dispatchEvent(new Event('open')); }
            else try { this.onReconnect(); } catch { /* Connection recovery must continue. */ }
        });
        socket.addEventListener('message', event => {
            if (this.socket !== socket || this.stopped) return;
            const data = (event as MessageEvent).data;
            if (typeof data === 'string') {
                // Neutralino responses normally put id first or last. Avoid
                // parsing a large storage value twice just to retire its ID.
                const match = /^\s*\{\s*"id"\s*:\s*"([^"]+)"/.exec(data) ?? /,\s*"id"\s*:\s*"([^"]+)"\s*}\s*$/.exec(data);
                if (match) this.pending.delete(match[1]);
                else try { const message = JSON.parse(data); if (typeof message.id === 'string') this.pending.delete(message.id); } catch { /* The library handles malformed messages. */ }
            }
            this.dispatchEvent(new MessageEvent('message', { data }));
        });
        socket.addEventListener('close', () => this.disconnected(socket));
        // Some implementations do not deliver close after an error. Retire
        // this connection immediately and ignore any later close event.
        socket.addEventListener('error', () => {
            this.disconnected(socket);
            try { socket.close(); } catch { /* Already closed. */ }
        });
    }

    private disconnected(socket: WebSocket): void {
        if (this.socket !== socket || this.stopped) return;
        this.socket = undefined;
        if (this.opened) try { this.onDisconnect(); } catch { /* Reject requests even if a listener fails. */ }
        for (const id of this.pending) this.reject(id, 'NE_CL_NATIVE_UNKNOWN');
        this.pending.clear();
        if (this.opened) this.dispatchEvent(new Event('close'));
        this.retry();
    }

    private retry(): void {
        if (this.stopped || this.timer !== undefined) return;
        const delay = this.delay; this.delay = Math.min(this.delay * 2, 5000);
        this.timer = this.schedule(() => { this.timer = undefined; this.open(); }, delay);
    }
}

/** Wrap only the per-process native API socket, never the relay sockets. */
export function installNativeSocketRecovery(target: typeof globalThis, port: number | string, onDisconnect?: () => void, onReconnect?: () => void): void {
    const NativeWebSocket = target.WebSocket;
    const expectedPort = String(port);
    target.WebSocket = new Proxy(NativeWebSocket, {
        construct(original, args, newTarget) {
            const address = typeof args[0] === 'string' ? args[0] : String(args[0]);
            let native = false;
            try { const url = new URL(address); native = url.protocol === 'ws:' && url.hostname === '127.0.0.1' && url.port === expectedPort && url.searchParams.has('connectToken'); } catch { /* Let the original constructor validate other URLs. */ }
            if (!native) return Reflect.construct(original, args, newTarget);
            return new RecoverableNativeSocket(() => Reflect.construct(original, args, original), undefined, undefined, onDisconnect, onReconnect);
        },
    }) as typeof WebSocket;
}
