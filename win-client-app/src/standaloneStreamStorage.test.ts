import { describe, expect, it } from 'bun:test';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';

function makeStorage() {
    const records = new Map<string, unknown>();
    return {
        get: async (name: string) => records.has(name) ? structuredClone(records.get(name)) : undefined,
        set: async (name: string, value: unknown) => { records.set(name, structuredClone(value)); },
        remove: async (name: string) => { records.delete(name); },
        clear: async () => { records.clear(); },
    };
}

describe('standalone stream storage', () => {
    it('creates and persists the shared default layouts on first load', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);

        // ============================================================================
        // ACT
        // ============================================================================
        const initial = await storage.loadStream();
        initial.layouts['entropiaflow.default'].name = 'Local edit';
        initial.layouts['entropiaflow.default'].specification = '<h1>Goal</h1>';
        await storage.saveLayout('entropiaflow.default', initial.layouts['entropiaflow.default']);
        const reloaded = await new StandaloneStreamStorage(area).loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Object.keys(initial.layouts)).toHaveLength(7);
        expect(reloaded.layouts['entropiaflow.default'].name).toBe('Local edit');
        expect(reloaded.layouts['entropiaflow.default'].specification).toBe('<h1>Goal</h1>');
    });

    it('persists favorites and layout state without replacing other layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const original = await storage.loadStream();

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveFavorites({ hunter: ['entropiaflow.hunt'] });
        await storage.saveLayoutState('entropiaflow.hunt', { example: true });
        const reloaded = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await storage.loadFavorites()).toEqual({ hunter: ['entropiaflow.hunt'] });
        expect(reloaded.layouts['entropiaflow.hunt'].state).toEqual({ example: true });
        expect(reloaded.layouts['entropiaflow.default']).toEqual(original.layouts['entropiaflow.default']);
    });

    it('creates, clones, deletes, and restores standalone layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const original = (await storage.loadStream()).layouts['entropiaflow.default'];

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.createLayout('custom', { ...original, name: 'Custom', readonly: false, specification: '<h1>Goal</h1>' });
        await storage.cloneLayout('custom', 'copy', 'Copy', 'Author', 123);
        await storage.deleteLayout('custom');
        const deleted = await storage.loadStream();
        await storage.restoreLayout('custom');
        const restored = await storage.loadStream();
        await storage.deleteLayout('custom');
        await storage.permanentlyDeleteLayout('custom');
        const permanentlyDeleted = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(deleted.layouts.custom).toBeUndefined();
        expect(deleted.trashLayouts.custom.specification).toBe('<h1>Goal</h1>');
        expect(restored.layouts.custom.specification).toBe('<h1>Goal</h1>');
        expect(restored.trashLayouts.custom).toBeUndefined();
        expect(permanentlyDeleted.trashLayouts.custom).toBeUndefined();
        expect(restored.layouts.copy).toMatchObject({ name: 'Copy', author: 'Author', lastModified: 123, readonly: false, stared: false, specification: '<h1>Goal</h1>' });
    });

    it('protects built-in layouts and refuses conflicting or missing IDs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const initial = await storage.loadStream();
        const builtin = initial.layouts['entropiaflow.default'];

        // ============================================================================
        // ACT
        // ============================================================================
        const outcomes = await Promise.allSettled([
            storage.deleteLayout('entropiaflow.default'),
            storage.createLayout('entropiaflow.default', builtin),
            storage.restoreLayout('missing'),
        ]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(outcomes.map(outcome => outcome.status)).toEqual(['rejected', 'rejected', 'rejected']);
        expect((await storage.loadStream()).layouts['entropiaflow.default']).toEqual(builtin);
    });


    it('persists coherent layout undo and redo without reverting the background', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('editable', { ...builtin, readonly: false, specification: 'Before', htmlTemplate: 'before' });

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.applyLayoutResult('editable', { specification: 'After', htmlTemplate: 'after' });
        const updated = await storage.loadStream();
        updated.layouts.editable.backgroundType = 42;
        await storage.saveLayout('editable', updated.layouts.editable);
        await new StandaloneStreamStorage(area).undoLayout('editable');
        const undone = await storage.loadStream();
        await new StandaloneStreamStorage(area).redoLayout('editable');
        const redone = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(undone.layouts.editable).toMatchObject({ specification: 'Before', htmlTemplate: 'before', backgroundType: 42 });
        expect(redone.layouts.editable).toMatchObject({ specification: 'After', htmlTemplate: 'after', backgroundType: 42 });
    });


    it('keeps clone histories empty and clears redo after a new result', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('source', { ...builtin, readonly: false, specification: 'One' });
        await storage.applyLayoutResult('source', { specification: 'Two' });
        await storage.cloneLayout('source', 'copy', 'Copy', '', 1);

        // ============================================================================
        // ACT
        // ============================================================================
        const cloneUndo = await Promise.allSettled([storage.undoLayout('copy')]);
        await storage.undoLayout('source');
        await storage.applyLayoutResult('source', { specification: 'Three' });
        const oldRedo = await Promise.allSettled([storage.redoLayout('source')]);
        const stream = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(cloneUndo[0].status).toBe('rejected');
        expect(oldRedo[0].status).toBe('rejected');
        expect(stream.layouts.copy.specification).toBe('Two');
        expect(stream.layouts.source.specification).toBe('Three');
    });


    it('rejects invalid results without changing the last working layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('editable', { ...builtin, readonly: false, htmlTemplate: 'working' });

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await Promise.allSettled([
            storage.applyLayoutResult('editable', { htmlTemplate: 123 } as any),
            storage.applyLayoutResult('editable', { htmlTemplate: '{{#broken}}' }),
            storage.applyLayoutResult('editable', { formulaJavaScript: 'const = ;' }),
            storage.applyLayoutResult('editable', { specification: 'Interrupted' }, () => false),
        ]);
        const stream = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.map(item => item.status)).toEqual(['rejected', 'rejected', 'rejected', 'rejected']);
        expect(stream.layouts.editable.htmlTemplate).toBe('working');
        expect(stream.layoutEditing?.editable).toBeUndefined();
    });


    it('stores and clears conversation independently of layout history', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('editable', { ...builtin, readonly: false, specification: 'Before' });
        await storage.applyLayoutResult('editable', { specification: 'After' });

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveLayoutConversation('editable', [{ role: 'user', text: 'Show loot' }]);
        const reloaded = new StandaloneStreamStorage(area);
        const conversation = await reloaded.loadLayoutConversation('editable');
        await reloaded.saveLayoutConversation('editable', []);
        await reloaded.undoLayout('editable');
        const stream = await reloaded.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(conversation).toEqual([{ role: 'user', text: 'Show loot' }]);
        expect(await reloaded.loadLayoutConversation('editable')).toEqual([]);
        expect(stream.layouts.editable.specification).toBe('Before');
    });


    it('exports and imports a separate layout with its specification', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('source', { ...builtin, readonly: false, specification: '<h1>Goal</h1>' });

        // ============================================================================
        // ACT
        // ============================================================================
        const exported = await storage.exportLayout('source');
        await storage.importLayout('copy', exported);
        const invalid = await Promise.allSettled([storage.importLayout('invalid', '{"schema":2}')]);
        const stream = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stream.layouts.copy.specification).toBe('<h1>Goal</h1>');
        expect(stream.layouts.copy.readonly).toBeUndefined();
        expect(invalid[0].status).toBe('rejected');
        expect(stream.layouts.invalid).toBeUndefined();
    });


    it('preserves completed layout edits when saving a background', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('editable', { ...builtin, readonly: false, specification: 'Before' });
        await storage.applyLayoutResult('editable', { specification: 'After' });

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveLayoutBackground('editable', 1);
        const layout = (await storage.loadStream()).layouts.editable;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.specification).toBe('After');
        expect(layout.backgroundType).toBe(1);
    });


    it('preserves concurrent edits to different layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('one', { ...builtin, readonly: false });
        await storage.createLayout('two', { ...builtin, readonly: false });

        // ============================================================================
        // ACT
        // ============================================================================
        await Promise.all([storage.applyLayoutResult('one', { specification: 'First' }), storage.applyLayoutResult('two', { specification: 'Second' })]);
        const layouts = (await storage.loadStream()).layouts;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layouts.one.specification).toBe('First');
        expect(layouts.two.specification).toBe('Second');
    });


    it('uses current read-only built-in content while preserving local choices', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const saved = await storage.loadStream();
        saved.layouts['entropiaflow.hunt'].htmlTemplate = 'older bundled template';
        saved.layouts['entropiaflow.hunt'].backgroundType = 1;
        saved.layouts['entropiaflow.hunt'].state = { view: 'local' };
        saved.layouts['entropiaflow.hunt'].parameters![0].value = '3.5';
        await area.set(STORAGE_VIEW_STREAM, saved);

        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        const stored: any = await area.get(STORAGE_VIEW_STREAM);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.hunt'].htmlTemplate).toContain('return-hint');
        expect(loaded.layouts['entropiaflow.hunt'].backgroundType).toBe(1);
        expect(loaded.layouts['entropiaflow.hunt'].state).toEqual({ view: 'local' });
        expect(loaded.layouts['entropiaflow.hunt'].parameters?.[0].value).toBe('3.5');
        expect(stored.layouts['entropiaflow.hunt'].htmlTemplate).toBe('older bundled template');
    });


    it('does not replace editable content that uses a built-in ID', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const saved = await storage.loadStream();
        saved.layouts['entropiaflow.hunt'] = { ...saved.layouts['entropiaflow.hunt'], readonly: false, htmlTemplate: 'User content' };
        await area.set(STORAGE_VIEW_STREAM, saved);

        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.hunt'].htmlTemplate).toBe('User content');
        expect(loaded.layouts['entropiaflow.hunt'].readonly).toBe(false);
    });

});
