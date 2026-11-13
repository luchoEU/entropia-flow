import { describe, expect, it } from 'bun:test';
import { ConversationOpenHandshake, PreparedDefinitionWindow, definitionRenderData, definitionOpenReady, definitionSwitchPreview, openingRenderAcknowledged, invalidatesOpeningPreview, DEFINITION_LAYOUT_ID, definitionWindowData, editorOpenResultKey, layoutEditorUrl, openEditorForSelection, requestEditorOpen } from './editorOpen';
import { definitionSystemLayout } from './definitionLayout';

describe('opening a layout overview from management', () => {
    it('immediately derives the selected built-in Definition without using stale target controls', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = definitionSystemLayout();
        const live = { __definitionId: DEFINITION_LAYOUT_ID, layoutSnapshotIds: 'a', definitionFixedTarget: '1', layoutCatalog: [{ id: DEFINITION_LAYOUT_ID, formulaJavaScript: layout.formulaJavaScript }, { id: 'a', name: 'Original', readonly: true }, { id: 'b', name: 'Copy', clonedFrom: 'a' }], layoutSnapshots: {}, targetId: 'a', readonly: true };
        // ============================================================================
        // ACT
        // ============================================================================
        const copy = definitionSwitchPreview(layout, live, { layoutSnapshotIds: 'b', definitionEditing: null });
        const original = copy && definitionSwitchPreview(layout, copy, { layoutSnapshotIds: 'a' });
        const custom = definitionSwitchPreview({ ...layout, htmlTemplate: 'custom' }, live, { layoutSnapshotIds: 'b' });
        const styled = definitionSwitchPreview({ ...layout, cssTemplate: ':root{color:red}\n' + layout.cssTemplate }, live, { layoutSnapshotIds: 'b' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(copy?.targetId).toBe('b');
        expect(copy?.readonly).toBe(false);
        expect(original?.targetId).toBe('a');
        expect(original?.readonly).toBe(true);
        expect(custom).toBeUndefined();
        expect(styled?.targetId).toBe('b');
    });
    it('accepts the equivalent saved built-in formula with literal Unicode characters', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = definitionSystemLayout();
        const savedFormula = layout.formulaJavaScript.replaceAll('\\u2026', '…').replaceAll('\\u00A0', ' ').replaceAll('\\u2514', '└');
        const compiledFormula = savedFormula.replaceAll('…', '\\u2026').replaceAll(' ', '\\u00A0').replaceAll('└', '\\u2514');
        const equivalent = layout.formulaJavaScript === savedFormula ? compiledFormula : savedFormula;
        const live = { __definitionId: DEFINITION_LAYOUT_ID, layoutCatalog: [{ id: DEFINITION_LAYOUT_ID, formulaJavaScript: equivalent }, { id: 'a', name: 'A' }, { id: 'b', name: 'B' }], layoutSnapshots: {}, layoutSnapshotIds: 'a' };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = definitionSwitchPreview(layout, live, { layoutSnapshotIds: 'b' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(equivalent).not.toBe(layout.formulaJavaScript);
        expect(result?.targetId).toBe('b');
    });
    it('does not present the previous target variables as those of the newly selected target', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = definitionSystemLayout();
        const live = { __definitionId: DEFINITION_LAYOUT_ID, layoutSnapshotIds: 'a', definitionSection_variables: '1', layoutSnapshotKey: 'overlay:origin', layoutCatalog: [{ id: DEFINITION_LAYOUT_ID, formulaJavaScript: layout.formulaJavaScript }, { id: 'a', name: 'A' }, { id: 'b', name: 'B' }], layoutSnapshots: { 'overlay:origin': { definitionId: 'a', referencedVariables: [{ name: 'secret', source: 'local', value: 'old' }] } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const preview = definitionSwitchPreview(layout, live, { layoutSnapshotIds: 'b' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        const variables = preview?.sections.find((section: any) => section.key === 'variables').variables;
        expect(variables.rows).toEqual([]);
        expect(variables.rowStatus).toBe('Loading variables…');
        expect(preview?.targetId).toBe('b');
    });
    it('uses a matching target snapshot when the associated overlay shows another target', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = definitionSystemLayout();
        const live = { __definitionId: DEFINITION_LAYOUT_ID, layoutSnapshotIds: 'a', definitionSection_variables: '1', layoutSnapshotKey: 'overlay:origin', layoutCatalog: [{ id: DEFINITION_LAYOUT_ID, formulaJavaScript: layout.formulaJavaScript }, { id: 'a', name: 'A' }, { id: 'b', name: 'B' }], layoutSnapshots: { 'overlay:origin': { definitionId: 'a', referencedVariables: [] }, b: { definitionId: 'b', referencedVariables: [{ name: 'count', source: 'local', value: '42', description: '' }] } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const preview = definitionSwitchPreview(layout, live, { layoutSnapshotIds: 'b' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        const variables = preview?.sections.find((section: any) => section.key === 'variables').variables;
        expect(variables.rows).toEqual([expect.objectContaining({ name: 'count', value: '42' })]);
        expect(variables.rowStatus).not.toBe('Loading variables…');
    });
    it('acknowledges a displayed preview only after initialization succeeds', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pending = { matching: true, sized: true, liveReady: false, preview: true, initialized: false };
        // ============================================================================
        // ACT
        // ============================================================================
        const beforeInitialization = openingRenderAcknowledged(pending);
        const afterInitialization = openingRenderAcknowledged({ ...pending, initialized: true });
        const otherLayout = openingRenderAcknowledged({ ...pending, initialized: true, matching: false });
        const unsized = openingRenderAcknowledged({ ...pending, initialized: true, sized: false });
        const live = openingRenderAcknowledged({ ...pending, preview: false, liveReady: true });
        const failed = openingRenderAcknowledged({ ...pending, initialized: true, previewShown: true, failed: true });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeInitialization).toBe(false);
        expect(afterInitialization).toBe(true);
        expect(otherLayout).toBe(false);
        expect(unsized).toBe(false);
        expect(live).toBe(true);
        expect(failed).toBe(false);
    });
    it('remembers a displayed preview while its state initializes and the user changes a selector', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previewWasDisplayed = true;
        const initializationFinished = true;
        // ============================================================================
        // ACT
        // ============================================================================
        const acknowledged = openingRenderAcknowledged({ matching: true, sized: true, liveReady: false, preview: false, previewShown: previewWasDisplayed, initialized: initializationFinished });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(acknowledged).toBe(true);
    });
    it('discards an opening preview when a comparison selector changes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = { layoutDiffTarget: 'hunt', layoutDiffFirst: 'v4', layoutDiffSecond: 'v5' };
        // ============================================================================
        // ACT
        // ============================================================================
        const selectorChanged = invalidatesOpeningPreview(state, 'layoutDiffFirst');
        const targetChanged = invalidatesOpeningPreview(state, { layoutDiffTarget: 'other' });
        const unrelated = invalidatesOpeningPreview(state, 'background');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selectorChanged).toBe(true);
        expect(targetChanged).toBe(true);
        expect(unrelated).toBe(false);
    });
    it('leases only a connected prepared window once and rejects stale arrivals', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pool = new PreparedDefinitionWindow();
        // ============================================================================
        // ACT
        // ============================================================================
        const first = pool.begin('first');
        const duplicate = pool.begin('second');
        const stale = pool.identified('other', 11);
        const identified = pool.identified('first', 11);
        const disconnected = pool.take(() => false);
        const leased = pool.take(() => true);
        const repeated = pool.take(() => true);
        const next = pool.begin('second');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([first, duplicate, stale, identified]).toEqual([true, false, false, true]);
        expect(disconnected).toBeUndefined();
        expect(leased).toBe(11);
        expect(repeated).toBeUndefined();
        expect(next).toBe(true);
    });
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
    it('uses matching preview data only until matching live data arrives', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = { layoutSnapshotIds: 'hunt', definitionFixedTarget: '1' };
        const preview = { targetId: 'hunt', hasTarget: true, fixedTarget: true, value: 'published' };
        const waiting = { targetId: '', hasTarget: false };
        const live = { targetId: 'hunt', hasTarget: true, fixedTarget: true, value: 'new' };
        // ============================================================================
        // ACT
        // ============================================================================
        const initial = definitionRenderData(state, preview, waiting);
        const current = definitionRenderData(state, preview, live);
        const failure = definitionRenderData(state, preview, { __layoutError: 'Failed' });
        const mismatch = definitionRenderData(state, { ...preview, targetId: 'other' }, waiting);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial).toEqual({ data: preview, preview: true });
        expect(current).toEqual({ data: live, preview: false });
        expect(failure).toEqual({ data: { __layoutError: 'Failed' }, preview: false });
        expect(mismatch).toEqual({ data: waiting, preview: false });
    });
    it('shows the requested comparison preview until the matching independent overlay data arrives', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = { layoutDiffTarget: 'hunt', layoutDiffFirst: 'v4', layoutDiffSecond: 'v5' };
        const preview = { ...state, layoutVersionData: { targetName: 'Hunt', changes: ['change'] } };
        const uninitialized = { layoutDiffTarget: '', layoutDiffFirst: '', layoutDiffSecond: '' };
        const live = { ...state, layoutVersionData: { targetName: 'Hunt', changes: ['updated'] } };
        // ============================================================================
        // ACT
        // ============================================================================
        const initial = definitionRenderData(state, preview, uninitialized);
        const updated = definitionRenderData(state, preview, live);
        const unrelated = definitionRenderData(state, { ...preview, layoutDiffTarget: 'other' }, uninitialized);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial).toEqual({ data: preview, preview: true });
        expect(updated).toEqual({ data: live, preview: false });
        expect(unrelated).toEqual({ data: uninitialized, preview: false });
    });
    it('acknowledges the rendered Definition target when raw state fields are omitted', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = { layoutSnapshotIds: 'hunt', definitionFixedTarget: '1', layoutSnapshotKey: 'overlay:origin' };
        const rendered = { targetId: 'hunt', hasTarget: true, fixedTarget: true };
        // ============================================================================
        // ACT
        // ============================================================================
        const ready = definitionOpenReady(state, rendered);
        const wrongTarget = definitionOpenReady(state, { ...rendered, targetId: 'other' });
        const missingTarget = definitionOpenReady(state, { ...rendered, hasTarget: false });
        const error = definitionOpenReady(state, { ...rendered, __layoutError: 'Failed' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ready).toBe(true);
        expect(wrongTarget).toBe(false);
        expect(missingTarget).toBe(false);
        expect(error).toBe(false);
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
        expect(opened.overlayId).toMatch(/^[a-f0-9-]{36}$/);
        expect(unassociated.overlayId).not.toBe(opened.overlayId);
        expect(opened.initialState).toEqual({ layoutSnapshotIds: target, definitionFixedTarget: '1', layoutSnapshotKey: 'overlay:origin-overlay' });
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
