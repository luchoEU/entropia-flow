export const overlayIdentity = (existing: unknown, create: () => string): string => typeof existing === 'string' && existing.trim() ? existing : create();
export interface RestorableOverlay { time: number; layoutId: string }
export type OverlaySnapshot<T> = { state: 'clean'; windows: T[] } | { state: 'running'; windows: T[] };
export const overlayClosedKey = (pid: string) => `overlay-closed-${pid}`;

/** A window that never displayed content or accepted changes has nothing new to remember. */
export async function prepareOverlayClose(state: { remove: boolean; internal: boolean; displayed: boolean; changed: boolean }, save: () => Promise<void>, remember: () => Promise<void>): Promise<boolean> {
    if (!state.remove || state.internal || (!state.displayed && !state.changed)) return false;
    await save();
    await remember();
    return true;
}

export async function queueOverlayClose(payload: { pid: number; overlayId: string; layoutId: string; geometry?: OverlayGeometry }, write: (message: { type: string; payload: typeof payload; to: string }) => Promise<void>): Promise<void> {
    await write({ type: 'overlay-close-request', payload, to: 'entropia-flow-client' });
}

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

/** A stale window can close without replacing another overlay's remembered state. */
export async function rememberCurrentOverlay(overlayId: string, currentOverlayId: string | undefined, remember: () => Promise<void>): Promise<boolean> {
    if (currentOverlayId !== overlayId) return false;
    await remember();
    return true;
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

/** Serialize operations for each layout, including after a failed save. */
export class SerializedOverlayCloses {
    private readonly pending = new Map<string, Promise<void>>();
    run<T>(layoutId: string, operation: () => Promise<T>): Promise<T> {
        const result = (this.pending.get(layoutId) ?? Promise.resolve()).then(operation);
        const settled = result.then(() => {}, () => {});
        this.pending.set(layoutId, settled);
        void settled.then(() => { if (this.pending.get(layoutId) === settled) this.pending.delete(layoutId); });
        return result;
    }
}

export const PREPARED_DEFINITION_GEOMETRY = { x: 100, y: 100, width: 800, height: 650 } as const;

/** Native window dimensions and the web viewport can differ on macOS. */
export function preparedGeometryMatches(requested: { width: number; height: number }, preparedViewport: { width: number; height: number } | undefined, currentViewport: { width: number; height: number }): boolean {
    return requested.width === PREPARED_DEFINITION_GEOMETRY.width && requested.height === PREPARED_DEFINITION_GEOMETRY.height && !!preparedViewport &&
        preparedViewport.width > 0 && preparedViewport.height > 0 && preparedViewport.width === currentViewport.width && preparedViewport.height === currentViewport.height;
}

/** A hidden window can prepare geometry only until an activation claims it. */
export class PreparedOverlayGeometry {
    private pending?: Promise<boolean>;
    private claimed = false;
    get activated(): boolean { return this.claimed; }
    prepare(work: () => Promise<void>): void {
        if (this.claimed || this.pending) return;
        this.pending = Promise.resolve().then(work).then(() => true, () => false);
    }
    claim(): Promise<boolean> { this.claimed = true; return this.pending ?? Promise.resolve(false); }
}

/** Defer asynchronous stream renders until the current opening has geometry. */
export class OpeningRenderBarrier {
    private pending?: { promise: Promise<boolean>; finish: (ready: boolean) => void };
    begin(): (ready: boolean) => void {
        this.pending?.finish(false);
        let resolve!: (ready: boolean) => void;
        const promise = new Promise<boolean>(done => { resolve = done; });
        const entry = { promise, finish: (ready: boolean) => { if (this.pending === entry) this.pending = undefined; resolve(ready); } };
        this.pending = entry;
        return entry.finish;
    }
    wait(): Promise<boolean> | undefined { return this.pending?.promise; }
}

export async function restoreOverlayGeometry(geometry: { x: number; y: number; width: number; height: number }, api: { setSize(size: { width: number; height: number }): Promise<unknown>; move(x: number, y: number): Promise<unknown> }, currentSize?: { width: number; height: number }): Promise<void> {
    if (!validOverlayGeometry(geometry.x, geometry.y, geometry.width, geometry.height)) return;
    if (currentSize?.width !== geometry.width || currentSize.height !== geometry.height) await api.setSize({ width: geometry.width, height: geometry.height });
    await api.move(geometry.x, geometry.y);
}

/** Independent title preparation must finish before rendering, alongside geometry. */
export async function prepareOverlayOpening(geometry: () => Promise<void>, title: () => Promise<void>): Promise<void> {
    await Promise.all([Promise.resolve().then(geometry), Promise.resolve().then(title)]);
}

/** Keep geometry/source selection and state initialization in one ordered request. */
export async function prepareAndInitializeOverlay<T>(prepare: () => Promise<T>, initialize: (prepared: T) => Promise<void>): Promise<T> {
    const prepared = await prepare();
    await initialize(prepared);
    return prepared;
}
export function excludeClosed<T extends { restorePid?: string }>(windows: T[], keys: string[]): T[] {
    const closed = new Set(keys.filter(key => key.startsWith('overlay-closed-')).map(key => key.slice('overlay-closed-'.length)));
    return windows.filter(item => !item.restorePid || !closed.has(item.restorePid));
}

export const MINIMIZED_OVERLAY_SIZE = 28;

/** Cache the role only after a successful read or committed write. */
export class ActiveOverlayRole {
    private current?: string;
    private loading?: Promise<string>;
    constructor(private readonly read: () => Promise<string | undefined>, private readonly write: (role: string) => Promise<void>) {}
    get(): Promise<string> {
        if (this.current !== undefined) return Promise.resolve(this.current);
        if (!this.loading) {
            const pending = Promise.resolve().then(() => this.read()).then(value => this.current ??= value || 'all');
            this.loading = pending;
            void pending.finally(() => { if (this.loading === pending) this.loading = undefined; }).catch(() => {});
        }
        return this.loading;
    }
    async set(role: string): Promise<void> { await this.write(role); this.current = role; }
}

/** Read independent native geometry fields concurrently. */
export async function readOverlayGeometry(api: { getPosition(): Promise<{ x: number; y: number }>; getSize(): Promise<{ width?: number; height?: number }> }): Promise<{ position: { x: number; y: number }; size: { width?: number; height?: number } }> {
    const [position, size] = await Promise.all([api.getPosition(), api.getSize()]);
    return { position, size };
}

/** Save the outgoing group before closing it and restoring the incoming group. */
export async function switchRoleOverlays<T>(previous: string, next: string, groups: Record<string, T[]> | Promise<Record<string, T[]>>, api: {
    snapshot(): Promise<T[]>; persist(groups: Record<string, T[]>): Promise<void>; close(rows: T[]): Promise<void>;
    activate(): Promise<void>; open(rows: T[]): Promise<void>;
    stage?(name: string): void;
}): Promise<void> {
    if (previous === next) return;
    const stage = (name: string) => { try { api.stage?.(name); } catch { /* Diagnostics cannot affect switching. */ } };
    stage('snapshot-start');
    const [outgoing, loadedGroups] = await Promise.all([api.snapshot(), groups]);
    stage('snapshot-complete');
    loadedGroups[previous] = outgoing;
    stage('persist-start');
    await api.persist(loadedGroups);
    stage('persist-complete'); stage('close-start');
    await api.close(outgoing);
    stage('close-complete'); stage('activate-start');
    await api.activate();
    stage('activate-complete'); stage('open-start');
    await api.open(loadedGroups[next] ?? []);
    stage('open-complete');
}

type ReusableRoleWindow = { restorePid?: string; overlayId?: string; layoutId: string; initialState?: unknown; openRequest?: unknown; originPid?: unknown };

/** Reuse only ordinary persisted overlays; editors and incomplete records keep the old path. */
export function planRoleWindowReuse<T extends ReusableRoleWindow>(outgoing: T[], incoming: T[]): { pairs: { outgoing: T; incoming: T }[]; close: T[]; open: T[] } {
    const eligible = (row: T) => !!row.overlayId && !!row.layoutId && !row.layoutId.startsWith('entropiaflow.client.') && !row.initialState && !row.openRequest && !row.originPid;
    const counts = <U>(items: U[], key: (item: U) => string | undefined) => {
        const result = new Map<string, number>();
        for (const item of items) { const value = key(item); if (value) result.set(value, (result.get(value) ?? 0) + 1); }
        return result;
    };
    const pids = counts(outgoing, row => row.restorePid);
    const identities = counts(incoming, row => row.overlayId);
    const available = outgoing.filter(row => {
        return eligible(row) && !!row.restorePid && /^[1-9]\d*$/.test(row.restorePid) && pids.get(row.restorePid) === 1;
    });
    const pairs: { outgoing: T; incoming: T }[] = [];
    const targets = incoming.filter(row => eligible(row) && identities.get(row.overlayId!) === 1);
    for (const row of targets) {
        const matching = available.findIndex(candidate => candidate.overlayId === row.overlayId);
        if (matching >= 0) pairs.push({ outgoing: available.splice(matching, 1)[0], incoming: row });
    }
    const paired = new Set(pairs.map(pair => pair.incoming));
    for (const row of targets) if (!paired.has(row) && available.length) pairs.push({ outgoing: available.shift()!, incoming: row });
    const reusedOutgoing = new Set(pairs.map(pair => pair.outgoing)), reusedIncoming = new Set(pairs.map(pair => pair.incoming));
    return { pairs, close: outgoing.filter(row => !reusedOutgoing.has(row)), open: incoming.filter(row => !reusedIncoming.has(row)) };
}

/** Acknowledge before navigation; duplicate wakes cannot repeat an acknowledged reload. */
export async function respondToRoleReuse(pid: string, api: { read(key: string): Promise<string | undefined>; write(key: string, value: string): Promise<void>; navigate(token: string): void }): Promise<void> {
    if (!/^[1-9]\d*$/.test(pid)) return;
    const key = `overlay-role-reuse-${pid}`;
    const token = await api.read(key);
    if (!token || !/^[a-f0-9-]{36}$/i.test(token)) return;
    await api.write(key, `done:${token}`);
    api.navigate(token);
}

/** Never repeat an unconfirmed reload: it may already be in progress. */
export class RoleReuseOutcomeUnknownError extends Error {
    constructor() { super('The overlay reload outcome is unknown.'); this.name = 'RoleReuseOutcomeUnknownError'; }
}

export async function requestRoleReuse(pid: string, token: string, api: { read(key: string): Promise<string | undefined>; write(key: string, value: string): Promise<void>; remove(key: string): Promise<void>; now(): number; sleep(ms: number): Promise<void>; wake(): void }, timeoutMs = 4000): Promise<void> {
    if (!/^[1-9]\d*$/.test(pid) || !/^[a-f0-9-]{36}$/i.test(token)) throw new Error('Invalid overlay reload request.');
    const key = `overlay-role-reuse-${pid}`;
    try {
        await api.write(key, token);
        api.wake();
        const deadline = api.now() + timeoutMs;
        while (api.now() < deadline) {
            if (await api.read(key) === `done:${token}`) return;
            await api.sleep(25);
        }
        throw new RoleReuseOutcomeUnknownError();
    } catch { throw new RoleReuseOutcomeUnknownError();
    } finally { await api.remove(key).catch(() => {}); }
}

/** Finish every independent removal even if one fails. */
export async function removeClosedOverlayRecords<T>(rows: T[], remove: (row: T) => Promise<void>): Promise<void> {
    const results = await Promise.allSettled(rows.map(row => remove(row)));
    const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failure) throw failure.reason;
}

/** Read saved records and close markers without listing unrelated storage keys. */
export async function readAcknowledgedOverlayRecords<T>(pids: string[], api: { read(pid: string): Promise<T | undefined>; closed(pid: string): Promise<boolean> }): Promise<T[]> {
    const rows = await Promise.all(pids.map(async pid => {
        const [row, closed] = await Promise.all([api.read(pid), api.closed(pid)]);
        return closed ? undefined : row;
    }));
    return rows.filter(row => row !== undefined) as T[];
}

/** Snapshot only outgoing windows that confirmed a save; ignore confirmed dead processes. */
export async function snapshotRoleOverlays<T extends { restorePid?: string }>(chooserPid: string, api: {
    read(pids?: string[]): Promise<T[]>; save(pids: string[], afterWait?: (timedOut: string[]) => Promise<void>): Promise<string[]>; isAlive(pid: string): Promise<boolean>; discard(row: T): Promise<void>; stage?(name: string): void;
}): Promise<T[]> {
    const stage = (name: string) => { try { api.stage?.(name); } catch { /* Optional diagnostics. */ } };
    stage("snapshot-initial-read-start");
    const initial = (await api.read()).filter(row => row.restorePid && row.restorePid !== chooserPid);
    stage("snapshot-initial-read-complete");
    const pids = initial.map(row => row.restorePid!);
    let final: T[] | undefined;
    const readSaved = async (timedOut: string[]) => {
        const alive = await Promise.all(timedOut.map(pid => api.isAlive(pid)));
        if (alive.some(Boolean)) throw new Error('Some overlays could not save their position. Please try again.');
        await Promise.all(initial.filter(row => timedOut.includes(row.restorePid!)).map(row => api.discard(row)));
        const included = new Set(pids.filter(pid => !timedOut.includes(pid)));
        stage("snapshot-final-read-start");
        final = (await api.read([...included])).filter(row => !!row.restorePid && included.has(row.restorePid));
        stage("snapshot-final-read-complete");
    };
    stage("snapshot-save-start");
    const timedOut = await api.save(pids, readSaved);
    stage("snapshot-save-complete");
    if (final === undefined) await readSaved(timedOut);
    return final!;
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

/** Share the already-started settings read across the concurrently launched group. */
export async function launchRestoredOverlaysWithSettings<T, S>(windows: T[], settings: Promise<S>, open: (window: T, settings: S) => Promise<void>): Promise<void> {
    if (!windows.length) return;
    const snapshot = await settings;
    await launchRestoredOverlays(windows, window => open(window, snapshot));
}

/** Allow the direct launch hint to initialize the window before using storage. */
export function scheduleIdentificationFallback<T>(hasLaunchToken: boolean, send: () => void, schedule: (callback: () => void, delay: number) => T, cancel: (timer: T) => void): () => void {
    if (!hasLaunchToken) { send(); return () => {}; }
    let pending = true;
    const timer = schedule(() => { if (pending) { pending = false; send(); } }, 250);
    return () => { if (pending) { pending = false; cancel(timer); } };
}

export class PendingOverlayLaunches<T> {
    private readonly pending = new Map<string, T>();
    private readonly claims = new Map<string, { pid: number; result: Promise<boolean>; complete: boolean }>();
    add(id: string, data: T): void { this.pending.set(id, data); }
    take(id: string): T | undefined { const data = this.pending.get(id); this.pending.delete(id); return data; }
    discard(id: string): void { this.pending.delete(id); }
    known(id: string): boolean { return this.pending.has(id) || this.claims.has(id); }
    completed(id: string, pid: number): boolean { const claim = this.claims.get(id); return !!claim && claim.pid === pid && claim.complete; }
    identify(id: string, pid: number, initialize: (data: T) => Promise<void>): Promise<boolean> {
        const existing = this.claims.get(id);
        if (existing) return existing.pid === pid ? existing.result : Promise.resolve(false);
        const data = this.pending.get(id);
        if (data === undefined) return Promise.resolve(false);
        const claim = { pid, result: undefined as unknown as Promise<boolean>, complete: false };
        claim.result = Promise.resolve().then(() => initialize(data)).then(() => {
            claim.complete = true; this.pending.delete(id);
            for (const [key, entry] of this.claims) {
                if (this.claims.size <= 256) break;
                if (entry.complete && key !== id) this.claims.delete(key);
            }
            return true;
        }, error => { if (this.claims.get(id) === claim) this.claims.delete(id); throw error; });
        this.claims.set(id, claim);
        return claim.result;
    }
}

interface SaveStorage {
    read(key: string): Promise<string | undefined>;
    write(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
}
const saveRequestKey = (pid: string) => `overlay-save-${pid}`;

/** Repeated direct requests share the same save and never acknowledge a failed write. */
export class DirectOverlaySaveReceiver {
    private readonly saves = new Map<string, Promise<void>>();
    private readonly completed: string[] = [];
    async respond(token: string, save: () => Promise<void>, acknowledge: () => void): Promise<void> {
        if (!/^[a-f0-9-]{36}$/i.test(token)) return;
        let pending = this.saves.get(token);
        if (!pending) {
            if (this.saves.size >= 256) return;
            pending = Promise.resolve().then(save);
            this.saves.set(token, pending);
            const entry = pending;
            void pending.then(() => {
                this.completed.push(token);
                if (this.completed.length > 128) this.saves.delete(this.completed.shift()!);
            }, () => { if (this.saves.get(token) === entry) this.saves.delete(token); });
        }
        await pending;
        acknowledge();
    }
}

/** Respond only after the window's current geometry has been persisted. */
export async function respondToOverlaySave(pid: string, storage: SaveStorage, save: () => Promise<void>): Promise<void> {
    const key = saveRequestKey(pid);
    const request = await storage.read(key);
    if (!request || request.startsWith('done:')) return;
    await save();
    if (await storage.read(key) === request) await storage.write(key, `done:${request}`);
}

/** Ignore exited registered windows, but never copy an unacknowledged live window. */
export async function selectLiveOverlaySource(api: {
    select(): { pid: number; overlayId: string } | undefined;
    save(source: { pid: number; overlayId: string }): Promise<boolean>;
    isAlive(pid: string): Promise<boolean>;
    discard(source: { pid: number; overlayId: string }): void;
}): Promise<{ pid: number; overlayId: string } | undefined> {
    while (true) {
        const source = api.select();
        if (!source) return undefined;
        if (await api.save(source)) return source;
        if (await api.isAlive(String(source.pid))) throw new Error('Could not read the open overlay position. Please try again.');
        api.discard(source);
    }
}

/** Ask live overlays to flush their geometry before the clean-shutdown snapshot. */
export async function requestOverlaySaves(pids: string[], token: string, storage: SaveStorage & { now(): number; sleep(ms: number): Promise<void> }, timeoutMs = 4000, wake: () => void = () => {}, report: (name: string) => void = () => {}, afterWait?: (timedOut: string[]) => Promise<void>, direct?: (pids: string[], token: string) => Promise<string[] | undefined>): Promise<string[]> {
    const stage = (name: string) => { try { report(name); } catch { /* Optional diagnostics. */ } };
    let unique = [...new Set(pids.filter(pid => /^\d+$/.test(pid)))];
    if (direct && unique.length) {
        stage("save-direct-start");
        try {
            const remaining = await direct(unique, token);
            if (remaining !== undefined) { const requested = new Set(unique); if (remaining.every(pid => requested.has(pid))) unique = [...new Set(remaining)]; }
        } catch { /* An idempotent save can fall back to storage. */ }
        stage("save-direct-complete");
    }
    if (!unique.length) { await afterWait?.([]); return []; }
    stage("save-publish-start");
    await Promise.all(unique.map(pid => storage.write(saveRequestKey(pid), token)));
    stage("save-publish-complete");
    try { wake(); } catch { /* Polling remains the fallback. */ }
    const pending = new Set(unique);
    const deadline = storage.now() + timeoutMs;
    let result: string[] | undefined;
    try {
        while (pending.size && storage.now() < deadline) {
            await Promise.all([...pending].map(async pid => { if (await storage.read(saveRequestKey(pid)) === `done:${token}`) pending.delete(pid); }));
            if (pending.size) await storage.sleep(50);
        }
        stage("save-wait-complete");
        result = [...pending];
        return result;
    } finally {
        stage("save-cleanup-start");
        const cleanup = Promise.all(unique.map(pid => storage.remove(saveRequestKey(pid)).catch(() => {}))).then(() => { stage("save-cleanup-complete"); });
        const continuation = result !== undefined && afterWait ? Promise.resolve().then(() => afterWait(result!)) : Promise.resolve();
        const [, outcome] = await Promise.allSettled([cleanup, continuation]);
        if (outcome.status === 'rejected') throw outcome.reason;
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
