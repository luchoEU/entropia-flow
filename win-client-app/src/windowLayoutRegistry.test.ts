import { describe, expect, it } from 'bun:test';
import { WindowLayoutRegistry } from './windowLayoutRegistry';

describe('restored overlay layouts', () => {
    it('replays restored layouts and retains one while another window closes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const updates: string[][] = [];
        const registry = new WindowLayoutRegistry(ids => updates.push(ids));

        // ============================================================================
        // ACT
        // ============================================================================
        registry.restore(1, { layoutId: 'globals' });
        registry.restore(2, { layoutId: 'globals' });
        registry.remove(1);
        registry.publish();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(updates.at(-1)).toEqual(['globals']);
    });
});
