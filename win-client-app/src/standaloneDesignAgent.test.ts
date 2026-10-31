import { describe, expect, it } from 'bun:test';
import { StandaloneDesignAgent } from './standaloneDesignAgent';
import { OverlayDesignSystems, DEFAULT_SYSTEM_ID } from './overlayDesignSystems';

function area() {
    const values = new Map<string, unknown>();
    return { get: async (key: string) => values.has(key) ? structuredClone(values.get(key)) : undefined,
        set: async (key: string, value: unknown) => { values.set(key, structuredClone(value)); },
        remove: async (key: string) => { values.delete(key); }, clear: async () => { values.clear(); } };
}

describe('standalone design agent', () => {
    it('applies a result and performs conversational undo independently', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new OverlayDesignSystems(area());
        await storage.clone(DEFAULT_SYSTEM_ID, 'custom', 'Custom');
        const original = (await storage.load()).systems.custom.specification;
        const agent = new StandaloneDesignAgent('custom', storage, async (_system, _messages, input) => input === 'Undo'
            ? { explanation: 'Undone', action: 'undo' }
            : { explanation: 'Done', changes: { specification: '<h1>New</h1>' } }, () => {}, async () => {});

        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Change it');
        await agent.send('Undo');
        const state = await storage.load();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(state.systems.custom.specification).toBe(original);
        expect(state.histories.custom.conversation?.map(message => message.text)).toEqual(['Change it', 'Done', 'Undo', 'Undone.']);
        expect(state.histories.custom.redo).toHaveLength(1);
    });

    it('discards an interrupted design result and records the new direction', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new OverlayDesignSystems(area());
        await storage.clone(DEFAULT_SYSTEM_ID, 'custom', 'Custom');
        let finishFirst!: (value: any) => void;
        let started!: () => void;
        const firstStarted = new Promise<void>(resolve => { started = resolve; });
        const agent = new StandaloneDesignAgent('custom', storage, async (_system, _messages, input) => input === 'First'
            ? new Promise<any>(resolve => { finishFirst = resolve; started(); })
            : { explanation: 'Second done', changes: { specification: 'Second' } }, () => {}, async () => {});

        // ============================================================================
        // ACT
        // ============================================================================
        const first = agent.send('First');
        await firstStarted;
        await agent.send('Second');
        finishFirst({ explanation: 'First done', changes: { specification: 'First' } });
        await first;
        const state = await storage.load();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(state.systems.custom.specification).toBe('Second');
        expect(state.histories.custom.conversation?.map(message => message.text)).toContain('Previous work stopped.');
        expect(state.histories.custom.conversation?.map(message => message.text)).not.toContain('First done');
    });

});
