import { describe, expect, it } from 'bun:test';
import { StandaloneStreamStorage } from './standaloneStreamStorage';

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
        await storage.saveLayout('entropiaflow.default', initial.layouts['entropiaflow.default']);
        const reloaded = await new StandaloneStreamStorage(area).loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Object.keys(initial.layouts)).toHaveLength(5);
        expect(reloaded.layouts['entropiaflow.default'].name).toBe('Local edit');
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
});
