type OverlayRequest = { overlayId: string; layoutId: string; initialState?: Record<string, string>; prepared?: boolean };

/** Tracks active layouts across restored and newly opened overlay windows. */
class WindowLayoutRegistry {
    private readonly layouts: Record<number, string> = {};
    private readonly overlayIds: Record<number, string> = {};
    private readonly focused: Record<number, number> = {};
    private readonly opened: Record<number, number> = {};
    private readonly reservations = new Map<string, { layoutId: string; overlayId?: string; initialState?: Record<string, string>; prepared?: boolean }>();
    private sequence = 0;
    constructor(private readonly send: (ids: string[]) => void, private readonly sendOverlays: (items: OverlayRequest[]) => void = () => {}) {}
    private layoutIds(): string[] { return Array.from(new Set([...Object.values(this.layouts), ...[...this.reservations.values()].map(item => item.layoutId)])); }
    publish(): void {
        this.send(this.layoutIds());
        this.sendOverlays([...Object.keys(this.layouts).map(Number).filter(pid => this.overlayIds[pid] && !this.layouts[pid].startsWith('entropiaflow.client.')).map(pid => ({ overlayId: this.overlayIds[pid], layoutId: this.layouts[pid] })), ...[...this.reservations.values()].filter((item): item is OverlayRequest => !!item.overlayId && !item.layoutId.startsWith('entropiaflow.client.'))]);
    }
    reserveMany(items: { launchId: string; layoutId: string; overlayId?: string; initialState?: Record<string, string>; prepared?: boolean }[]): void {
        if (!items.length) return;
        for (const { launchId, layoutId, overlayId, initialState, prepared } of items) this.reservations.set(launchId, { layoutId, overlayId, ...(initialState ? { initialState } : {}), ...(prepared ? { prepared } : {}) });
        this.send(this.layoutIds());
        this.sendOverlays(items.filter((item): item is typeof item & { overlayId: string } => !!item.overlayId && !item.layoutId.startsWith('entropiaflow.client.')).map(({ overlayId, layoutId, initialState, prepared }) => ({ overlayId, layoutId, ...(initialState ? { initialState } : {}), ...(prepared ? { prepared } : {}) })));
    }
    cancelReservation(launchId: string): boolean {
        if (!this.reservations.delete(launchId)) return false;
        this.send(this.layoutIds()); return true;
    }
    hasOverlay(overlayId: string): boolean { return Object.values(this.overlayIds).includes(overlayId) || [...this.reservations.values()].some(item => item.overlayId === overlayId); }
    set(pid: number, layoutId: string, overlayId?: string, initialState?: Record<string, string>): void {
        const changed = this.layouts[pid] !== layoutId || this.overlayIds[pid] !== overlayId;
        if (this.opened[pid] === undefined) this.opened[pid] = ++this.sequence;
        this.layouts[pid] = layoutId;
        // The shown window now stands for what was prepared for it.
        for (const [launchId, item] of this.reservations) if (item.prepared && item.overlayId === overlayId) this.reservations.delete(launchId);
        if (overlayId) this.overlayIds[pid] = overlayId; else delete this.overlayIds[pid];
        if (!changed) return;
        this.send(this.layoutIds());
        if (overlayId && !layoutId.startsWith('entropiaflow.client.')) this.sendOverlays([{ overlayId, layoutId, ...(initialState ? { initialState } : {}) }]);
    }
    restore(pid: number, data?: { layoutId: string; overlayId?: string; initialState?: Record<string, string> }, launchId?: string): void { if (data?.layoutId) { if (launchId) this.reservations.delete(launchId); this.set(pid, data.layoutId, data.overlayId, data.initialState?.definitionFixedTarget === '1' ? data.initialState : undefined); } }
    markFocused(pid: number): void { this.focused[pid] = ++this.sequence; }
    find(layoutId: string, preferred?: number): number | undefined {
        if (preferred !== undefined && this.layouts[preferred] === layoutId) return preferred;
        return Object.keys(this.layouts).map(Number).filter(pid => this.layouts[pid] === layoutId)
            .sort((a, b) => (this.focused[b] ?? 0) - (this.focused[a] ?? 0))[0];
    }
    overlayFor(pid: number, layoutId: string): string | undefined { return this.layouts[pid] === layoutId ? this.overlayIds[pid] : undefined; }
    overlayAt(pid: number): string | undefined { return this.overlayIds[pid]; }
    instances(layoutId: string): { pid: number; overlayId: string }[] {
        return Object.keys(this.layouts).map(Number)
            .filter(pid => this.layouts[pid] === layoutId && !!this.overlayIds[pid])
            .map(pid => ({ pid, overlayId: this.overlayIds[pid] }));
    }
    mostRecentlyOpened(layoutId: string, excludedPid?: number): { pid: number; overlayId: string } | undefined {
        const pid = Object.keys(this.layouts).map(Number)
            .filter(id => id !== excludedPid && this.layouts[id] === layoutId && !!this.overlayIds[id])
            .sort((a, b) => this.opened[b] - this.opened[a])[0];
        return pid === undefined ? undefined : { pid, overlayId: this.overlayIds[pid] };
    }
    remove(pid: number): void { this.removeMany([pid]); }
    removeMany(pids: number[]): void {
        if (!pids.length) return;
        for (const pid of pids) { delete this.layouts[pid]; delete this.overlayIds[pid]; delete this.focused[pid]; delete this.opened[pid]; }
        this.send(this.layoutIds());
    }
}

export { WindowLayoutRegistry };
