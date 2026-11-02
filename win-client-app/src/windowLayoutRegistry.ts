/** Tracks active layouts across restored and newly opened overlay windows. */
class WindowLayoutRegistry {
    private readonly layouts: Record<number, string> = {};
    private readonly focused: Record<number, number> = {};
    private sequence = 0;
    constructor(private readonly send: (ids: string[]) => void) {}
    publish(): void { this.send(Array.from(new Set(Object.values(this.layouts)))); }
    set(pid: number, layoutId: string): void { this.layouts[pid] = layoutId; this.publish(); }
    restore(pid: number, data?: { layoutId: string }): void { if (data?.layoutId) this.set(pid, data.layoutId); }
    markFocused(pid: number): void { this.focused[pid] = ++this.sequence; }
    find(layoutId: string, preferred?: number): number | undefined {
        if (preferred !== undefined && this.layouts[preferred] === layoutId) return preferred;
        return Object.keys(this.layouts).map(Number).filter(pid => this.layouts[pid] === layoutId)
            .sort((a, b) => (this.focused[b] ?? 0) - (this.focused[a] ?? 0))[0];
    }
    remove(pid: number): void { delete this.layouts[pid]; delete this.focused[pid]; this.publish(); }
}

export { WindowLayoutRegistry };
