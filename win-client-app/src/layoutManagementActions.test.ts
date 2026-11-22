import { describe, expect, it } from 'bun:test';
import { createLayoutManagementActions, handlesLayoutManagementAction, layoutSettingChange, type LayoutManagementApi } from './layoutManagementActions';
import { compactCopy } from '../../chrome-extension/src/stream/compactCopy';

function fixture(readonly = false) {
    const calls: Array<[string, unknown]> = [];
    let next = 0;
    const state: Record<string, string> = { selected: 'original' };
    const api: LayoutManagementApi = {
        send: async (type, payload) => { calls.push([type, payload]); },
        read: async () => JSON.stringify({ ok: true }),
        write: async (key, value) => { calls.push([key, JSON.parse(value)]); },
        remove: async () => {}, sleep: async () => {}, uuid: () => `id-${++next}`,
        loadLayout: async () => ({ name: 'Original layout', readonly }), exportLayout: async () => '{}',
        download: async (name, json) => { calls.push(['download', { name, json }]); },
        copy: async value => { calls.push(['copy', value]); }, close: async () => { calls.push(['close', true]); },
        getState: key => state[key], setState: async (key, value) => { state[key] = value; calls.push(['state', { key, value }]); },
        isActive: () => true, setBusy: value => { calls.push(['busy', value]); },
        selectLayout: async id => { calls.push(['select', id]); },
        switchRole: async role => { calls.push(['role', role]); },
        toggleFavorite: async (id, role) => { calls.push(['favorite', { id, role }]); },
        createLayout: async () => { calls.push(['create', true]); }, importLayout: async () => { calls.push(['import', true]); },
        restoreLayout: async id => { calls.push(['restore', id]); }, purgeLayout: async id => { calls.push(['purge', id]); },
        designAction: async (type, id) => { calls.push(['design', { type, id }]); },
        selectConversation: async id => { calls.push(['conversation-target', id]); },
        conversationAction: async (type, payload) => { calls.push([type, payload]); },
        conversationVoice: (type, id) => { calls.push(['voice', { type, id }]); },
    };
    return { api, calls, state };
}

describe('generic layout management actions', () => {
    it('restores the complete compressed value before copying', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture();
        const value = 'owned item \u2603 '.repeat(10000);
        const compact = await compactCopy(value);
        // ============================================================================
        // ACT
        // ============================================================================
        await createLayoutManagementActions(api).execute({ type: 'copy', name: 'inventory', value: compact.value, unit: 'gzip' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(compact.compressed).toBe(true);
        expect(calls).toContainEqual(['copy', value]);
    });
    it('opens chat for the requested read-only target with its associated overlay and reports failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture(true);
        const actions = createLayoutManagementActions(api);
        // ============================================================================
        // ACT
        // ============================================================================
        await actions.execute({ type: 'layout-chat', name: 'original' }, 123);
        api.read = async () => JSON.stringify({ ok: false, error: 'Chat unavailable' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(handlesLayoutManagementAction('layout-chat')).toBe(true);
        expect(calls).toContainEqual(['open-layout-chat', { id: 'original', requestId: 'id-1', originPid: 123 }]);
        await expect(actions.execute({ type: 'layout-chat', name: 'original' })).rejects.toThrow('Chat unavailable');
    });
    it('validates settings and parses list values', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const roles = 'hunter, miner, hunter, ';
        // ============================================================================
        // ACT
        // ============================================================================
        const change = layoutSettingChange('roles', roles);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(change).toEqual({ roles: ['hunter', 'miner'] });
        expect(() => layoutSettingChange('author', 'Someone')).toThrow();
        expect(() => layoutSettingChange('name', '  ')).toThrow();
        expect(() => layoutSettingChange('resizeMode', 'invalid')).toThrow();
        expect(() => layoutSettingChange('purpose', 'invalid')).toThrow();
    });
    it('sends a settings edit and rejects read-only targets', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture();
        const readonly = fixture(true);
        // ============================================================================
        // ACT
        // ============================================================================
        await createLayoutManagementActions(api).execute({ type: 'layout-settings', name: 'original', unit: 'description', value: 'Updated' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toContainEqual(['set-layout-settings', { id: 'original', requestId: 'id-1', field: 'description', value: 'Updated' }]);
        await expect(createLayoutManagementActions(readonly.api).execute({ type: 'layout-settings', name: 'original', unit: 'description', value: 'Updated' })).rejects.toThrow('read-only');
    });
    it('dispatches the role switch before busy state while guarding the action', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture();
        let release!: () => void;
        const pending = new Promise<void>(resolve => { release = resolve; });
        api.switchRole = async role => { calls.push(['role', role]); await pending; };
        const actions = createLayoutManagementActions(api);
        // ============================================================================
        // ACT
        // ============================================================================
        const switching = actions.execute({ type: 'layout-role', name: 'hunter', unit: 'activeOverlayRole' });
        const beforeCompletion = [...calls];
        await expect(actions.execute({ type: 'layout-role', name: 'trader' })).rejects.toThrow('already in progress');
        release(); await switching;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeCompletion).toEqual([['role', 'hunter'], ['busy', true]]);
        expect(calls.slice(-2)).toEqual([['state', { key: 'activeOverlayRole', value: 'hunter' }], ['busy', false]]);
    });
    it('opens a client-local skill scanner from a chooser action', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture();
        api.loadLayout = async id => id === 'entropiaflow.client.skill-scanner' ? { name: 'Skill Scanner', readonly: true } : undefined;
        // ============================================================================
        // ACT
        // ============================================================================
        await createLayoutManagementActions(api).execute({ type: 'layout-select', name: 'entropiaflow.client.skill-scanner' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toContainEqual(['select', 'entropiaflow.client.skill-scanner']);
    });
    it('allows any layout to select, inspect, favorite and switch roles', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture();
        const actions = createLayoutManagementActions(api);
        // ============================================================================
        // ACT
        // ============================================================================
        await actions.execute({ type: 'layout-select', name: 'original' });
        await actions.execute({ type: 'layout-open-new', name: 'original' });
        await actions.execute({ type: 'layout-definition', name: 'original' });
        await actions.execute({ type: 'layout-favorite', name: 'original', value: 'hunter' });
        await actions.execute({ type: 'layout-role', name: 'hunter', unit: 'activeOverlayRole' });
        await actions.execute({ type: 'layout-restore', name: 'removed' });
        await actions.execute({ type: 'design-select', name: 'dark' });
        await actions.execute({ type: 'conversation-select', name: 'original' });
        await actions.execute({ type: 'conversation-send', name: 'original', value: ' hello ' });
        await actions.execute({ type: 'conversation-clear', name: 'original' });
        await actions.execute({ type: 'conversation-voice-start', name: 'original' });
        await actions.execute({ type: 'conversation-voice-stop', name: 'original' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toContainEqual(['select', 'original']);
        expect(calls.some(([type]) => type === 'open-new-layout-overlay')).toBe(true);
        expect(calls).toContainEqual(['favorite', { id: 'original', role: 'hunter' }]);
        expect(calls).toContainEqual(['role', 'hunter']);
        expect(calls).toContainEqual(['state', { key: 'activeOverlayRole', value: 'hunter' }]);
        expect(calls).toContainEqual(['restore', 'removed']);
        expect(calls).toContainEqual(['design', { type: 'design-select', id: 'dark' }]);
        expect(calls).toContainEqual(['conversation-target', 'original']);
        expect(calls).toContainEqual(['layout-agent-message', { id: 'original', input: 'hello', timing: { requestId: expect.any(String), submittedAt: expect.any(Number) } }]);
        expect(calls).toContainEqual(['clear-layout-conversation', { id: 'original' }]);
        expect(calls).toContainEqual(['voice', { type: 'start', id: 'original' }]);
        expect(calls).toContainEqual(['voice', { type: 'stop', id: 'original' }]);
        expect(calls.some(([type]) => type === 'edit-layout')).toBe(true);
    });
    it('timestamps a Definition request before loading its layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture();
        let release!: () => void, started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const loading = new Promise<void>(resolve => { started = resolve; });
        api.loadLayout = async () => { started(); await gate; return { name: 'Original layout' }; };
        const before = Date.now();
        // ============================================================================
        // ACT
        // ============================================================================
        const operation = createLayoutManagementActions(api).execute({ type: 'layout-definition', name: 'original' }, 123);
        await loading;
        const whileLoading = Date.now();
        release();
        await operation;
        // ============================================================================
        // ASSERT
        // ============================================================================
        const payload = calls.find(([type]) => type === 'edit-layout')?.[1] as { requestedAt: number; originPid: number };
        expect(payload.originPid).toBe(123);
        expect(payload.requestedAt).toBeGreaterThanOrEqual(before);
        expect(payload.requestedAt).toBeLessThanOrEqual(whileLoading);
    });
    it('clones and switches the originating overlay before updating the requesting layout state', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls, state } = fixture();
        // ============================================================================
        // ACT
        // ============================================================================
        await createLayoutManagementActions(api).execute({ type: 'layout-clone', name: 'original', unit: 'selected' }, 123);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls[1]).toMatchObject(['clone-layout-from-overview', { sourceId: 'original', id: 'id-1' }]);
        expect(calls[2][0]).toBe('clone-switch-123');
        expect(calls[2][1]).toMatchObject({ sourceId: 'original', id: 'id-1' });
        expect(state.selected).toBe('id-1');
        expect(calls.at(-1)).toEqual(['busy', false]);
    });

    it('rejects readonly edits and keeps selected state if deletion fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = fixture(true);
        const second = fixture();
        second.api.read = async () => JSON.stringify({ error: 'Could not delete' });
        // ============================================================================
        // ACT
        // ============================================================================
        const readonly = await createLayoutManagementActions(first.api).execute({ type: 'layout-delete', name: 'original', unit: 'selected' }).catch(error => error);
        const failed = await createLayoutManagementActions(second.api).execute({ type: 'layout-delete', name: 'original', unit: 'selected' }).catch(error => error);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readonly.message).toContain('read-only');
        expect(failed.message).toContain('Could not delete');
        expect(first.calls.some(([type]) => type === 'delete-layout-from-overview')).toBe(false);
        expect(second.state.selected).toBe('original');
        expect(second.calls.at(-1)).toEqual(['busy', false]);
    });

    it('closes only after a confirmed delete while the original selection is current', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const success = fixture();
        const failure = fixture();
        failure.api.read = async () => JSON.stringify({ error: 'Could not delete' });
        // ============================================================================
        // ACT
        // ============================================================================
        await createLayoutManagementActions(success.api).execute({ type: 'layout-delete', name: 'original', unit: 'selected', closeOnSuccess: true });
        await createLayoutManagementActions(failure.api).execute({ type: 'layout-delete', name: 'original', unit: 'selected', closeOnSuccess: true }).catch(() => {});
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(success.calls.findIndex(([type]) => type === 'close')).toBeGreaterThan(success.calls.findIndex(([type]) => type === 'delete-layout-from-overview'));
        expect(failure.calls.some(([type]) => type === 'close')).toBe(false);
        expect(failure.state.selected).toBe('original');
    });

    it('passes copy and rename text as data without interpreting action delimiters', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture();
        const value = 'hello;set:other=1 & <b>"';
        const actions = createLayoutManagementActions(api);
        // ============================================================================
        // ACT
        // ============================================================================
        await actions.execute({ type: 'copy', name: '', value });
        await actions.execute({ type: 'layout-rename', name: 'original', value });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(handlesLayoutManagementAction('layout-rename')).toBe(true);
        expect(handlesLayoutManagementAction('arbitrary')).toBe(false);
        expect(calls).toContainEqual(['copy', value]);
        expect(calls.find(([type]) => type === 'rename-layout-from-overview')?.[1]).toMatchObject({ id: 'original', name: value });
    });

    it('saves specification text as data and rejects edits to a read-only target', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const editable = fixture(), readonly = fixture(true);
        const specification = '## Purpose\nShow <loot>; set:ignored=1';
        // ============================================================================
        // ACT
        // ============================================================================
        await createLayoutManagementActions(editable.api).execute({ type: 'layout-specification', name: 'original', value: specification });
        const error = await createLayoutManagementActions(readonly.api).execute({ type: 'layout-specification', name: 'original', value: specification }).catch(failure => failure);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(editable.calls.find(([type]) => type === 'set-layout-specification')?.[1]).toMatchObject({ id: 'original', specification });
        expect(error.message).toContain('read-only');
        expect(readonly.calls.some(([type]) => type === 'set-layout-specification')).toBe(false);
    });

    it('reports a created copy when the requesting view can no longer update', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, state } = fixture();
        api.setState = async () => { throw new Error('storage unavailable'); };
        // ============================================================================
        // ACT
        // ============================================================================
        const error = await createLayoutManagementActions(api).execute({ type: 'layout-clone', name: 'original', unit: 'selected' }).catch(failure => failure);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(error.message).toContain('copy was created');
        expect(error.message).toContain('storage unavailable');
        expect(state.selected).toBe('original');
    });
});

it('routes module actions and releases busy state after a failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { api, calls } = fixture();
    api.moduleAction = async (type, id) => {
        calls.push(['module', { type, id }]);
        if (type === 'module-save') throw new Error('Invalid module');
    };
    const actions = createLayoutManagementActions(api);
    // ============================================================================
    // ACT
    // ============================================================================
    const failure = actions.execute({ type: 'module-save', name: 'example' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(failure).rejects.toThrow('Invalid module');
    await actions.execute({ type: 'module-delete', name: 'example' });
    expect(calls).toContainEqual(['module', { type: 'module-save', id: 'example' }]);
    expect(calls).toContainEqual(['module', { type: 'module-delete', id: 'example' }]);
    expect(calls.at(-1)).toEqual(['busy', false]);
});
