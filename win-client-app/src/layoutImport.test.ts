import { describe, expect, it } from 'bun:test';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { directCommandError } from './directRelayMain';

function makeStorage() {
    const values = new Map<string, unknown>();
    return new StandaloneStreamStorage({
        get: async (key: string) => structuredClone(values.get(key)),
        set: async (key: string, value: unknown) => { values.set(key, structuredClone(value)); },
        remove: async (key: string) => { values.delete(key); },
    } as any, false, 'Darwin');
}
const file = (changes: Record<string, unknown> = {}) => JSON.stringify({ schema: 2, name: 'Mine', author: 'Me', lastModified: 0, htmlTemplate: '<p>one</p>', ...changes });

describe('layout import', () => {
    it('replaces the editable layout with the same name and keeps its history', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = makeStorage();
        await storage.importLayout('first', file());

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.importLayout('second', file({ htmlTemplate: '<p>two</p>', favoriteRoles: ['trader'] }));
        const stream = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stream.layouts.second).toBeUndefined();
        expect(stream.layouts.first.htmlTemplate).toBe('<p>two</p>');
        expect(stream.layoutEditing!.first.undo.at(-1)!.htmlTemplate).toBe('<p>one</p>');
        expect((await storage.loadFavorites()).trader).toContain('first');
    });

    it('adds a new layout instead of replacing a built-in one', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = makeStorage();
        const builtin = (await storage.loadStream()).layouts['entropiaflow.hunt'];

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.importLayout('mine', file({ name: builtin.name }));
        const stream = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stream.layouts.mine.name).toBe(builtin.name);
        expect(stream.layouts['entropiaflow.hunt']).toEqual(builtin);
    });

    it('reports why a file is rejected and leaves the layout unchanged', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = makeStorage();
        await storage.importLayout('first', file());

        // ============================================================================
        // ACT
        // ============================================================================
        const error = await storage.importLayout('second', file({ schema: 1 })).catch(reason => reason);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(directCommandError(error)).toBe('Unsupported layout schema 1; schema 2 is required.');
        expect((await storage.loadStream()).layouts.first.htmlTemplate).toBe('<p>one</p>');
    });

    it('treats a layout without a modification date as the oldest of its name', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = makeStorage();
        await storage.cloneLayout('entropiaflow.hunt', 'undated', 'Mine', 'Me', undefined as any);
        await storage.cloneLayout('entropiaflow.hunt', 'dated', 'Mine', 'Me', 5);

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.importLayout('new', file({ htmlTemplate: '<p>two</p>' }));
        const stream = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stream.layouts.dated.htmlTemplate).toBe('<p>two</p>');
        expect(stream.layouts.undated.htmlTemplate).not.toBe('<p>two</p>');
    });
});
