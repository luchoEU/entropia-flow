import { describe, expect, it } from 'bun:test';
import { createLayoutManagementActions, handlesLayoutManagementAction, type LayoutManagementApi } from './layoutManagementActions';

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
    };
    return { api, calls, state };
}

describe('generic layout management actions', () => {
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
