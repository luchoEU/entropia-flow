import { describe, expect, it } from 'bun:test';
import { openNewOverlay } from './newOverlay';

describe('new overlay with the layout menu', () => {
    it('opens a window for every activation, even while an earlier one is still starting', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let opened = 0;
        const stuck = () => { opened++; return new Promise<void>(() => {}); };

        // ============================================================================
        // ACT
        // ============================================================================
        void openNewOverlay('menu', stuck, () => {});
        void openNewOverlay('menu', stuck, () => {});

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(opened).toBe(2);
    });

    it('records a failed start and opens the next window', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = [];
        let opened = 0;

        // ============================================================================
        // ACT
        // ============================================================================
        await openNewOverlay('menu', async () => { throw new Error('no window'); }, message => messages.push(message));
        await openNewOverlay('menu', async () => { opened++; }, message => messages.push(message));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(opened).toBe(1);
        expect(messages).toContain('New window from menu: failed: no window');
    });
});
