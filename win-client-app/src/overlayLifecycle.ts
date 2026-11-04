export const overlayIdentity = (existing: unknown, create: () => string): string => typeof existing === 'string' && existing.trim() ? existing : create();
export interface RestorableOverlay { time: number; layoutId: string }
export type OverlaySnapshot<T> = { state: 'clean'; windows: T[] } | { state: 'running'; windows: T[] };
export const overlayClosedKey = (pid: string) => `overlay-closed-${pid}`;
export function validOverlayGeometry(x: number, y: number, width: number, height: number): boolean {
    return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;
}
export async function restoreOverlayGeometry(geometry: { x: number; y: number; width: number; height: number }, api: { setSize(size: { width: number; height: number }): Promise<unknown>; move(x: number, y: number): Promise<unknown> }): Promise<void> {
    if (!validOverlayGeometry(geometry.x, geometry.y, geometry.width, geometry.height)) return;
    await api.setSize({ width: geometry.width, height: geometry.height });
    await api.move(geometry.x, geometry.y);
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

/** Give each launch its own saved record, regardless of identification order. */
export async function launchRestoredOverlays<T>(windows: T[], open: (window: T) => Promise<void>): Promise<void> {
    await Promise.all(windows.map(window => open(window)));
}

export class PendingOverlayLaunches<T> {
    private readonly pending = new Map<string, T>();
    add(id: string, data: T): void { this.pending.set(id, data); }
    take(id: string): T | undefined { const data = this.pending.get(id); this.pending.delete(id); return data; }
    discard(id: string): void { this.pending.delete(id); }
}

interface SaveStorage {
    read(key: string): Promise<string | undefined>;
    write(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
}
const saveRequestKey = (pid: string) => `overlay-save-${pid}`;

/** Respond only after the window's current geometry has been persisted. */
export async function respondToOverlaySave(pid: string, storage: SaveStorage, save: () => Promise<void>): Promise<void> {
    const key = saveRequestKey(pid);
    const request = await storage.read(key);
    if (!request || request.startsWith('done:')) return;
    await save();
    if (await storage.read(key) === request) await storage.write(key, `done:${request}`);
}

/** Ask live overlays to flush their geometry before the clean-shutdown snapshot. */
export async function requestOverlaySaves(pids: string[], token: string, storage: SaveStorage & { now(): number; sleep(ms: number): Promise<void> }, timeoutMs = 4000): Promise<string[]> {
    const unique = [...new Set(pids.filter(pid => /^\d+$/.test(pid)))];
    await Promise.all(unique.map(pid => storage.write(saveRequestKey(pid), token)));
    const pending = new Set(unique);
    const deadline = storage.now() + timeoutMs;
    try {
        while (pending.size && storage.now() < deadline) {
            await Promise.all([...pending].map(async pid => { if (await storage.read(saveRequestKey(pid)) === `done:${token}`) pending.delete(pid); }));
            if (pending.size) await storage.sleep(50);
        }
        return [...pending];
    } finally {
        await Promise.all(unique.map(pid => storage.remove(saveRequestKey(pid)).catch(() => {})));
    }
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
