/** Windows overlays have no native resize frame: the page detects the press and the relay sizes the window. */
export interface ResizeChannel {
    open(signal: AbortSignal): Promise<void>;
    request(action: string, data?: Record<string, unknown>): Promise<unknown>;
    close(): void;
}

export const RESIZE_EDGE = 6;

/** The edges under the pointer as a combination of n, s, w and e. */
export function edgesAt(x: number, y: number, width: number, height: number, edge = RESIZE_EDGE): string {
    return (y < edge ? 'n' : y >= height - edge ? 's' : '') + (x < edge ? 'w' : x >= width - edge ? 'e' : '');
}

export function edgeCursor(edges: string): string {
    if (!edges) return '';
    return edges.length === 1 ? `${edges}-resize` : edges === 'nw' || edges === 'se' ? 'nwse-resize' : 'nesw-resize';
}

/** A second press on the same edge soon after the first; there is no native frame to report it. */
export class EdgeDoubleClick {
    private last?: { edges: string; time: number; x: number; y: number };

    press(edges: string, time: number, x: number, y: number): boolean {
        const last = this.last;
        const double = !!last && last.edges === edges && time - last.time <= 500 && Math.abs(x - last.x) <= 4 && Math.abs(y - last.y) <= 4;
        this.last = double ? undefined : { edges, time, x, y };
        return double;
    }
}

export class WindowsResizeGesture {
    private active = false;
    private channel?: ResizeChannel;

    constructor(
        private readonly createChannel: () => ResizeChannel,
        private readonly changed: (active: boolean) => void,
        private readonly windowHandle: () => Promise<number>,
    ) {}

    start(edges: string, lockAspect: boolean): void {
        if (this.active) return;
        this.active = true;
        this.changed(true);
        void this.drag(edges, lockAspect).catch(error => console.warn('Could not resize the overlay', error)).finally(() => {
            this.active = false;
            this.changed(false);
        });
    }

    /** The relay replies once the button is released. */
    private async drag(edges: string, lockAspect: boolean): Promise<void> {
        try {
            if (!this.channel) {
                const channel = this.createChannel();
                await channel.open(new AbortController().signal);
                this.channel = channel;
            }
            await this.channel.request('window-resize-drag', { window: await this.windowHandle(), edges, lockAspect });
        } catch (error) {
            this.channel?.close();
            this.channel = undefined;
            throw error;
        }
    }
}
