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
    });    it('prefers the associated matching overlay, otherwise the most recently focused match', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const registry = new WindowLayoutRegistry(() => {});
        registry.set(1, 'a'); registry.set(2, 'a'); registry.set(3, 'b');
        registry.markFocused(2); registry.markFocused(3);
        // ============================================================================
        // ACT
        // ============================================================================
        const preferred = registry.find('a', 1);
        const latest = registry.find('a', 3);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(preferred).toBe(1); expect(latest).toBe(2); expect(registry.find('missing')).toBeUndefined();
    });

});
