import { describe, expect, it } from 'bun:test';
import { ConversationOpenHandshake, DEFINITION_LAYOUT_ID, definitionWindowData, editorOpenResultKey, layoutEditorUrl, openEditorForSelection, requestEditorOpen } from './editorOpen';

describe('opening a layout overview from management', () => {
    it('requires the selected Definition layout instead of using a hidden fallback', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const target = 'layout';
        // ============================================================================
        // ACT / ASSERT
        // ============================================================================
        expect(() => definitionWindowData(target)).toThrow('Select a Layout Definition in Settings.');
    });
    it('reproduces the old readiness gate timing out when the target is absent from a stream snapshot', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const initialState = { conversationTarget: 'target' };
        const snapshot: Record<string, string> = { __definitionId: 'entropiaflow.layout-conversation' };
        const chatIsVisibleAndReady = true;
        // ============================================================================
        // ACT
        // ============================================================================
        const oldGateAcknowledges = chatIsVisibleAndReady && Object.entries(initialState).every(([key, value]) => snapshot[key] === value);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(oldGateAcknowledges).toBe(false);
    });
    it('acknowledges chat only after the requested target loads and its initial state is saved', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const results: string[] = [];
        const handshake = new ConversationOpenHandshake('target', error => results.push(error ?? 'ready'));
        // ============================================================================
        // ACT
        // ============================================================================
        handshake.ready('other'); handshake.ready('target');
        const beforeSave = [...results];
        handshake.saved(); handshake.ready('target');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeSave).toEqual([]);
        expect(results).toEqual(['ready']);
    });
    it('reports initialization failure without later claiming readiness', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const results: string[] = [];
        const handshake = new ConversationOpenHandshake('target', error => results.push(error ?? 'ready'));
        // ============================================================================
        // ACT
        // ============================================================================
        handshake.fail('Save failed'); handshake.ready('target'); handshake.saved();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual(['Save failed']);
    });
    it('opens the Definition layout in an independent overlay with its target and origin', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const target = 'entropiaflow.hunt';
        const request = '11111111-1111-4111-8111-111111111111';

        // ============================================================================
        // ACT
        // ============================================================================
        const opened = definitionWindowData(target, request, 123, 'origin-overlay', DEFINITION_LAYOUT_ID);
        const unassociated = definitionWindowData(target, undefined, -1, undefined, DEFINITION_LAYOUT_ID);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(opened.layoutId).toBe(DEFINITION_LAYOUT_ID);
        expect(opened.initialState).toEqual({ layoutSnapshotIds: target, layoutSnapshotKey: 'overlay:origin-overlay' });
        expect(opened.originPid).toBe(123);
        expect(opened.openRequest).toBe(request);
        expect(unassociated.originPid).toBeUndefined();
        expect(unassociated.openRequest).toBeUndefined();
    });
    it('uses a readiness key accepted by Neutralino storage', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const id = '11111111-1111-4111-8111-111111111111';

        // ============================================================================
        // ACT
        // ============================================================================
        const key = editorOpenResultKey(id);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(key).toMatch(/^[a-zA-Z\-_0-9]{1,50}$/);
    });
    it('associates an overview with only its originating overlay', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const id = 'original layout';
        // ============================================================================
        // ACT
        // ============================================================================
        const url = layoutEditorUrl(id, 'request', 123);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(url).toBe('/layoutEditor.html?id=original%20layout&openRequest=request&originPid=123');
        expect(layoutEditorUrl(id)).not.toContain('originPid');
        expect(layoutEditorUrl(id, 'request', 123, 'chat')).toBe('/layoutEditor.html?id=original%20layout&mode=chat&openRequest=request&originPid=123');
    });
    it('selects the current layout only after the editor confirms it opened', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        let release!: () => void;
        const ready = new Promise<void>(resolve => { release = resolve; });

        // ============================================================================
        // ACT
        // ============================================================================
        const action = openEditorForSelection('layout', { open: async () => { events.push('open'); await ready; }, isCurrent: () => true, select: id => events.push(`select:${id}`), error: () => events.push('error') });
        expect(events).toEqual(['open']);
        release(); await action;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['open', 'select:layout']);
    });

    it('leaves the menu open and reports an editor launch failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];

        // ============================================================================
        // ACT
        // ============================================================================
        await openEditorForSelection('layout', { open: async () => { throw new Error('Launch failed'); }, isCurrent: () => true, select: () => events.push('select'), error: error => events.push((error as Error).message) });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['Launch failed']);
    });

    it('does not select a layout if the user left the management view', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let selected = false;

        // ============================================================================
        // ACT
        // ============================================================================
        await openEditorForSelection('layout', { open: async () => {}, isCurrent: () => false, select: () => { selected = true; }, error: () => {} });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected).toBe(false);
    });

    it('sends a correlated request and waits for the editor readiness response', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: any[] = []; const removed: string[] = [];
        const requestId = '11111111-1111-4111-8111-111111111111';
        const api = { send: async (id: string, request: string) => { messages.push({ id, request }); }, read: async () => JSON.stringify({ ok: true }), remove: async (key: string) => { removed.push(key); }, sleep: async () => {} };

        // ============================================================================
        // ACT
        // ============================================================================
        await requestEditorOpen('layout', requestId, api);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toEqual([{ id: 'layout', request: requestId }]);
        expect(removed).toEqual([`eor-${requestId}`]);
    });

    it('reports a launch error and removes its response', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const removed: string[] = [];
        const api = { send: async () => {}, read: async () => JSON.stringify({ error: 'Launch failed' }), remove: async (key: string) => { removed.push(key); }, sleep: async () => {} };

        // ============================================================================
        // ACT
        // ============================================================================
        const request = requestEditorOpen('layout', 'request', api);

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(request).rejects.toThrow('Launch failed');
        expect(removed).toEqual(['eor-request']);
    });

    it('times out if no editor reports readiness', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const removed: string[] = [];
        const api = { send: async () => {}, read: async () => { throw { code: 'NE_ST_NOSTKEX' }; }, remove: async (key: string) => { removed.push(key); }, sleep: async () => {} };

        // ============================================================================
        // ACT
        // ============================================================================
        const request = requestEditorOpen('layout', 'request', api, 0);

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(request).rejects.toThrow('did not open in time');
        expect(removed).toEqual(['eor-request']);
    });
});
