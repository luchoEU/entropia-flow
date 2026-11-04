import { saveScrollPositions, restoreScrollPositions } from './scroll';

describe('layout scroll preservation', () => {
    afterEach(() => jest.useRealTimers());

    it('does not restore an old position again after the user scrolls', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers();
        const root = document.createElement('div');
        root.innerHTML = '<div id="content"></div>';
        const content = root.firstElementChild as HTMLElement;
        const saved = [{ selector: 'div#content', scrollTop: 100, scrollLeft: 0 }];
        // ============================================================================
        // ACT
        // ============================================================================
        restoreScrollPositions(root, saved);
        content.scrollTop = 700;
        jest.advanceTimersByTime(200);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(content.scrollTop).toBe(700);
    });

    it('captures and restores the layout root along with nested scrollers', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = document.createElement('div');
        root.innerHTML = '<div id="content"></div>';
        const content = root.firstElementChild as HTMLElement;
        root.scrollTop = 400; content.scrollTop = 80;
        // ============================================================================
        // ACT
        // ============================================================================
        const saved = saveScrollPositions(root);
        root.scrollTop = 0; content.scrollTop = 0;
        restoreScrollPositions(root, saved);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(root.scrollTop).toBe(400);
        expect(content.scrollTop).toBe(80);
    });
});
