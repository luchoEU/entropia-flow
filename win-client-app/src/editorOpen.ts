import { definitionSystemLayout } from './definitionLayout';

interface EditorOpenApi {
    send(id: string, requestId: string): Promise<void>;
    read(key: string): Promise<string>;
    remove(key: string): Promise<void>;
    sleep(ms: number): Promise<void>;
}

const DEFINITION_LAYOUT_ID = 'entropiaflow.layout-definition';

/** The TypeScript compiler can escape these characters in raw template literals. */
function normalizeDefinitionSource(source: string): string {
    return source.replace(/\\u(?:2026|00a0|2514)/gi, escape => String.fromCharCode(parseInt(escape.slice(2), 16)));
}

/** Recalculate only the unchanged bundled Definition using its last published inputs. */
function definitionSwitchPreview(layout: { htmlTemplate?: string; cssTemplate?: string }, data: Record<string, any>, updates: Record<string, unknown>, onSkip?: (reason: string) => void, sharedCatalog?: unknown): Record<string, any> | undefined {
    const builtin = definitionSystemLayout();
    const catalog = data.layoutCatalog ?? sharedCatalog;
    const target = updates.layoutSnapshotIds;
    const skip = (reason: string): undefined => { onSkip?.(reason); return undefined; };
    if (data.__definitionId !== DEFINITION_LAYOUT_ID) return skip('definition-id');
    const css = layout.cssTemplate ?? '';
    if (layout.htmlTemplate !== builtin.htmlTemplate || (css !== builtin.cssTemplate && !css.endsWith(`\n${builtin.cssTemplate}`))) return skip('template');
    if (!Array.isArray(catalog)) return skip('catalog');
    if (!catalog.some(item => item.id === DEFINITION_LAYOUT_ID && typeof item.formulaJavaScript === 'string' && normalizeDefinitionSource(item.formulaJavaScript) === normalizeDefinitionSource(builtin.formulaJavaScript))) return skip('formula');
    if (typeof target !== 'string' || !catalog.some(item => item.id === target)) return skip('target');
    const context: Record<string, any> = { ...data, ...updates, layoutCatalog: catalog };
    try {
        const calculate = new Function('scope', `with (scope) { return (function () { ${builtin.formulaJavaScript} }).call(null); }`);
        const result = calculate(context);
        if (!result || result.targetId !== target || !result.hasTarget) return skip('result');
        const associated = context.layoutSnapshots?.[context.layoutSnapshotKey];
        const snapshot = associated && (context.layoutSnapshotKey === target || associated.definitionId === target) ? associated : context.layoutSnapshots?.[target];
        if (!snapshot || (snapshot.definitionId && snapshot.definitionId !== target)) {
            const variables = result.sections?.find((section: any) => section.key === 'variables')?.variables;
            if (variables) { variables.rows = []; variables.rowStatus = 'Loading variables…'; variables.overlayContext = ''; }
        }
        return { ...context, ...result };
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
    private current?: { launchId: string; pid?: number };
    begin(launchId: string): boolean {
        if (this.current) return false;
        this.current = { launchId };
        return true;
    }
    identified(launchId: string, pid: number): boolean {
        if (this.current?.launchId !== launchId || !Number.isSafeInteger(pid) || pid <= 0) return false;
        if (this.current.pid !== undefined && this.current.pid !== pid) return false;
        this.current.pid = pid;
        return true;
    }
    take(ready: (pid: number) => boolean): number | undefined {
        const pid = this.current?.pid;
        if (pid === undefined || !ready(pid)) return undefined;
        this.current = undefined;
        return pid;
    }
    cancel(launchId: string): void { if (this.current?.launchId === launchId) this.current = undefined; }
    clear(): number | undefined { const pid = this.current?.pid; this.current = undefined; return pid; }
}

/** Confirm the requested Definition from its calculated target when raw state is omitted. */
function definitionOpenReady(state: Record<string, string>, data: Record<string, unknown>): boolean {
    if (data.__layoutError) return false;
    if (Object.entries(state).every(([key, value]) => data[key] === value)) return true;
    return typeof state.layoutSnapshotIds === 'string' && data.targetId === state.layoutSnapshotIds &&
        data.hasTarget === true && (state.definitionFixedTarget !== '1' || data.fixedTarget === true);
}

/** Prefer a matching live Definition; use a verified initial preview only while it is pending. */
function definitionRenderData(state: Record<string, string>, preview: Record<string, unknown> | undefined, live: Record<string, unknown> | undefined): { data: Record<string, unknown> | undefined; preview: boolean } {
    if (live && (live.__layoutError || definitionOpenReady(state, live))) return { data: live, preview: false };
    if (preview && definitionOpenReady(state, preview)) return { data: preview, preview: true };
    return { data: live, preview: false };
}

/** A preview is valid only while its initializing state remains unchanged. */
function invalidatesOpeningPreview(state: Record<string, string>, update: string | Record<string, unknown>): boolean {
    return (typeof update === 'string' ? [update] : Object.keys(update)).some(key => Object.prototype.hasOwnProperty.call(state, key));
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
async function requestEditorOpen(id: string, requestId: string, api: EditorOpenApi, timeoutMs = 15000, timeoutMessage = 'The layout editor did not open in time'): Promise<void> {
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

export { PreparedDefinitionWindow, definitionRenderData, definitionOpenReady, definitionSwitchPreview, invalidatesOpeningPreview, openingRenderAcknowledged, ConversationOpenHandshake, DEFINITION_LAYOUT_ID, layoutWindowData, definitionWindowData, conversationWindowData, editorOpenResultKey, layoutEditorUrl, openEditorForSelection, requestEditorOpen };
