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
    constructor(private readonly getPort: () => Promise<number>, private readonly connect: (url: string) => WakeSocket) {}

    async notify(): Promise<void> {
        this.pending = true;
        if (!this.socket && !this.connecting) {
            this.connecting = (async () => {
                const port = await this.getPort();
                const socket = this.connect(`ws://127.0.0.1:${port}`);
                this.socket = socket;
                socket.onopen = () => this.flush();
                socket.onclose = () => { if (this.socket === socket) this.socket = undefined; };
                socket.onerror = () => { if (this.socket === socket) this.socket = undefined; };
            })();
            try { await this.connecting; } finally { this.connecting = undefined; }
        } else if (this.connecting) await this.connecting;
        this.flush();
    }

    private flush(): void {
        if (!this.pending || !this.socket || this.socket.readyState !== 1) return;
        try {
            this.socket.send(JSON.stringify({ type: 'window-messages-ready', from: 'overlay-window', to: 'entropia-flow-client', data: null }));
            this.pending = false;
        } catch { /* Polling remains available if the relay connection fails. */ }
    }
}

export { WindowWake };
