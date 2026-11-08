export const overlayIdentity = (existing: unknown, create: () => string): string => typeof existing === 'string' && existing.trim() ? existing : create();
export interface RestorableOverlay { time: number; layoutId: string }
export type OverlaySnapshot<T> = { state: 'clean'; windows: T[] } | { state: 'running'; windows: T[] };
export const overlayClosedKey = (pid: string) => `overlay-closed-${pid}`;
export function validOverlayGeometry(x: number, y: number, width: number, height: number): boolean {
    return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;
}

export interface OverlayGeometry {
    x: number;
    y: number;
    width: number;
    height: number;
    userSize?: { width: number; height: number };
    layoutZoom?: number;
}

/** Stable per-layout key within Neutralino's 50-character key limit. */
export async function rememberedOverlayGeometryKey(layoutId: string): Promise<string> {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(layoutId));
    return `overlay-remembered-${Array.from(new Uint8Array(bytes).slice(0, 15), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

export interface RememberedOverlayGeometry {
    geometry: OverlayGeometry;
    snapshotId: string;
}

/** Stage backend state before publishing the geometry and its matching snapshot ID. */
export async function publishRememberedOverlayGeometry(
    geometry: OverlayGeometry,
    snapshotId: string,
    stage: (snapshotId: string) => Promise<void>,
    publish: (record: RememberedOverlayGeometry) => Promise<void>,
): Promise<void> {
    if (!validOverlayGeometry(geometry.x, geometry.y, geometry.width, geometry.height)) throw new Error('The overlay position or size is invalid.');
    if (!/^[a-f0-9-]{36}$/.test(snapshotId)) throw new Error('Invalid remembered overlay snapshot.');
    await stage(snapshotId);
    await publish({ geometry, snapshotId });
}

/** An open copy supplies size, while the chooser supplies its own position. */
export function chooseOverlayGeometry(
    chooser: { x: number; y: number },
    open: OverlayGeometry | undefined,
    remembered: OverlayGeometry | undefined,
): { source: 'open' | 'remembered'; geometry: OverlayGeometry } | undefined {
    const source = open ?? remembered;
    if (!source) return undefined;
    const position = open ? chooser : source;
    if (!validOverlayGeometry(position.x, position.y, source.width, source.height)) return undefined;
    return {
        source: open ? 'open' : 'remembered',
        geometry: { ...source, x: position.x, y: position.y, userSize: source.userSize && { ...source.userSize } },
    };
}

/** Serialize close persistence in the main client, including after a failed save. */
export class SerializedOverlayCloses {
    private pending: Promise<void> = Promise.resolve();
    run<T>(operation: () => Promise<T>): Promise<T> {
        const result = this.pending.then(operation);
        this.pending = result.then(() => {}, () => {});
        return result;
    }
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

export const MINIMIZED_OVERLAY_SIZE = 28;

/** Save the outgoing group before closing it and restoring the incoming group. */
export async function switchRoleOverlays<T>(previous: string, next: string, groups: Record<string, T[]>, api: {
    snapshot(): Promise<T[]>; persist(): Promise<void>; close(rows: T[]): Promise<void>;
    activate(): Promise<void>; open(rows: T[]): Promise<void>;
}): Promise<void> {
    if (previous === next) return;
    const outgoing = await api.snapshot();
    groups[previous] = outgoing;
    await api.persist();
    await api.close(outgoing);
    await api.activate();
    await api.open(groups[next] ?? []);
}

/** Snapshot only outgoing windows that confirmed a save; ignore confirmed dead processes. */
export async function snapshotRoleOverlays<T extends { restorePid?: string }>(chooserPid: string, api: {
    read(): Promise<T[]>; save(pids: string[]): Promise<string[]>; isAlive(pid: string): Promise<boolean>; discard(row: T): Promise<void>;
}): Promise<T[]> {
    const initial = (await api.read()).filter(row => row.restorePid && row.restorePid !== chooserPid);
    const pids = initial.map(row => row.restorePid!);
    const timedOut = await api.save(pids);
    const alive = await Promise.all(timedOut.map(pid => api.isAlive(pid)));
    if (alive.some(Boolean)) throw new Error('Some overlays could not save their position. Please try again.');
    await Promise.all(initial.filter(row => timedOut.includes(row.restorePid!)).map(row => api.discard(row)));
    const included = new Set(pids.filter(pid => !timedOut.includes(pid)));
    return (await api.read()).filter(row => !!row.restorePid && included.has(row.restorePid));
}

/** A clean shutdown is authoritative; interrupted sessions recover only recent records. */
export function selectRestoredWindows<T extends RestorableOverlay>(records: T[], snapshot: OverlaySnapshot<T> | undefined, now: number): T[] {
    const valid = (windows: T[]) => windows.filter(item => item && typeof item.layoutId === 'string' && Number.isFinite(item.time));
    if (snapshot?.state === 'clean' && Array.isArray(snapshot.windows)) return valid(snapshot.windows);
    return valid(records).filter(item => item.time <= now && now - item.time <= 60000).sort((a, b) => a.time - b.time);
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
