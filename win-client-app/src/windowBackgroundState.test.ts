import { describe, expect, it } from "bun:test";
import { nextBackgroundType, overlayDataForLayout, reconcilePendingBackgroundTypes, setPendingBackgroundType, deferLayoutSizing } from "./windowBackgroundState";

describe('window background state', () => {
    it('defers sizing a new layout until its own calculated content arrives', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = { 'overlay:one': { __definitionId: 'previous' } };
        const calculated = { 'overlay:one': { __definitionId: 'chooser', layouts: [] } };

        // ============================================================================
        // ACT
        // ============================================================================
        const shell = deferLayoutSizing('chooser', false, overlayDataForLayout(previous, 'one', 'chooser'));
        const ready = deferLayoutSizing('chooser', false, overlayDataForLayout(calculated, 'one', 'chooser'));
        const minimized = deferLayoutSizing('chooser', true, undefined);
        const internal = deferLayoutSizing('entropiaflow.client.waiting', false, undefined);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([shell, ready, minimized, internal]).toEqual([true, false, false, false]);
    });
    it('does not display an overlay result from a previously selected definition', () => {
        // ARRANGE
        const values = { 'overlay:one': { __definitionId: 'old', count: 5 } };
        // ACT / ASSERT
        expect(overlayDataForLayout(values, 'one', 'new')).toBeUndefined();
        expect(overlayDataForLayout(values, 'one', 'old')?.count).toBe(5);
        expect(overlayDataForLayout(values, 'two', 'old')).toBeUndefined();
    });
    it('should cycle through the same background order as the extension', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================

        // ============================================================================
        // ACT
        // ============================================================================
        const fromDark = nextBackgroundType(1);
        const fromTransparentWhite = nextBackgroundType(7);
        const fromUnknown = nextBackgroundType(undefined);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fromDark).toBe(2);
        expect(fromTransparentWhite).toBe(5);
        expect(fromUnknown).toBe(0);
    });

    it('cycles favorites in catalog order and falls back to all backgrounds', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const favorites = [7, 1, 3];

        // ============================================================================
        // ACT
        // ============================================================================
        const results = [nextBackgroundType(1, favorites), nextBackgroundType(7, favorites), nextBackgroundType(2, favorites), nextBackgroundType(1, [])];

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual([3, 1, 1, 2]);
    });

    it('should keep a pending background change when stale state is received', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = {
            hunt: { backgroundType: 0 },
        };
        setPendingBackgroundType('hunt', 3);

        // ============================================================================
        // ACT
        // ============================================================================
        layouts.hunt.backgroundType = 0;
        reconcilePendingBackgroundTypes(layouts);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layouts.hunt.backgroundType).toBe(3);
    });

    it('should clear the pending background change when the server confirms it', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = {
            hunt: { backgroundType: 4 },
        };
        setPendingBackgroundType('hunt', 4);

        // ============================================================================
        // ACT
        // ============================================================================
        reconcilePendingBackgroundTypes(layouts);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layouts.hunt.backgroundType).toBe(4);

        // second pass should be a no-op once the pending change is cleared
        layouts.hunt.backgroundType = 1;
        reconcilePendingBackgroundTypes(layouts);
        expect(layouts.hunt.backgroundType).toBe(1);
    });
});
