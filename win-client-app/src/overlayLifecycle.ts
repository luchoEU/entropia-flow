export const overlayIdentity = (existing: unknown, create: () => string): string => typeof existing === 'string' && existing.trim() ? existing : create();
export interface RestorableOverlay { time: number; layoutId: string }
export type OverlaySnapshot<T> = { state: 'clean'; windows: T[] } | { state: 'running'; windows: T[] };
export const overlayClosedKey = (pid: string) => `overlay-closed-${pid}`;
export function validOverlayGeometry(x: number, y: number, width: number, height: number): boolean {
    return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;
}
export function excludeClosed<T extends { restorePid?: string }>(windows: T[], keys: string[]): T[] {
    const closed = new Set(keys.filter(key => key.startsWith('overlay-closed-')).map(key => key.slice('overlay-closed-'.length)));
    return windows.filter(item => !item.restorePid || !closed.has(item.restorePid));
}

/** A clean shutdown is authoritative; interrupted sessions recover only recent records. */
export function selectRestoredWindows<T extends RestorableOverlay>(records: T[], snapshot: OverlaySnapshot<T> | undefined, now: number): T[] {
    const valid = (windows: T[]) => windows.filter(item => item && typeof item.layoutId === 'string' && Number.isFinite(item.time));
    if (snapshot?.state === 'clean' && Array.isArray(snapshot.windows)) return valid(snapshot.windows).slice(-5);
    return valid(records).filter(item => item.time <= now && now - item.time <= 60000).sort((a, b) => a.time - b.time).slice(-5);
}

/** Serialize window persistence and prevent writes after close begins. */
export class OverlayWrites {
    private pending: Promise<void> = Promise.resolve();
    private closing = false;
    constructor(private readonly write: () => Promise<void>, private readonly remove: () => Promise<void>, private readonly markClosed: () => Promise<void> = async () => {}) {}
    save(): Promise<void> {
        if (this.closing) return Promise.resolve();
        const result = this.pending.then(() => this.write());
        this.pending = result.catch(() => {});
        return result;
    }
    async close(remove: boolean): Promise<void> {
        if (this.closing) return;
        this.closing = true;
        try {
            if (remove) await this.markClosed();
            await this.pending;
            if (remove) await this.remove();
        } catch (error) { this.closing = false; throw error; }
    }
}
