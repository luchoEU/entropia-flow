import { describe, expect, it } from 'bun:test';
import { WindowSizePreference, initialReflowViewport } from './windowSizePreference';
import { layoutResize } from '../../chrome-extension/src/stream/layoutResize';

it('reproduces a reflow layout shrinking to its small natural content without an opening viewport', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const smallNaturalContent = { width: 100, height: 50 };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = layoutResize('reflow', smallNaturalContent);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual({ width: 100, height: 50, scale: 1 });
});

it('uses the opening geometry for reflow without overriding a saved user size', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const opening = { width: 800, height: 650 };
    const saved = { width: 420, height: 300 };
    // ============================================================================
    // ACT
    // ============================================================================
    const initial = initialReflowViewport('reflow', undefined, opening);
    const restored = initialReflowViewport('reflow', saved, opening);
    const scale = initialReflowViewport('scale', undefined, opening);
    const invalid = initialReflowViewport('reflow', undefined, { width: 0, height: 650 });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(initial).toEqual(opening);
    expect(restored).toBeUndefined();
    expect(scale).toBeUndefined();
    expect(invalid).toBeUndefined();
});

describe('overlay window size preference', () => {
    it('keeps a user resize across refreshes and restores it after minimization', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const preference = new WindowSizePreference();
        preference.recordProgrammatic({ width: 450, height: 250 });
        // ============================================================================
        // ACT
        // ============================================================================
        preference.observe({ width: 640, height: 420 });
        const refresh = preference.target({ width: 450, height: 260 }, false);
        const minimized = preference.target({ width: 30, height: 30 }, true);
        const restored = preference.target({ width: 450, height: 260 }, false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(refresh).toEqual({ width: 640, height: 420 });
        expect(minimized).toEqual({ width: 30, height: 30 });
        expect(restored).toEqual(refresh);
        expect(preference.saved()).toEqual(refresh);
    });

    it('does not treat programmatic sizing as a user resize and restores a saved preference', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const preference = new WindowSizePreference();
        preference.recordProgrammatic({ width: 450, height: 250 });
        preference.recordProgrammatic({ width: 500, height: 300 });
        // ============================================================================
        // ACT
        // ============================================================================
        preference.observe({ width: 500, height: 300 });
        const automatic = preference.target({ width: 510, height: 310 }, false);
        preference.restore({ width: 700, height: 460 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(automatic).toEqual({ width: 510, height: 310 });
        expect(preference.target({ width: 510, height: 310 }, false)).toEqual({ width: 700, height: 460 });
    });
});
