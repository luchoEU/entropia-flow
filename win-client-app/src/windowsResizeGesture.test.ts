import { describe, expect, it } from 'bun:test';
import { edgesAt, EdgeDoubleClick, WindowsResizeGesture } from './windowsResizeGesture';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('Windows edge resize', () => {
    it('names the edges and corners under the pointer', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const points = [[2, 100], [398, 100], [200, 1], [200, 199], [1, 1], [398, 198], [200, 100]];
        // ============================================================================
        // ACT
        // ============================================================================
        const edges = points.map(([x, y]) => edgesAt(x, y, 400, 200));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(edges).toEqual(['w', 'e', 'n', 's', 'nw', 'se', '']);
    });

    it('lasts from the press until the relay reports the release', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const changes: boolean[] = [], requests: unknown[] = [];
        let release!: () => void, opened = 0;
        const gesture = new WindowsResizeGesture(() => ({
            open: async () => { opened++; },
            request: (action: string, data?: Record<string, unknown>) => { requests.push([action, data]); return new Promise<void>(resolve => release = resolve); },
            close: () => {},
        }), active => changes.push(active), async () => 42);
        // ============================================================================
        // ACT
        // ============================================================================
        gesture.start('se', true);
        gesture.start('e', true);
        await tick();
        const whileHeld = [...changes];
        release();
        await tick();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(whileHeld).toEqual([true]);
        expect(changes).toEqual([true, false]);
        expect(requests).toEqual([['window-resize-drag', { window: 42, edges: 'se', lockAspect: true }]]);
        expect(opened).toBe(1);
    });

    it('ends the gesture and reconnects next time when the relay fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const changes: boolean[] = [];
        let created = 0;
        const gesture = new WindowsResizeGesture(() => { created++; return { open: async () => { throw new Error('offline'); }, request: async () => undefined, close: () => {} }; }, active => changes.push(active), async () => 42);
        // ============================================================================
        // ACT
        // ============================================================================
        gesture.start('e', false);
        await tick();
        gesture.start('e', false);
        await tick();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(changes).toEqual([true, false, true, false]);
        expect(created).toBe(2);
    });
});

describe('Windows edge double-click', () => {
    it('recognizes only a quick second press on the same edge', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const clicks = new EdgeDoubleClick();

        // ============================================================================
        // ACT
        // ============================================================================
        const results = [
            clicks.press('se', 0, 10, 10), clicks.press('se', 200, 11, 10),
            clicks.press('se', 300, 11, 10), clicks.press('e', 400, 11, 10),
            clicks.press('e', 1000, 11, 10), clicks.press('e', 1100, 40, 10),
        ];

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual([false, true, false, false, false, false]);
    });
});
