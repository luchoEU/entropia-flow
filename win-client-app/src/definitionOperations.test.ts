import { describe, expect, it } from 'bun:test';
import { createDefinitionOperations, type DefinitionOperationsApi } from './definitionOperations';

function fixture(readonly = false) {
    const calls: Array<[string, unknown]> = [];
    let next = 0;
    const api: DefinitionOperationsApi = {
        send: async (type, payload) => { calls.push([type, payload]); },
        read: async () => JSON.stringify({ ok: true }), write: async (key, value) => { calls.push([key, JSON.parse(value)]); },
        remove: async () => {}, sleep: async () => {}, uuid: () => `id-${++next}`,
        loadLayout: async () => ({ name: 'Original layout', readonly }), exportLayout: async () => '{}',
        download: async (name, json) => { calls.push(['download', { name, json }]); },
        copy: async value => { calls.push(['copy', value]); }, setTarget: async id => { calls.push(['target', id]); },
        leave: async () => { calls.push(['leave', true]); }, isCurrent: () => true,
        onBusy: value => { calls.push(['busy', value]); }, onError: value => { if (value) calls.push(['error', value]); },
    };
    return { api, calls };
}

describe('Definition overlay operations', () => {
    it('waits for clone confirmation and switches only the associated overlay before changing target', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture();
        // ============================================================================
        // ACT
        // ============================================================================
        await createDefinitionOperations(api).execute('clone', 'original', 123);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls[1][0]).toBe('clone-layout-from-overview');
        expect(calls[2][0]).toBe('clone-switch-123');
        expect(calls[2][1]).toMatchObject({ sourceId: 'original', id: 'id-1' });
        expect(calls[3]).toEqual(['target', 'id-1']);
        expect(calls.at(-1)).toEqual(['busy', false]);
    });

    it('rejects read-only mutations before sending requests', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture(true);
        // ============================================================================
        // ACT
        // ============================================================================
        await createDefinitionOperations(api).execute('trash', 'builtin');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toContainEqual(['error', 'This layout is read-only.']);
        expect(calls.some(([type]) => type === 'delete-layout-from-overview' || type === 'leave')).toBe(false);
    });

    it('keeps the current view when the confirmed trash request fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { api, calls } = fixture();
        api.read = async () => JSON.stringify({ error: 'Could not delete' });
        // ============================================================================
        // ACT
        // ============================================================================
        await createDefinitionOperations(api).execute('trash', 'original');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toContainEqual(['error', 'Could not delete']);
        expect(calls.some(([type]) => type === 'leave')).toBe(false);
        expect(calls.at(-1)).toEqual(['busy', false]);
    });
});
