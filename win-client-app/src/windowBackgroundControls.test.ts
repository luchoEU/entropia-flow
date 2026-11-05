import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { setupWindowBackgroundControls, updateBackgroundControlVisibility } from "./windowBackgroundControls";

function createMockElement() {
    const listeners = new Map<string, ((event?: any) => void)[]>();

    return {
        addEventListener: (type: string, listener: (event?: any) => void) => {
            const current = listeners.get(type) ?? [];
            current.push(listener);
            listeners.set(type, current);
        },
        dispatchEvent: (event: { type: string; stopPropagation?: () => void }) => {
            for (const listener of listeners.get(event.type) ?? []) {
                listener(event);
            }
        },
    };
}

describe('window background controls', () => {
    it('should use a 128-pixel background icon with 13-pixel lines', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const icon = readFileSync(new URL('../resources/img/background.svg', import.meta.url), 'utf8');

        // ============================================================================
        // ACT
        // ============================================================================
        const scale = Number(icon.match(/transform="scale\(([^)]+)\)"/)?.[1]);
        const strokeWidth = Number(icon.match(/stroke-width="([^"]+)"/)?.[1]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(icon).toContain('width="128" height="128" viewBox="0 0 128 128"');
        expect(scale * strokeWidth).toBeCloseTo(13, 5);
    });

    it('hides the next background control only for one favorite', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const button = { hidden: false } as HTMLElement;

        // ============================================================================
        // ACT
        // ============================================================================
        updateBackgroundControlVisibility(button, [1]);
        const oneFavorite = button.hidden;
        updateBackgroundControlVisibility(button, []);
        const noFavorites = button.hidden;
        updateBackgroundControlVisibility(button, [1, 3]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(oneFavorite).toBe(true);
        expect(noFavorites).toBe(false);
        expect(button.hidden).toBe(false);
    });

    it('should invoke the next background action when clicked', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const backgroundButton = createMockElement();
        let called = 0;

        // ============================================================================
        // ACT
        // ============================================================================
        setupWindowBackgroundControls(backgroundButton as any, () => { called++; });
        backgroundButton.dispatchEvent({ type: 'click', stopPropagation: () => undefined });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(called).toBe(1);
    });
});
