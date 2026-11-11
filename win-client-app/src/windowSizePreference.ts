export type ViewportSize = { width: number; height: number };

/** Use launch geometry as the initial viewport for a reflow layout. */
export function initialReflowViewport(mode: string | undefined, saved: ViewportSize | undefined, opening: ViewportSize | undefined): ViewportSize | undefined {
    return mode === 'reflow' && !saved && opening && validSize(opening) ? { ...opening } : undefined;
}

export class WindowSizePreference {
    private lastViewport?: ViewportSize;
    private userSize?: ViewportSize;

    recordProgrammatic(size: ViewportSize): void { this.lastViewport = { ...size }; }
    observe(size: ViewportSize): void {
        if (!this.lastViewport || !validSize(size)) return;
        if (size.width !== this.lastViewport.width || size.height !== this.lastViewport.height) this.userSize = { ...size };
        this.lastViewport = { ...size };
    }
    restore(size?: ViewportSize): void { this.userSize = size && validSize(size) ? { ...size } : undefined; this.lastViewport = undefined; }
    saved(): ViewportSize | undefined { return this.userSize && { ...this.userSize }; }
    constrain(size: ViewportSize): void { if (this.userSize && validSize(size)) this.userSize = { ...size }; }
    target(content: ViewportSize, minimized: boolean): ViewportSize { return !minimized && this.userSize ? { ...this.userSize } : content; }
}
function validSize(size: ViewportSize): boolean { return Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0; }
