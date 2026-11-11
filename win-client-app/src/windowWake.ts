interface WakeSocket {
    readyState: number;
    send(message: string): void;
    onopen: ((event: any) => any) | null;
    onclose: ((event: any) => any) | null;
    onerror: ((event: any) => any) | null;
}

/** A wake is advisory: storage remains the authoritative, retryable queue. */
class WindowWake {
    private socket?: WakeSocket;
    private connecting?: Promise<void>;
    private pending = false;
    private observers: ((outcome: 'sent' | 'failed') => void)[] = [];
    constructor(private readonly getPort: () => Promise<number>, private readonly connect: (url: string) => WakeSocket) {}

    async notify(observer?: (outcome: 'sent' | 'failed') => void): Promise<void> {
        this.pending = true;
        if (observer) {
            const timeout = setTimeout(() => { const index = this.observers.indexOf(done); if (index >= 0) { this.observers.splice(index, 1); try { observer('failed'); } catch {} } }, 10000);
            const done = (outcome: 'sent' | 'failed') => { clearTimeout(timeout); observer(outcome); };
            this.observers.push(done);
        }
        if (!this.socket && !this.connecting) {
            this.connecting = (async () => {
                const port = await this.getPort();
                const socket = this.connect(`ws://127.0.0.1:${port}`);
                this.socket = socket;
                socket.onopen = () => this.flush();
                socket.onclose = () => { if (this.socket === socket) { this.socket = undefined; this.report('failed'); } };
                socket.onerror = () => { if (this.socket === socket) { this.socket = undefined; this.report('failed'); } };
            })();
            try { await this.connecting; } catch (error) { this.report('failed'); throw error; } finally { this.connecting = undefined; }
        } else if (this.connecting) { try { await this.connecting; } catch (error) { this.report('failed'); throw error; } }
        this.flush();
    }

    private report(outcome: 'sent' | 'failed'): void {
        for (const observer of this.observers.splice(0)) { try { observer(outcome); } catch { /* Optional diagnostics. */ } }
    }

    private flush(): void {
        if (!this.pending || !this.socket || this.socket.readyState !== 1) return;
        try {
            this.socket.send(JSON.stringify({ type: 'window-messages-ready', from: 'overlay-window', to: 'entropia-flow-client', data: null }));
            this.pending = false; this.report('sent');
        } catch { this.report('failed'); /* Polling remains available if the relay connection fails. */ }
    }
}

export { WindowWake };
