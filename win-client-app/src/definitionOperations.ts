import { requestEditorOpen } from './editorOpen';
import { overlayCloneSwitchKey } from './overviewClone';

export type DefinitionOperation = 'overlay' | 'clone' | 'export' | 'trash' | 'rename' | 'author' | 'copy';

/** Platform and window operations supplied by the Definition overlay. */
export interface DefinitionOperationsApi {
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
    setTarget(id: string): Promise<void>;
    leave(): Promise<void>;
    isCurrent(id: string): boolean;
    onBusy(busy: boolean): void;
    onError(message: string): void;
}

/** Serialize window actions and wait for the main process to confirm mutations. */
export function createDefinitionOperations(api: DefinitionOperationsApi) {
    let busy = false;
    const request = (id: string, type: string, payload: Record<string, unknown>, timeoutMessage: string) =>
        requestEditorOpen(id, api.uuid(), {
            read: api.read, remove: api.remove, sleep: api.sleep,
            send: (target, requestId) => api.send(type, { ...payload, id: target, requestId }),
        }, 15000, timeoutMessage);

    async function execute(command: DefinitionOperation, id: string, originPid?: number, value?: string): Promise<void> {
        if (busy) return;
        busy = true; api.onBusy(true); api.onError('');
        try {
            const layout = await api.loadLayout(id);
            if (!layout) throw new Error('This layout is no longer available.');
            if (layout.readonly && (command === 'trash' || command === 'rename' || command === 'author')) throw new Error('This layout is read-only.');
            const origin = Number.isSafeInteger(originPid) && originPid! > 0 ? originPid : undefined;
            if (command === 'copy') await api.copy(value ?? '');
            else if (command === 'overlay') await request(id, 'focus-or-open-layout-overlay', { originPid: origin }, 'The overlay did not confirm it opened or received focus.');
            else if (command === 'rename') await request(id, 'rename-layout-from-overview', { name: value ?? '' }, 'The rename could not be confirmed. Check the layout before retrying.');
            else if (command === 'author') await request(id, 'assign-layout-author', {}, 'The author assignment could not be confirmed.');
            else if (command === 'export') await api.download(`${layout.name.replace(/[^a-z0-9_-]+/gi, '-')}.json`, await api.exportLayout(id));
            else if (command === 'trash') {
                await request(id, 'delete-layout-from-overview', {}, 'The trash action could not be confirmed. Check Trash before retrying.');
                if (api.isCurrent(id)) await api.leave();
            } else if (command === 'clone') {
                const copy = api.uuid();
                await request(copy, 'clone-layout-from-overview', { sourceId: id }, 'The copy could not be confirmed. Check layout management before retrying.');
                if (!api.isCurrent(id)) throw new Error('The copy was created, but the original view changed. Open the copy from layout management.');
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
                if (api.isCurrent(id)) {
                    try { await api.setTarget(copy); }
                    catch (error) { throw new Error(`The copy was created, but its Definition could not be shown. Open the copy from layout management. ${error instanceof Error ? error.message : String(error)}`); }
                }
            }
        } catch (error) {
            api.onError(error instanceof Error ? error.message : String(error));
        } finally { busy = false; api.onBusy(false); }
    }
    return { execute };
}
