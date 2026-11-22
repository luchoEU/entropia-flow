import { describe, expect, it } from 'bun:test';
import { ConversationOpenHandshake, DefinitionFirstContentTiming, PreparedDefinitionWindow, PreparedInitializationUnknown, deliverPreparedInitialization, commitPreparedInitialization, definitionRenderData, definitionOpenReady, definitionSwitchPreview, definitionRequestExpired, openingRenderAcknowledged, invalidatesOpeningPreview, DEFINITION_LAYOUT_ID, definitionWindowData, withDefinitionPreview, editorOpenResultKey, layoutEditorUrl, openEditorForSelection, requestEditorOpen } from './editorOpen';

it('includes the matching preview in initialization for either window launch path', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const data = definitionWindowData('target', 'request', 123, 'origin', DEFINITION_LAYOUT_ID);
    const preview = { targetId: 'target', hasTarget: true, fixedTarget: true };
    const calls: unknown[][] = [];
    const lookup = (...args: [string, string, string | undefined, Record<string, string>]) => { calls.push(args); return preview; };
    // ============================================================================
    // ACT
    // ============================================================================
    const initialization = withDefinitionPreview(data, 'target', 'origin', lookup);
    const unavailable = withDefinitionPreview(data, 'target', 'origin', () => undefined);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(initialization.definitionPreview).toBe(preview);
    expect(initialization.overlayId).toBe(data.overlayId);
    expect(calls).toEqual([[DEFINITION_LAYOUT_ID, 'target', 'origin', data.initialState]]);
    expect(unavailable.definitionPreview).toBeUndefined();
});

it('uses an acknowledged direct initialization without writing storage', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await deliverPreparedInitialization(() => ({ acknowledged: Promise.resolve(true), settle: () => events.push('settle') }), async () => { events.push('write'); }, () => events.push('wake'), () => events.push('committed'));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe('direct');
    expect(events).toEqual(['settle']);
});

it('writes to the same window after an unconfirmed offer and reports uncertain write failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [];
    const offer = () => ({ acknowledged: Promise.resolve(false), settle: () => events.push('settle') });
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await deliverPreparedInitialization(offer, async () => { events.push('write'); }, () => events.push('wake'), () => events.push('committed'));
    const failure = deliverPreparedInitialization(offer, async () => { throw new Error('storage'); }, () => {}, () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe('storage');
    expect(events).toEqual(['write', 'wake', 'committed', 'wake']);
    await expect(failure).rejects.toBeInstanceOf(PreparedInitializationUnknown);
});

it('wakes the prepared window while its initialization write is pending', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let finish!: () => void;
    const events: string[] = [];
    const write = () => { events.push('write'); return new Promise<void>(resolve => { finish = resolve; }); };
    // ============================================================================
    // ACT
    // ============================================================================
    const pending = commitPreparedInitialization(write, () => { events.push('wake'); });
    const beforeCommit = [...events];
    finish();
    await pending;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeCommit).toEqual(['write', 'wake']);
});

it('preserves write failures when the early wake fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const failure = new Error('storage failed');
    // ============================================================================
    // ACT
    // ============================================================================
    const pending = commitPreparedInitialization(() => Promise.reject(failure), () => { throw new Error('wake failed'); });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(pending).rejects.toBe(failure);
});

it('reports first matching Definition content once from the activation time', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const timing = new DefinitionFirstContentTiming();
    timing.begin(1000, 'definition', { layoutSnapshotIds: 'target', definitionFixedTarget: '1' });
    // ============================================================================
    // ACT
    // ============================================================================
    const shell = timing.take('definition', {}, false, 1100);
    const stateOnly = timing.take('definition', { layoutSnapshotIds: 'target', definitionFixedTarget: '1' }, false, 1150);
    const wrong = timing.take('definition', { targetId: 'other', hasTarget: true, fixedTarget: true }, false, 1200);
    const ready = timing.take('definition', { targetId: 'target', hasTarget: true, fixedTarget: true }, true, 1300);
    const repeat = timing.take('definition', { targetId: 'target', hasTarget: true, fixedTarget: true }, false, 1400);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(shell).toBeUndefined();
    expect(stateOnly).toBeUndefined();
    expect(wrong).toBeUndefined();
    expect(ready).toEqual({ elapsedMs: 300, source: 'published-preview' });
    expect(repeat).toBeUndefined();
});

it('records anonymous first-content milestones once for the active opening', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const timing = new DefinitionFirstContentTiming();
    timing.begin(1000, 'definition', { layoutSnapshotIds: 'target', definitionFixedTarget: '1' });
    // ============================================================================
    // ACT
    // ============================================================================
    timing.mark('other', 'init-received', 1010);
    timing.mark('definition', 'init-received', 1020);
    timing.mark('definition', 'init-received', 1030);
    timing.mark('definition', 'geometry-complete', 1100);
    const result = timing.take('definition', { targetId: 'target', hasTarget: true, fixedTarget: true }, true, 1200);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual({ elapsedMs: 200, source: 'published-preview', stages: { 'init-received': 20, 'geometry-complete': 100 } });
});

it('identifies a catalog preview in the first-content timing', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const timing = new DefinitionFirstContentTiming();
    timing.begin(1000, 'definition', { layoutSnapshotIds: 'target', definitionFixedTarget: '1' });
    // ============================================================================
    // ACT
    // ============================================================================
    const result = timing.take('definition', { targetId: 'target', hasTarget: true, fixedTarget: true, __definitionPreviewSource: 'catalog' }, true, 1200);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual({ elapsedMs: 200, source: 'catalog-preview' });
});

it('ignores a queued frame from a superseded Definition opening', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const timing = new DefinitionFirstContentTiming(), state = { layoutSnapshotIds: 'target', definitionFixedTarget: '1' };
    const data = { targetId: 'target', hasTarget: true, fixedTarget: true };
    timing.begin(1000, 'definition', state);
    const old = timing.current();
    timing.begin(1100, 'definition', state);
    // ============================================================================
    // ACT
    // ============================================================================
    const stale = timing.take('definition', data, true, 1200, old);
    const current = timing.take('definition', data, false, 1250, timing.current());
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(stale).toBeUndefined();
    expect(current).toEqual({ elapsedMs: 150, source: 'live' });
});
import { definitionSystemLayout } from './definitionLayout';

it('expires timed-out Definition requests while retaining fresh and legacy requests', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const now = 100_000;
    // ============================================================================
    // ACT
    // ============================================================================
    const results = [definitionRequestExpired(now - 15_000, now), definitionRequestExpired(now - 14_999, now), definitionRequestExpired(undefined, now), definitionRequestExpired(now + 1, now)];
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(results).toEqual([true, false, false, false]);
});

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
    it('prefers a window’s own snapshots over shared preview data', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = definitionSystemLayout();
        const catalog = [{ id: DEFINITION_LAYOUT_ID, formulaJavaScript: layout.formulaJavaScript }, { id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
        const own = { b: { definitionId: 'b', referencedVariables: [{ name: 'own', source: 'local', value: 'own' }] } };
        const shared = { b: { definitionId: 'b', referencedVariables: [{ name: 'other', source: 'local', value: 'other' }] } };
        const live = { __definitionId: DEFINITION_LAYOUT_ID, layoutSnapshots: own, layoutSnapshotIds: 'a' };
        // ============================================================================
        // ACT
        // ============================================================================
        const preview = definitionSwitchPreview(layout, live, { layoutSnapshotIds: 'b' }, undefined, catalog, shared);
        const updated = definitionSwitchPreview(layout, { __definitionId: DEFINITION_LAYOUT_ID }, { layoutSnapshotIds: 'b', layoutSnapshots: own }, undefined, catalog, shared);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(preview?.layoutSnapshots).toBe(own);
        expect(updated?.layoutSnapshots).toBe(own);
        expect(preview?.sections.find((section: any) => section.key === 'variables').variables.rows[0].name).toBe('own');
    });
    it('restores shared copy values for each target and rejects missing copies', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = definitionSystemLayout();
        const catalog = [{ id: DEFINITION_LAYOUT_ID, formulaJavaScript: layout.formulaJavaScript }, { id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
        const snapshots = Object.fromEntries(['a', 'b'].map(id => [id, { definitionId: id, referencedVariables: [{ name: id, source: 'local', value: 'value', copyValueRef: 0, copyCompressed: true }] }]));
        const live = { __definitionId: DEFINITION_LAYOUT_ID, layoutSnapshotIds: 'a' };
        const copies = ['encoded'];
        // ============================================================================
        // ACT
        // ============================================================================
        const first = definitionSwitchPreview(layout, live, { layoutSnapshotIds: 'a', definitionSection_variables: '1' }, undefined, catalog, snapshots, copies);
        const second = first && definitionSwitchPreview(layout, first, { layoutSnapshotIds: 'b' }, undefined, catalog, snapshots, copies);
        const missing = definitionSwitchPreview(layout, live, { layoutSnapshotIds: 'a' }, undefined, catalog, snapshots, []);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first?.sections.find((item: any) => item.key === 'variables').variables.rows[0].copyValue).toBe('encoded');
        expect(second?.sections.find((item: any) => item.key === 'variables').variables.rows[0].copyValue).toBe('encoded');
        expect(second?.sections.find((item: any) => item.key === 'variables').variables.rows[0].copyCompressed).toBe(true);
        expect(missing).toBeUndefined();
        expect(snapshots.a.referencedVariables[0].copyValueRef).toBe(0);
    });
    it('reconstructs a collapsed variable section immediately from shared snapshots', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = definitionSystemLayout();
        const catalog = [{ id: DEFINITION_LAYOUT_ID, formulaJavaScript: layout.formulaJavaScript }, { id: 'a', name: 'A', highlightedSource: { javascript: '<b>source</b>' } }];
        const snapshots = { a: { definitionId: 'a', referencedVariables: [{ name: 'count', source: 'local', value: '42', copyValue: 'encoded', copyCompressed: true }] } };
        const live = { __definitionId: DEFINITION_LAYOUT_ID, layoutSnapshotIds: 'a', definitionSection_variables: '0' };
        // ============================================================================
        // ACT
        // ============================================================================
        const preview = definitionSwitchPreview(layout, live, { definitionSection_variables: '1' }, undefined, catalog, snapshots);
        const sourcePreview = definitionSwitchPreview(layout, live, { definitionSection_javascript: '1' }, undefined, catalog, snapshots);
        // ============================================================================
        // ASSERT
        // ============================================================================
        const section = preview?.sections.find((item: any) => item.key === 'variables');
        expect(section.expanded).toBe(true);
        expect(section.variables.rows[0].name).toBe('count');
        expect(section.variables.rows[0].copyCompressed).toBe(true);
        expect(sourcePreview?.sections.find((item: any) => item.key === 'javascript').source.highlighted).toBe('<b>source</b>');
        const expected = { layoutSnapshotIds: 'a', definitionSection_variables: '1' };
        expect(definitionRenderData(expected, preview, { ...live, targetId: 'a', hasTarget: true }).preview).toBe(true);
        expect(definitionRenderData(expected, preview, { ...preview, definitionSection_variables: '1' }).preview).toBe(false);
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
    it('projects an unchanged Definition copy and rejects an edited formula', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = definitionSystemLayout();
        const id = 'definition-copy';
        const catalog = [{ id, formulaJavaScript: layout.formulaJavaScript }, { id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
        const live = { __definitionId: id, layoutSnapshotIds: 'a' };
        // ============================================================================
        // ACT
        // ============================================================================
        const preview = definitionSwitchPreview(layout, live, { layoutSnapshotIds: 'b' }, undefined, catalog, {});
        const edited = definitionSwitchPreview(layout, live, { layoutSnapshotIds: 'b' }, undefined, [{ ...catalog[0], formulaJavaScript: 'return {}' }, ...catalog.slice(1)], {});
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(preview?.targetId).toBe('b');
        expect(edited).toBeUndefined();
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
        const expanded = invalidatesOpeningPreview(state, 'definitionSection_variables');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selectorChanged).toBe(true);
        expect(expanded).toBe(true);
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
        const inspected = pool.peek(() => true);
        const disconnected = pool.take(() => false);
        const leased = pool.take(() => true);
        const repeated = pool.take(() => true);
        const next = pool.begin('second');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([first, duplicate, stale, identified]).toEqual([true, false, false, true]);
        expect(disconnected).toBeUndefined();
        expect(inspected).toBe(11);
        expect(leased).toBe(11);
        expect(repeated).toBeUndefined();
        expect(next).toBe(true);
    });
    it('reports prepared-window readiness without exposing process identifiers', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pool = new PreparedDefinitionWindow(3);
        pool.begin('pending'); pool.begin('connected'); pool.begin('disconnected');
        pool.identified('connected', 11); pool.identified('disconnected', 22);
        // ============================================================================
        // ACT
        // ============================================================================
        const status = pool.readiness(pid => pid === 11);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(status).toEqual({ pending: 1, identified: 2, ready: 1 });
    });
    it('reclaims only confirmed-dead prepared windows while retaining unknown and pending slots', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pool = new PreparedDefinitionWindow(3);
        pool.begin('dead'); pool.begin('unknown'); pool.begin('pending');
        pool.identified('dead', 11); pool.identified('unknown', 22);
        // ============================================================================
        // ACT
        // ============================================================================
        await pool.pruneDead(async pid => { if (pid === 22) throw new Error('unavailable'); return false; });
        const replacement = pool.begin('replacement');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(replacement).toBe(true);
        expect(pool.readiness(() => false)).toEqual({ pending: 2, identified: 1, ready: 0 });
        expect(pool.clear()).toEqual([22]);
    });
    it('does not remove a replacement while a previous process check is pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pool = new PreparedDefinitionWindow();
        pool.begin('slot'); pool.identified('slot', 11);
        let complete!: (alive: boolean) => void;
        const checked = new Promise<boolean>(resolve => { complete = resolve; });
        // ============================================================================
        // ACT
        // ============================================================================
        const pruning = pool.pruneDead(() => checked);
        pool.take(() => true); pool.begin('slot'); pool.identified('slot', 33);
        complete(false);
        await pruning;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(pool.take(() => true)).toBe(33);
    });
    it('leases two prepared windows independently and closes only unassigned windows', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const pool = new PreparedDefinitionWindow(2);
        const first = pool.begin('first');
        const second = pool.begin('second');
        const third = pool.begin('third');
        const firstIdentified = pool.identified('first', 11);
        const duplicatePid = pool.identified('second', 11);
        const secondIdentified = pool.identified('second', 22);
        // ============================================================================
        // ACT
        // ============================================================================
        const leased = pool.take(pid => pid === 22);
        const replacement = pool.begin('replacement');
        const unassigned = pool.clear();
        const late = pool.identified('replacement', 33);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([first, second, third, firstIdentified, duplicatePid, secondIdentified]).toEqual([true, true, false, true, false, true]);
        expect(leased).toBe(22);
        expect(replacement).toBe(true);
        expect(unassigned).toEqual([11]);
        expect(late).toBe(false);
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
