import { describe, expect, it } from 'bun:test';
import { WindowSizePreference } from './windowSizePreference';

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
