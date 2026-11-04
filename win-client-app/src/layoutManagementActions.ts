import { requestEditorOpen } from './editorOpen';
import { overlayCloneSwitchKey } from './overviewClone';

/** Actions are available to every layout through data-stream-action. */
export type LayoutManagementAction = { type: string; name: string; value?: string; unit?: string; closeOnSuccess?: boolean };
const supported = new Set(['layout-open', 'layout-clone', 'layout-delete', 'layout-export', 'layout-rename', 'layout-author', 'copy']);
export function handlesLayoutManagementAction(type: string): boolean { return supported.has(type); }

export interface LayoutManagementApi {
    send(type: string, payload: Record<string, unknown>): Promise<void>;
    read(key: string): Promise<string>;
    write(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
    sleep(ms: number): Promise<void>;
    uuid(): string;
    loadLayout(id: string): Promise<{ name: string; readonly?: boolean } | undefined>;
    exportLayout(id: string): Promise<string>;
    download(name: string, json: string): Promise<void>;
    copy(value: string): Promise<void>;
    close(): Promise<void>;
    getState(key: string): unknown;
    setState(key: string, value: string): Promise<void>;
    isActive(): boolean;
    setBusy(busy: boolean): void;
}

/** Execute confirmed layout actions without attaching behavior to any particular layout. */
export function createLayoutManagementActions(api: LayoutManagementApi) {
    let busy = false;
    const request = (id: string, type: string, payload: Record<string, unknown>, timeoutMessage: string) =>
        requestEditorOpen(id, api.uuid(), {
            read: api.read, remove: api.remove, sleep: api.sleep,
            send: (target, requestId) => api.send(type, { ...payload, id: target, requestId }),
        }, 15000, timeoutMessage);

    async function execute(action: LayoutManagementAction, originPid?: number): Promise<void> {
        if (!handlesLayoutManagementAction(action.type)) throw new Error('This action is unavailable.');
        if (busy) throw new Error('A layout action is already in progress.');
        busy = true;
        api.setBusy(true);
        try {
            if (action.type === 'copy') { await api.copy(action.value ?? ''); if (action.closeOnSuccess && api.isActive()) await api.close(); return; }
            const id = action.name;
            const layout = await api.loadLayout(id);
            if (!layout) throw new Error('This layout is no longer available.');
            if (layout.readonly && ['layout-delete', 'layout-rename', 'layout-author'].includes(action.type)) throw new Error('This layout is read-only.');
            const origin = Number.isSafeInteger(originPid) && originPid! > 0 ? originPid : undefined;
            const stateKey = action.unit && /^[A-Za-z_$][\w$]*$/.test(action.unit) ? action.unit : undefined;
            const targetStillCurrent = () => api.isActive() && (!stateKey || api.getState(stateKey) === id);
            if (action.type === 'layout-open') await request(id, 'focus-or-open-layout-overlay', { originPid: origin }, 'The overlay did not confirm it opened or received focus.');
            else if (action.type === 'layout-rename') await request(id, 'rename-layout-from-overview', { name: action.value ?? '' }, 'The rename could not be confirmed. Check the layout before retrying.');
            else if (action.type === 'layout-author') await request(id, 'assign-layout-author', {}, 'The author assignment could not be confirmed.');
            else if (action.type === 'layout-export') await api.download(`${layout.name.replace(/[^a-z0-9_-]+/gi, '-')}.json`, await api.exportLayout(id));
            else if (action.type === 'layout-delete') {
                await request(id, 'delete-layout-from-overview', {}, 'The trash action could not be confirmed. Check Trash before retrying.');
                if (targetStillCurrent()) {
                    if (action.closeOnSuccess) await api.close();
                    else if (stateKey) await api.setState(stateKey, '');
                }
                return;
            } else if (action.type === 'layout-clone') {
                const copy = api.uuid();
                await request(copy, 'clone-layout-from-overview', { sourceId: id }, 'The copy could not be confirmed. Check layout management before retrying.');
                if (!targetStillCurrent()) throw new Error('The copy was created, but the original view changed. Open the copy from layout management.');
                if (origin) {
                    try {
                        await requestEditorOpen(copy, api.uuid(), {
                            read: api.read, remove: api.remove, sleep: api.sleep,
                            send: (next, requestId) => api.write(overlayCloneSwitchKey(origin), JSON.stringify({ sourceId: id, id: next, requestId, deadline: Date.now() + 14000 })),
                        }, 15000, 'The associated overlay did not confirm the change.');
                    } catch (error) {
                        throw new Error(`The copy was created, but the associated overlay could not switch. Open the copy from layout management. ${error instanceof Error ? error.message : String(error)}`);
                    }
                }
                if (!targetStillCurrent()) throw new Error('The copy was created, but the original view changed. Open the copy from layout management.');
                if (stateKey) {
                    try { await api.setState(stateKey, copy); }
                    catch (error) { throw new Error(`The copy was created, but its view could not be updated. Open it from layout management. ${error instanceof Error ? error.message : String(error)}`); }
                }
            }
            if (action.closeOnSuccess && api.isActive()) await api.close();
        } finally {
            busy = false;
            api.setBusy(false);
        }
    }
    return { execute };
}
