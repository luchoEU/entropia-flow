import { requestEditorOpen } from './editorOpen';
import { overlayCloneSwitchKey } from './overviewClone';
import { restoreCopy } from '../../chrome-extension/src/stream/compactCopy';

/** Actions are available to every layout through data-stream-action. */
export type LayoutManagementAction = { type: string; name: string; value?: string; unit?: string; closeOnSuccess?: boolean };
const supported = new Set(['account-sign-in', 'module-save', 'module-delete', 'conversation-select', 'conversation-send', 'conversation-clear', 'conversation-voice-start', 'conversation-voice-stop', 'design-create', 'design-import', 'design-select', 'design-view', 'design-edit', 'design-clone', 'design-export', 'design-delete', 'design-restore', 'design-purge', 'layout-purpose', 'layout-settings', 'layout-create', 'layout-import', 'layout-restore', 'layout-purge', 'layout-select', 'layout-definition', 'layout-chat', 'layout-role', 'layout-favorite', 'layout-open', 'layout-open-new', 'layout-clone', 'layout-delete', 'layout-export', 'layout-rename', 'layout-specification', 'layout-author', 'copy']);
export function layoutSettingChange(field: string, value: string): Record<string, string | string[]> {
    if (!['name', 'description', 'purpose', 'roles', 'dependencies', 'resizeMode'].includes(field)) throw new Error('Invalid layout setting.');
    if (field === 'name' && !value.trim()) throw new Error('Name cannot be empty.');
    if (field === 'purpose' && !['normal', 'chooser', 'customization-chat', 'layout-definition'].includes(value)) throw new Error('Invalid layout purpose.');
    if (field === 'resizeMode' && !['scale', 'reflow'].includes(value)) throw new Error('Invalid resize mode.');
    return { [field]: field === 'roles' || field === 'dependencies' ? [...new Set(value.split(',').map(item => item.trim()).filter(Boolean))] : value };
}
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
    signIn(): Promise<void>;
    getState(key: string): unknown;
    setState(key: string, value: string): Promise<void>;
    isActive(): boolean;
    setBusy(busy: boolean): void;
    selectLayout(id: string): Promise<void>;
    switchRole(role: string): Promise<void>;
    toggleFavorite(id: string, role: string): Promise<void>;
    createLayout(): Promise<void>;
    importLayout(): Promise<void>;
    restoreLayout(id: string): Promise<void>;
    purgeLayout(id: string): Promise<void>;
    designAction(type: string, id: string): Promise<void>;
    moduleAction?(type: string, id: string): Promise<void>;
    selectConversation(id: string): Promise<void>;
    conversationAction(type: string, payload: Record<string, unknown>): Promise<void>;
    conversationVoice(type: 'start' | 'stop', id: string): void;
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
        const requestedAt = action.type === 'layout-definition' ? Date.now() : undefined;
        if (!handlesLayoutManagementAction(action.type)) throw new Error('This action is unavailable.');
        if (busy) throw new Error('A layout action is already in progress.');
        busy = true;
        try {
            if (action.type === 'layout-role') {
                const switching = api.switchRole(action.name);
                api.setBusy(true);
                await switching;
                if (action.unit && /^[A-Za-z_$][\w$]*$/.test(action.unit) && api.isActive()) await api.setState(action.unit, action.name);
                return;
            }
            api.setBusy(true);
            if (action.type === 'account-sign-in') { await api.signIn(); return; }
            if (action.type === 'copy') { await api.copy(await restoreCopy(action.value ?? '', action.unit === 'gzip')); if (action.closeOnSuccess && api.isActive()) await api.close(); return; }
            if (action.type === 'conversation-select') { await api.selectConversation(action.value ?? action.name); return; }
            if (action.type === 'conversation-send') { const input = (action.value ?? '').trim(); if (input) await api.conversationAction('layout-agent-message', { id: action.name, input, timing: { requestId: crypto.randomUUID(), submittedAt: Date.now() } }); return; }
            if (action.type === 'conversation-clear') { await api.conversationAction('clear-layout-conversation', { id: action.name }); return; }
            if (action.type === 'conversation-voice-start' || action.type === 'conversation-voice-stop') { api.conversationVoice(action.type === 'conversation-voice-start' ? 'start' : 'stop', action.name); return; }
            if (action.type.startsWith('module-')) { if (!api.moduleAction) throw new Error('Module management is unavailable.'); await api.moduleAction(action.type, action.name); return; }
            if (action.type.startsWith('design-')) { await api.designAction(action.type, action.name); return; }
            if (action.type === 'layout-create') { await api.createLayout(); return; }
            if (action.type === 'layout-import') { await api.importLayout(); return; }
            if (action.type === 'layout-restore') { await api.restoreLayout(action.name); return; }
            if (action.type === 'layout-purge') { await api.purgeLayout(action.name); return; }
            const id = action.name;
            const layout = await api.loadLayout(id);
            if (!layout) throw new Error('This layout is no longer available.');
            if (layout.readonly && ['layout-delete', 'layout-rename', 'layout-specification', 'layout-author', 'layout-purpose', 'layout-settings'].includes(action.type)) throw new Error('This layout is read-only.');
            const origin = Number.isSafeInteger(originPid) && originPid! > 0 ? originPid : undefined;
            const stateKey = action.unit && /^[A-Za-z_$][\w$]*$/.test(action.unit) ? action.unit : undefined;
            const targetStillCurrent = () => api.isActive() && (!stateKey || api.getState(stateKey) === id);
            if (action.type === 'layout-select') await api.selectLayout(id);
            else if (action.type === 'layout-definition') await request(id, 'edit-layout', { originPid: origin, requestedAt }, 'The layout Definition did not open.');
            else if (action.type === 'layout-chat') await request(id, 'open-layout-chat', { originPid: origin }, 'The layout chat did not open.');
            else if (action.type === 'layout-favorite') await api.toggleFavorite(id, action.value ?? 'all');
            else if (action.type === 'layout-open-new') await request(id, 'open-new-layout-overlay', { originPid: origin }, 'The new overlay did not confirm it opened.');
            else if (action.type === 'layout-open') await request(id, 'focus-or-open-layout-overlay', { originPid: origin }, 'The overlay did not confirm it opened or received focus.');
            else if (action.type === 'layout-rename') await request(id, 'rename-layout-from-overview', { name: action.value ?? '' }, 'The rename could not be confirmed. Check the layout before retrying.');
            else if (action.type === 'layout-specification') await request(id, 'set-layout-specification', { specification: action.value ?? '' }, 'The specification could not be confirmed.');
            else if (action.type === 'layout-purpose') await request(id, 'set-layout-purpose', { purpose: action.value ?? '' }, 'The purpose could not be confirmed.');
            else if (action.type === 'layout-settings') await request(id, 'set-layout-settings', { field: action.unit, value: action.value ?? '' }, 'The settings update could not be confirmed. Check the layout before retrying.');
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
