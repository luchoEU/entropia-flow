import type { SettingsData } from './data';

/** Track whether actual stream data is ready, independently of unrelated settings updates. */
class StreamAvailability {
    waiting = true;
    private standalone: boolean | undefined;
    private settings: SettingsData = {};

    setMode(standalone: boolean): void {
        this.standalone = standalone;
        this.applyConnectionStatus();
    }

    onSettings(settings: SettingsData): void {
        this.settings = settings;
        this.applyConnectionStatus();
    }

    private applyConnectionStatus(): void {
        const ws = this.settings.ws;
        if (this.standalone !== false || !ws) return;
        if (ws.extensionStatus === 'Disconnected' || ws.clientStatus === 'Disconnected' ||
            ws.clientStatus.startsWith('Error') || ws.clientStatus.startsWith('Restarting relay')) this.waiting = true;
    }

    onStream(payload: unknown): void {
        if (!payload || typeof payload !== 'object' || Object.keys(payload).length === 0) {
            this.waiting = true;
            return;
        }
        const layouts = (payload as { layouts?: unknown }).layouts;
        if (layouts && typeof layouts === 'object' && !Array.isArray(layouts)) this.waiting = false;
    }
}

/** Describe the actual source of an unavailable stream without inventing a connection. */
function waitingPresentation(standalone: boolean, uri?: string, error?: string): { message: string; uri: string | undefined } {
    if (standalone) return { message: error || 'Starting standalone stream…', uri: undefined };
    return { message: uri ? 'Waiting for connection...' : 'Loading...', uri };
}

/** Apply the most recent render request after any in-progress render completes. */
class LatestRenderQueue<T> {
    private pending: { value: T } | undefined;
    private active: Promise<void> | undefined;
    constructor(private readonly render: (value: T) => Promise<void>) {}

    request(value: T): Promise<void> {
        this.pending = { value };
        if (!this.active) this.active = this.drain();
        return this.active;
    }

    private async drain(): Promise<void> {
        try {
            while (this.pending) {
                const { value } = this.pending;
                this.pending = undefined;
                await this.render(value);
            }
        } finally {
            this.active = undefined;
        }
    }
}
export { StreamAvailability, LatestRenderQueue, waitingPresentation };
