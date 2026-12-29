import { describe, expect, it } from 'bun:test';
import { originalContentSize, toggleOriginalSize } from './originalSize';

function root(width: number, height: number) {
    const style = { width: '300px', height: '200px' };
    return { style, get offsetWidth() { return style.width === 'max-content' ? width : 300; }, get offsetHeight() { return style.height === 'max-content' ? height : 200; } } as unknown as HTMLElement;
}

describe('original layout size', () => {
    it('measures the unconstrained content and keeps the applied styles', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const element = root(640, 360);

        // ============================================================================
        // ACT
        // ============================================================================
        const size = originalContentSize(element, 'reflow');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(size).toEqual({ width: 640, height: 360 });
        expect([element.style.width, element.style.height]).toEqual(['300px', '200px']);
    });

    it('keeps scale proportions on a small screen and limits reflow dimensions separately', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const bounds = { width: 500, height: 500 };

        // ============================================================================
        // ACT
        // ============================================================================
        const scale = originalContentSize(root(1000, 400), 'scale', bounds);
        const reflow = originalContentSize(root(1000, 400), 'reflow', bounds);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(scale).toEqual({ width: 500, height: 200 });
        expect(reflow).toEqual({ width: 500, height: 400 });
    });

    it('toggles between the original and the previous size', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = { width: 400, height: 300 };
        const manual = { width: 600, height: 450 };

        // ============================================================================
        // ACT
        // ============================================================================
        const first = toggleOriginalSize(manual, original);
        const second = toggleOriginalSize(original, original, first.previous);
        const untouched = toggleOriginalSize(original, original);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first).toEqual({ target: 'original', previous: manual });
        expect(second).toEqual({ target: 'previous', previous: manual });
        expect(untouched.target).toBe('original');
    });
});
