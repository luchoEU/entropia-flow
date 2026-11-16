import { definitionSystemLayout } from './definitionLayout';

interface EditorOpenApi {
    send(id: string, requestId: string): Promise<void>;
    read(key: string): Promise<string>;
    remove(key: string): Promise<void>;
    sleep(ms: number): Promise<void>;
}

const DEFINITION_LAYOUT_ID = 'entropiaflow.layout-definition';
const EDITOR_OPEN_TIMEOUT_MS = 15000;

/** Do not replay a Definition request after its caller has stopped waiting. */
function definitionRequestExpired(requestedAt: unknown, now = Date.now()): boolean {
    return typeof requestedAt === 'number' && Number.isSafeInteger(requestedAt) && requestedAt > 0 && now - requestedAt >= EDITOR_OPEN_TIMEOUT_MS;
}

/** A wake is only a hint: initialization is accepted only from committed storage. */
async function commitPreparedInitialization(write: () => Promise<void>, wake: () => void): Promise<void> {
    const pending = write();
    try { wake(); } catch { /* The post-commit wake and polling remain available. */ }
    await pending;
}

class PreparedInitializationUnknown extends Error {
    constructor() { super('The prepared window may have opened, but its initialization could not be confirmed. Check existing windows before retrying.'); }
}

async function deliverPreparedInitialization(offer: () => { acknowledged: Promise<boolean>; settle(): void } | undefined, write: () => Promise<void>, wake: () => void, committed: () => void): Promise<'direct' | 'storage'> {
    const direct = offer();
    if (direct && await direct.acknowledged) { direct.settle(); return 'direct'; }
    try {
        await commitPreparedInitialization(write, wake);
        committed(); wake();
        return 'storage';
    } catch (error) {
        if (direct) throw new PreparedInitializationUnknown();
        throw error;
    }
}

/** The TypeScript compiler can escape these characters in raw template literals. */
function normalizeDefinitionSource(source: string): string {
    return source.replace(/\\u(?:2026|00a0|2514)/gi, escape => String.fromCharCode(parseInt(escape.slice(2), 16)));
}

/** Recalculate only the unchanged bundled Definition using its last published inputs. */
function definitionSwitchPreview(layout: { htmlTemplate?: string; cssTemplate?: string }, data: Record<string, any>, updates: Record<string, unknown>, onSkip?: (reason: string) => void, sharedCatalog?: unknown, sharedSnapshots?: unknown, sharedCopies?: unknown): Record<string, any> | undefined {
    const builtin = definitionSystemLayout();
    const catalog = data.layoutCatalog ?? sharedCatalog;
    const sectionChange = ['definitionSection_variables', 'definitionSection_javascript', 'definitionSection_css', 'definitionSection_html'].some(key => Object.prototype.hasOwnProperty.call(updates, key));
    const target = updates.layoutSnapshotIds ?? (sectionChange ? data.layoutSnapshotIds : undefined);
    const skip = (reason: string): undefined => { onSkip?.(reason); return undefined; };
    if (data.__definitionId !== DEFINITION_LAYOUT_ID) return skip('definition-id');
    const css = layout.cssTemplate ?? '';
    if (layout.htmlTemplate !== builtin.htmlTemplate || (css !== builtin.cssTemplate && !css.endsWith(`\n${builtin.cssTemplate}`))) return skip('template');
    if (!Array.isArray(catalog)) return skip('catalog');
    if (!catalog.some(item => item.id === DEFINITION_LAYOUT_ID && typeof item.formulaJavaScript === 'string' && normalizeDefinitionSource(item.formulaJavaScript) === normalizeDefinitionSource(builtin.formulaJavaScript))) return skip('formula');
    if (typeof target !== 'string' || !catalog.some(item => item.id === target)) return skip('target');
    const usingShared = !Object.prototype.hasOwnProperty.call(data, 'layoutSnapshots') && !Object.prototype.hasOwnProperty.call(updates, 'layoutSnapshots') && sharedSnapshots !== undefined;
    const context: Record<string, any> = { ...data, ...updates, layoutCatalog: catalog, ...(usingShared ? { layoutSnapshots: sharedSnapshots } : {}) };
    try {
        if (usingShared) {
            const associated = context.layoutSnapshots?.[context.layoutSnapshotKey];
            const key = associated && (context.layoutSnapshotKey === target || associated.definitionId === target) ? context.layoutSnapshotKey : target;
            const snapshot = context.layoutSnapshots?.[key];
            if (Array.isArray(snapshot?.referencedVariables)) {
                let invalid = false;
                const rows = snapshot.referencedVariables.map((row: any) => {
                    if (!row || !Object.prototype.hasOwnProperty.call(row, 'copyValueRef') || Object.prototype.hasOwnProperty.call(row, 'copyValue')) return row;
                    const ref = row.copyValueRef;
                    if (!Number.isSafeInteger(ref) || ref < 0 || !Array.isArray(sharedCopies) || typeof sharedCopies[ref] !== 'string') { invalid = true; return row; }
                    const { copyValueRef, ...rest } = row;
                    return { ...rest, copyValue: sharedCopies[ref] };
                });
                if (invalid) return skip('snapshot-copy');
                context.layoutSnapshots = { ...context.layoutSnapshots, [key]: { ...snapshot, referencedVariables: rows } };
            }
        }
        const calculate = new Function('scope', `with (scope) { return (function () { ${builtin.formulaJavaScript} }).call(null); }`);
        const result = calculate(context);
        if (!result || result.targetId !== target || !result.hasTarget) return skip('result');
        const associated = context.layoutSnapshots?.[context.layoutSnapshotKey];
        const snapshot = associated && (context.layoutSnapshotKey === target || associated.definitionId === target) ? associated : context.layoutSnapshots?.[target];
        if (!snapshot || (snapshot.definitionId && snapshot.definitionId !== target)) {
            const variables = result.sections?.find((section: any) => section.key === 'variables')?.variables;
            if (variables) { variables.rows = []; variables.rowStatus = 'Loading variables…'; variables.overlayContext = ''; }
        }
        const preview = { ...context, ...result };
        if (usingShared) delete preview.layoutSnapshots;
        return preview;
    } catch { return skip('calculation'); }
}

/** Build an independent overlay request with caller-supplied target state. */
function layoutWindowData(viewId: string, initialState: Record<string, string>, requestId?: string, originPid?: number, width = 800) {
    return {
        layoutId: viewId, minimized: false, time: Date.now(), x: 100, y: 100, width, height: 650,
        initialState,
        ...(requestId ? { openRequest: requestId } : {}),
        ...(Number.isSafeInteger(originPid) && originPid! > 0 ? { originPid } : {}),
    };
}

function definitionWindowData(id: string, requestId?: string, originPid?: number, originOverlayId?: string, viewId?: string) {
    if (!viewId) throw new Error('Select a Layout Definition in Settings.');
    return { ...layoutWindowData(viewId, { layoutSnapshotIds: id, definitionFixedTarget: '1', ...(originOverlayId ? { layoutSnapshotKey: `overlay:${originOverlayId}` } : {}) }, requestId, originPid), overlayId: crypto.randomUUID() };
}

/** Carry the same validated preview through prepared and ordinary launches. */
function withDefinitionPreview<T extends { layoutId: string; initialState: Record<string, string> }>(data: T, targetId: string, originId: string | undefined, lookup: (definitionId: string, targetId: string, originId: string | undefined, initialState: Record<string, string>) => Record<string, unknown> | undefined): T & { definitionPreview?: Record<string, unknown> } {
    const preview = lookup(data.layoutId, targetId, originId, data.initialState);
    return preview ? { ...data, definitionPreview: preview } : data;
}

function conversationWindowData(id: string, requestId?: string, originPid?: number, viewId?: string) {
    if (!viewId) throw new Error('Select a Customization chat in Settings.');
    return layoutWindowData(viewId, { conversationTarget: id }, requestId, originPid, 480);
}

function layoutEditorUrl(id: string, requestId?: string, originPid?: number, mode?: 'chat'): string {
    return `/layoutEditor.html?id=${encodeURIComponent(id)}${mode === 'chat' ? '&mode=chat' : ''}${requestId ? `&openRequest=${encodeURIComponent(requestId)}` : ''}${Number.isSafeInteger(originPid) && originPid! > 0 ? `&originPid=${originPid}` : ''}`;
}

function editorOpenResultKey(requestId: string): string { return `eor-${requestId}`; }

/** A prepared native window belongs to one launch and can be leased only once. */
class PreparedDefinitionWindow {
    private current = new Map<string, number | undefined>();
    constructor(private readonly capacity = 1) {}
    begin(launchId: string): boolean {
        if (this.current.size >= this.capacity || this.current.has(launchId)) return false;
        this.current.set(launchId, undefined);
        return true;
    }
    identified(launchId: string, pid: number): boolean {
        if (!this.current.has(launchId) || !Number.isSafeInteger(pid) || pid <= 0) return false;
        const existing = this.current.get(launchId);
        if (existing !== undefined && existing !== pid) return false;
        for (const [other, value] of this.current) if (other !== launchId && value === pid) return false;
        this.current.set(launchId, pid);
        return true;
    }
    peek(ready: (pid: number) => boolean): number | undefined {
        for (const pid of this.current.values()) if (pid !== undefined && ready(pid)) return pid;
        return undefined;
    }
    readiness(ready: (pid: number) => boolean): { pending: number; identified: number; ready: number } {
        const result = { pending: 0, identified: 0, ready: 0 };
        for (const pid of this.current.values()) {
            if (pid === undefined) result.pending++;
            else { result.identified++; if (ready(pid)) result.ready++; }
        }
        return result;
    }
    async pruneDead(alive: (pid: number) => Promise<boolean>): Promise<void> {
        const identified = [...this.current].filter((entry): entry is [string, number] => entry[1] !== undefined);
        await Promise.all(identified.map(async ([launchId, pid]) => {
            try {
                if (!await alive(pid) && this.current.get(launchId) === pid) this.current.delete(launchId);
            } catch { /* A failed check is not proof the process exited. */ }
        }));
    }
    take(ready: (pid: number) => boolean): number | undefined {
        for (const [launchId, pid] of this.current) {
            if (pid !== undefined && ready(pid)) { this.current.delete(launchId); return pid; }
        }
        return undefined;
    }
    cancel(launchId: string): void { this.current.delete(launchId); }
    clear(): number[] { const pids = [...this.current.values()].filter((pid): pid is number => pid !== undefined); this.current.clear(); return pids; }
}

/** Both reads are authoritative; an unavailable prepared read falls back to main. */
function readDefinitionSelection(main: Promise<string>, prepared?: Promise<string | undefined>, onSelected?: (source: 'main' | 'prepared' | 'origin') => void, origin?: Promise<string | undefined>): Promise<string> {
    type Result = { value: string; source: 'main' | 'prepared' | 'origin' };
    const fromMain: Promise<Result> = main.then(value => ({ value, source: 'main' }));
    const fromPrepared = prepared?.then<Result, Result>(value => value === undefined ? fromMain : { value, source: 'prepared' }, () => fromMain);
    const fromOrigin = origin?.then<Result, Result>(value => value === undefined ? fromMain : { value, source: 'origin' }, () => fromMain);
    return Promise.race([fromMain, ...(fromPrepared ? [fromPrepared] : []), ...(fromOrigin ? [fromOrigin] : [])]).then(result => { try { onSelected?.(result.source); } catch { /* Optional diagnostics. */ } return result.value; });
}

type DefinitionSelectionResult = { value: string; source: 'main' | 'prepared' | 'origin' };
/** Allow the in-flight origin read a brief head start before starting fallback I/O. */
function preferOriginSelection(origin: Promise<string | undefined> | undefined, fallback: () => Promise<DefinitionSelectionResult>,
    schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout> = (callback, delay) => setTimeout(callback, delay),
    cancel: (timer: ReturnType<typeof setTimeout>) => void = timer => clearTimeout(timer)): Promise<DefinitionSelectionResult> {
    if (!origin) return fallback();
    return new Promise((resolve, reject) => {
        let settled = false, started = false;
        const finish = (value: DefinitionSelectionResult) => { if (settled) return; settled = true; cancel(timer); resolve(value); };
        const startFallback = () => {
            if (started || settled) return;
            started = true;
            void Promise.resolve().then(fallback).then(finish, error => { if (!settled) { settled = true; cancel(timer); reject(error); } });
        };
        const timer = schedule(startFallback, 25);
        void origin.then(value => { if (value === undefined) startFallback(); else finish({ value, source: 'origin' }); }, startFallback);
    });
}

/** Confirm the requested Definition from its calculated target when raw state is omitted. */
function definitionOpenReady(state: Record<string, string>, data: Record<string, unknown>): boolean {
    if (data.__layoutError) return false;
    if (Object.entries(state).every(([key, value]) => data[key] === value)) return true;
    if (Object.entries(state).some(([key, value]) => key.startsWith('definitionSection_') && data[key] !== value)) return false;
    return typeof state.layoutSnapshotIds === 'string' && data.targetId === state.layoutSnapshotIds &&
        data.hasTarget === true && (state.definitionFixedTarget !== '1' || data.fixedTarget === true);
}

class DefinitionFirstContentTiming {
    private pending?: { requestedAt: number; layoutId: string; state: Record<string, string>; stages: Record<string, number> };
    private generation = 0;
    begin(requestedAt: number | undefined, layoutId: string, state: Record<string, string> | undefined): void {
        this.generation++;
        this.pending = Number.isSafeInteger(requestedAt) && requestedAt! > 0 && state?.layoutSnapshotIds
            ? { requestedAt: requestedAt!, layoutId, state, stages: {} } : undefined;
    }
    current(): number { return this.generation; }
    mark(layoutId: string, stage: 'init-received' | 'geometry-start' | 'geometry-prepared' | 'geometry-width-match' | 'geometry-height-match' | 'geometry-size-ready' | 'geometry-complete' | 'render-start' | 'title-start' | 'title-complete' | 'template-start' | 'template-complete' | 'size-start' | 'size-complete' | 'show-start' | 'show-complete' | 'focus-complete' | 'frame-scheduled', now: number): void {
        const pending = this.pending;
        if (pending && pending.layoutId === layoutId && Number.isSafeInteger(now) && now >= pending.requestedAt && pending.stages[stage] === undefined) pending.stages[stage] = now - pending.requestedAt;
    }
    take(layoutId: string, data: Record<string, unknown>, preview: boolean, now: number, generation = this.generation): { elapsedMs: number; source: string; stages?: Record<string, number> } | undefined {
        const pending = this.pending;
        if (generation !== this.generation || !pending || pending.layoutId !== layoutId || data.__layoutError || data.targetId !== pending.state.layoutSnapshotIds || data.hasTarget !== true ||
            (pending.state.definitionFixedTarget === '1' && data.fixedTarget !== true) || now < pending.requestedAt) return undefined;
        this.pending = undefined;
        return { elapsedMs: now - pending.requestedAt, source: preview ? data.__definitionPreviewSource === 'catalog' ? 'catalog-preview' : 'published-preview' : 'live', ...(Object.keys(pending.stages).length ? { stages: pending.stages } : {}) };
    }
}

/** Prefer a matching live Definition; use a verified initial preview only while it is pending. */
function definitionRenderData(state: Record<string, string>, preview: Record<string, unknown> | undefined, live: Record<string, unknown> | undefined): { data: Record<string, unknown> | undefined; preview: boolean } {
    if (live && (live.__layoutError || definitionOpenReady(state, live))) return { data: live, preview: false };
    if (preview && definitionOpenReady(state, preview)) return { data: preview, preview: true };
    return { data: live, preview: false };
}

/** A preview is valid only while its initializing state remains unchanged. */
function invalidatesOpeningPreview(state: Record<string, string>, update: string | Record<string, unknown>): boolean {
    return (typeof update === 'string' ? [update] : Object.keys(update)).some(key => key.startsWith('definitionSection_') || Object.prototype.hasOwnProperty.call(state, key));
}

/** An initial preview can acknowledge an open only after its state is initialized. */
function openingRenderAcknowledged(input: { matching: boolean; sized: boolean; liveReady: boolean; preview: boolean; previewShown?: boolean; initialized: boolean; failed?: boolean }): boolean {
    return !input.failed && input.matching && input.sized && (input.liveReady || ((input.preview || !!input.previewShown) && input.initialized));
}

/** Confirm only the requested chat after both persistence and view initialization. */
class ConversationOpenHandshake {
    private persisted = false;
    private visible = false;
    private finished = false;
    constructor(private readonly target: string, private readonly complete: (error?: string) => void) {}
    saved(): void { if (this.finished) return; this.persisted = true; this.finishIfReady(); }
    ready(id: string): void { if (this.finished || id !== this.target) return; this.visible = true; this.finishIfReady(); }
    fail(error: string): void { if (this.finished) return; this.finished = true; this.complete(error); }
    private finishIfReady(): void { if (this.persisted && this.visible && !this.finished) { this.finished = true; this.complete(); } }
}

/** Wait for the editor itself to report readiness; queueing a launch is not success. */
async function requestEditorOpen(id: string, requestId: string, api: EditorOpenApi, timeoutMs = EDITOR_OPEN_TIMEOUT_MS, timeoutMessage = 'The layout editor did not open in time'): Promise<void> {
    const key = editorOpenResultKey(requestId);
    const deadline = Date.now() + timeoutMs;
    try {
        await api.send(id, requestId);
        while (Date.now() < deadline) {
            let value: string | undefined;
            try { value = await api.read(key); }
            catch (error) { if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') throw error; }
            if (value) {
                const result = JSON.parse(value) as { ok?: boolean; error?: string };
                if (result.error) throw new Error(result.error);
                if (result.ok === true) return;
                throw new Error('The editor returned an invalid response');
            }
            await api.sleep(100);
        }
        throw new Error(timeoutMessage);
    } finally { await api.remove(key).catch(() => {}); }
}

async function openEditorForSelection(id: string, handlers: {
    open(id: string): Promise<void>;
    isCurrent(): boolean;
    select(id: string): void;
    error(error: unknown): void;
}): Promise<void> {
    try { await handlers.open(id); if (handlers.isCurrent()) handlers.select(id); }
    catch (error) { if (handlers.isCurrent()) handlers.error(error); }
}

export { PreparedDefinitionWindow, readDefinitionSelection, preferOriginSelection, PreparedInitializationUnknown, deliverPreparedInitialization, commitPreparedInitialization, DefinitionFirstContentTiming, definitionRenderData, definitionOpenReady, definitionSwitchPreview, definitionRequestExpired, invalidatesOpeningPreview, openingRenderAcknowledged, ConversationOpenHandshake, DEFINITION_LAYOUT_ID, layoutWindowData, definitionWindowData, withDefinitionPreview, conversationWindowData, editorOpenResultKey, layoutEditorUrl, openEditorForSelection, requestEditorOpen };
