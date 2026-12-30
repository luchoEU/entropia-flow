import { describe, expect, it } from 'bun:test';
import { originalContentSize, toggleOriginalSize } from './originalSize';

function root(width: number, height: number) {
    const style = { width: '300px', height: '200px' };
    return { style, scrollTop: 0, scrollLeft: 0, querySelectorAll: () => [], get offsetWidth() { return style.width === 'max-content' ? width : 300; }, get offsetHeight() { return style.height === 'max-content' ? height : 200; } } as unknown as HTMLElement;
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

    it('keeps the scroll positions of the layout and its inner areas', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        // As in a browser, content stretched to its full size has nothing to scroll.
        let height = '200px';
        const inner = { tagName: 'DIV', id: 'list', scrollTop: 90, scrollLeft: 0, parentElement: null as unknown };
        const element = {
            style: {
                width: '300px',
                get height() { return height; },
                set height(value: string) { height = value; if (value === 'max-content') element.scrollTop = inner.scrollTop = 0; },
            },
            scrollTop: 600, scrollLeft: 0, offsetWidth: 640, offsetHeight: 2000,
            querySelectorAll: () => [inner],
            querySelector: () => inner,
        };
        inner.parentElement = element;

        // ============================================================================
        // ACT
        // ============================================================================
        originalContentSize(element as unknown as HTMLElement, 'reflow');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([element.scrollTop, inner.scrollTop]).toEqual([600, 90]);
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
