/** Tracks active layouts across restored and newly opened overlay windows. */
class WindowLayoutRegistry {
    private readonly layouts: Record<number, string> = {};
    constructor(private readonly send: (ids: string[]) => void) {}
    publish(): void { this.send(Array.from(new Set(Object.values(this.layouts)))); }
    set(pid: number, layoutId: string): void { this.layouts[pid] = layoutId; this.publish(); }
    restore(pid: number, data?: { layoutId: string }): void { if (data?.layoutId) this.set(pid, data.layoutId); }
    remove(pid: number): void { delete this.layouts[pid]; this.publish(); }
}

export { WindowLayoutRegistry };
