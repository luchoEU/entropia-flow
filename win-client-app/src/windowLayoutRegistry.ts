/** Tracks active layouts across restored and newly opened overlay windows. */
class WindowLayoutRegistry {
    private readonly layouts: Record<number, string> = {};
    private readonly overlayIds: Record<number, string> = {};
    private readonly focused: Record<number, number> = {};
    private readonly opened: Record<number, number> = {};
    private sequence = 0;
    constructor(private readonly send: (ids: string[]) => void, private readonly sendOverlays: (items: { overlayId: string; layoutId: string }[]) => void = () => {}) {}
    publish(): void {
        this.send(Array.from(new Set(Object.values(this.layouts))));
        this.sendOverlays(Object.keys(this.layouts).map(Number).filter(pid => this.overlayIds[pid] && !this.layouts[pid].startsWith('entropiaflow.client.')).map(pid => ({ overlayId: this.overlayIds[pid], layoutId: this.layouts[pid] })));
    }
    set(pid: number, layoutId: string, overlayId?: string): void { if (this.opened[pid] === undefined) this.opened[pid] = ++this.sequence; this.layouts[pid] = layoutId; if (overlayId) this.overlayIds[pid] = overlayId; else delete this.overlayIds[pid]; this.publish(); }
    restore(pid: number, data?: { layoutId: string; overlayId?: string }): void { if (data?.layoutId) this.set(pid, data.layoutId, data.overlayId); }
    markFocused(pid: number): void { this.focused[pid] = ++this.sequence; }
    find(layoutId: string, preferred?: number): number | undefined {
        if (preferred !== undefined && this.layouts[preferred] === layoutId) return preferred;
        return Object.keys(this.layouts).map(Number).filter(pid => this.layouts[pid] === layoutId)
            .sort((a, b) => (this.focused[b] ?? 0) - (this.focused[a] ?? 0))[0];
    }
    overlayFor(pid: number, layoutId: string): string | undefined { return this.layouts[pid] === layoutId ? this.overlayIds[pid] : undefined; }
    mostRecentlyOpened(layoutId: string, excludedPid?: number): { pid: number; overlayId: string } | undefined {
        const pid = Object.keys(this.layouts).map(Number)
            .filter(id => id !== excludedPid && this.layouts[id] === layoutId && !!this.overlayIds[id])
            .sort((a, b) => this.opened[b] - this.opened[a])[0];
        return pid === undefined ? undefined : { pid, overlayId: this.overlayIds[pid] };
    }
    remove(pid: number): void { delete this.layouts[pid]; delete this.overlayIds[pid]; delete this.focused[pid]; delete this.opened[pid]; this.publish(); }
}

export { WindowLayoutRegistry };
