import { afterEach, describe, expect, it } from "bun:test";
import { screensChanged } from "./position";

describe('window position screen bounds', () => {
    const originalNeutralino = (globalThis as any).Neutralino;

    afterEach(() => {
        (globalThis as any).Neutralino = originalNeutralino;
    });

    it('should move an existing window back into the new screen bounds', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const moves: Array<{ x: number, y: number }> = [];
        (globalThis as any).Neutralino = {
            window: {
                getSize: async () => ({ width: 400, height: 300 }),
                getPosition: async () => ({ x: 1600, y: 800 }),
                move: async (x: number, y: number) => moves.push({ x, y }),
            },
        } as any;

        // ============================================================================
        // ACT
        // ============================================================================
        screensChanged([{ x: 0, y: 0, width: 1280, height: 720 }]);
        await new Promise(resolve => setTimeout(resolve, 0));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(moves).toEqual([{ x: 880, y: 420 }]);
    });
});

describe('window content sizing', () => {
    const originalNeutralino = (globalThis as any).Neutralino;
    const originalWindow = (globalThis as any).window;
    afterEach(() => { (globalThis as any).Neutralino = originalNeutralino; (globalThis as any).window = originalWindow; });

    it('does not reset a user resize when content redraws', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, getUserContentSize, restoreUserContentSize } = await import('./position');
        const viewport = { innerWidth: 450, innerHeight: 250 };
        (globalThis as any).window = viewport;
        const calls: unknown[] = [];
        (globalThis as any).Neutralino = { window: { setSize: async (size: unknown) => { calls.push(size); } } };
        restoreUserContentSize();
        await setContentSize({ width: 450, height: 250 });
        viewport.innerWidth = 640; viewport.innerHeight = 420;
        // ============================================================================
        // ACT
        // ============================================================================
        const chosen = await setContentSize({ width: 450, height: 260 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(chosen).toEqual({ width: 640, height: 420 });
        expect(getUserContentSize()).toEqual(chosen);
        expect(calls).toEqual([]);
    });
});
