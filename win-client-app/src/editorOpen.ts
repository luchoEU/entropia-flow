interface EditorOpenApi {
    send(id: string, requestId: string): Promise<void>;
    read(key: string): Promise<string>;
    remove(key: string): Promise<void>;
    sleep(ms: number): Promise<void>;
}

const DEFINITION_LAYOUT_ID = 'entropiaflow.layout-definition';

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
    return layoutWindowData(viewId, { layoutSnapshotIds: id, ...(originOverlayId ? { layoutSnapshotKey: `overlay:${originOverlayId}` } : {}) }, requestId, originPid);
}

function conversationWindowData(id: string, requestId?: string, originPid?: number, viewId?: string) {
    if (!viewId) throw new Error('Select a Customization chat in Settings.');
    return layoutWindowData(viewId, { conversationTarget: id }, requestId, originPid, 480);
}

function layoutEditorUrl(id: string, requestId?: string, originPid?: number, mode?: 'chat'): string {
    return `/layoutEditor.html?id=${encodeURIComponent(id)}${mode === 'chat' ? '&mode=chat' : ''}${requestId ? `&openRequest=${encodeURIComponent(requestId)}` : ''}${Number.isSafeInteger(originPid) && originPid! > 0 ? `&originPid=${originPid}` : ''}`;
}

function editorOpenResultKey(requestId: string): string { return `eor-${requestId}`; }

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

export { ConversationOpenHandshake, DEFINITION_LAYOUT_ID, layoutWindowData, definitionWindowData, conversationWindowData, editorOpenResultKey, layoutEditorUrl, openEditorForSelection, requestEditorOpen };
