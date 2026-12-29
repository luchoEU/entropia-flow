import { afterEach, describe, expect, it } from "bun:test";
import { screensChanged } from "./position";

describe('window position screen bounds', () => {
    const originalNeutralino = (globalThis as any).Neutralino;
    const originalOS = (globalThis as any).NL_OS;

    afterEach(() => {
        (globalThis as any).Neutralino = originalNeutralino;
        (globalThis as any).NL_OS = originalOS;
    });

    it('still resizes a Mac overlay when the stored screen list is empty data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize } = await import('./position');
        const originalWindow = (globalThis as any).window;
        const sizes: Array<{ width?: number; height?: number }> = [];
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = { innerWidth: 1160, innerHeight: 688 };
        (globalThis as any).Neutralino = { window: {
            getSize: async () => ({ width: 1160, height: 688 }),
            getPosition: async () => ({ x: 0, y: 0 }),
            setSize: async (size: { width: number; height: number }) => { sizes.push(size); (globalThis as any).window = { innerWidth: size.width, innerHeight: size.height }; },
            move: async () => {},
        } };
        restoreUserContentSize(undefined);
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            for (const stored of [null, {}]) screensChanged(stored as never);
            screensChanged(null as never);
            await setContentSize({ width: 450, height: 328 });
            await new Promise(resolve => setTimeout(resolve, 150));
        } finally { (globalThis as any).window = originalWindow; }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sizes).toEqual([{ width: 450, height: 328 }]);
    });

    it('allows a Mac overlay to cross a screen boundary during a drag', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setOverlayDragging, keepWindowOnScreen } = await import('./position');
        const moves: Array<{ x: number; y: number }> = [];
        let position = { x: 300, y: 100 };
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).Neutralino = { window: {
            getSize: async () => ({ width: 400, height: 300 }),
            getPosition: async () => ({ ...position }),
            move: async (x: number, y: number) => { moves.push({ x, y }); position = { x, y }; },
        } };
        screensChanged([{ x: 0, y: 0, width: 800, height: 600 }, { x: 800, y: 0, width: 800, height: 600 }]);
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ACT
        // ============================================================================
        setOverlayDragging(true);
        position = { x: 650, y: 100 };
        await keepWindowOnScreen(false);
        const duringDrag = { ...position };
        position = { x: 900, y: 100 };
        setOverlayDragging(false);
        await keepWindowOnScreen(false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(duringDrag).toEqual({ x: 650, y: 100 });
        expect(position).toEqual({ x: 900, y: 100 });
        expect(moves).toEqual([]);
    });

    it('shrinks an oversized Mac overlay to the screen containing most of its frame', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sizes: Array<{ width: number, height: number }> = [];
        const moves: Array<{ x: number, y: number }> = [];
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).Neutralino = { window: {
            getSize: async () => ({ width: 1800, height: 1100 }),
            getPosition: async () => ({ x: 700, y: 0 }),
            setSize: async (size: { width: number, height: number }) => sizes.push(size),
            move: async (x: number, y: number) => moves.push({ x, y }),
        } };

        // ============================================================================
        // ACT
        // ============================================================================
        screensChanged([{ x: 0, y: 0, width: 800, height: 600 }, { x: 800, y: 0, width: 1200, height: 900 }]);
        await new Promise(resolve => setTimeout(resolve, 0));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sizes).toEqual([{ width: 1200, height: 900 }]);
        expect(moves).toEqual([{ x: 800, y: 0 }]);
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
    const originalOS = (globalThis as any).NL_OS;
    afterEach(() => { (globalThis as any).Neutralino = originalNeutralino; (globalThis as any).window = originalWindow; (globalThis as any).NL_OS = originalOS; });

    it('shrinks a Windows overlay even when minimized content measures at the previous size, then restores its saved size', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize, getUserContentSize } = await import('./position');
        const viewport = { innerWidth: 400, innerHeight: 250, addEventListener: () => {} };
        const sizes: Array<{ width: number; height: number }> = [];
        (globalThis as any).window = viewport;
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { window: {
            setSize: async (size: { width: number; height: number }) => { sizes.push({ ...size }); viewport.innerWidth = size.width; viewport.innerHeight = size.height; },
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            getPosition: async () => ({ x: 0, y: 0 }),
            move: async () => {},
        } };
        restoreUserContentSize({ width: 400, height: 250 });

        // ============================================================================
        // ACT
        // ============================================================================
        await setContentSize({ width: 400, height: 250 }, true);
        await new Promise(resolve => setTimeout(resolve, 250));
        await setContentSize({ width: 100, height: 50 }, false);
        await new Promise(resolve => setTimeout(resolve, 250));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sizes).toEqual([{ width: 28, height: 28 }, { width: 400, height: 250 }]);
        expect(getUserContentSize()).toEqual({ width: 400, height: 250 });
    });

    it('applies Windows minimization after an earlier native resize settles', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize } = await import('./position');
        const viewport = { innerWidth: 400, innerHeight: 250, addEventListener: () => {} };
        const sizes: Array<{ width: number; height: number }> = [];
        (globalThis as any).window = viewport;
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { window: {
            setSize: async (size: { width: number; height: number }) => { sizes.push({ ...size }); viewport.innerWidth = size.width; viewport.innerHeight = size.height; },
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            getPosition: async () => ({ x: 0, y: 0 }),
            move: async () => {},
        } };
        restoreUserContentSize();

        // ============================================================================
        // ACT
        // ============================================================================
        await setContentSize({ width: 500, height: 300 });
        await setContentSize({ width: 500, height: 300 }, true);
        await new Promise(resolve => setTimeout(resolve, 350));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sizes).toEqual([{ width: 500, height: 300 }, { width: 28, height: 28 }]);
    });

    it('leaves a Windows overlay alone while the user resizes it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize, nativeResizeChanged } = await import('./position');
        const viewport = { innerWidth: 500, innerHeight: 260, addEventListener: () => {} };
        const sizes: Array<{ width: number; height: number }> = [];
        (globalThis as any).window = viewport;
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).Neutralino = { window: {
            setSize: async (size: { width: number; height: number }) => { sizes.push({ ...size }); },
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            getPosition: async () => ({ x: 0, y: 0 }),
            move: async () => {},
        } };
        restoreUserContentSize({ width: 400, height: 250 });
        // ============================================================================
        // ACT
        // ============================================================================
        nativeResizeChanged(true);
        const size = await setContentSize({ width: 480, height: 300 }, false, true);
        const duringGesture = [...sizes];
        restoreUserContentSize();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(duringGesture).toEqual([]);
        expect(size).toEqual({ width: 500, height: 260 });
    });

    it('resizes a Mac overlay without a temporary position change', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize } = await import('./position');
        const positions = [{ x: 150, y: 120 }];
        const viewport: any = { innerWidth: 300, innerHeight: 200 };
        viewport.webkit = { messageHandlers: { flowResizeFromTopLeft: { postMessage: (size: { width: number; height: number }) => {
            viewport.innerWidth = size.width; viewport.innerHeight = size.height; positions.push({ ...positions.at(-1)! });
        } } } };
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        (globalThis as any).Neutralino = { window: {
            getPosition: async () => positions.at(-1),
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            setSize: async (size: { width: number; height: number }) => { viewport.innerWidth = size.width; viewport.innerHeight = size.height; positions.push({ x: 400, y: 300 }); },
            move: async (x: number, y: number) => { positions.push({ x, y }); },
        } };
        restoreUserContentSize();
        // ============================================================================
        // ACT
        // ============================================================================
        await setContentSize({ width: 400, height: 250 }, false, true);
        await new Promise(resolve => setTimeout(resolve, 250));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(positions).toEqual([{ x: 150, y: 120 }, { x: 150, y: 120 }]);
        expect([viewport.innerWidth, viewport.innerHeight]).toEqual([400, 250]);
    });

    it('preserves the Mac overlay position when a content resize recenters the native window', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize } = await import('./position');
        const viewport = { innerWidth: 300, innerHeight: 200 };
        let position = { x: 150, y: 120 };
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        (globalThis as any).Neutralino = { window: {
            getPosition: async () => ({ ...position }),
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            setSize: async (size: { width: number; height: number }) => { viewport.innerWidth = size.width; viewport.innerHeight = size.height; position = { x: 400, y: 300 }; },
            move: async (x: number, y: number) => { position = { x, y }; },
        } };
        restoreUserContentSize();
        // ============================================================================
        // ACT
        // ============================================================================
        await setContentSize({ width: 400, height: 250 }, false, true);
        await new Promise(resolve => setTimeout(resolve, 250));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(position).toEqual({ x: 150, y: 120 });
    });

    it('does not issue a native size or position correction during a Mac resize gesture', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize, nativeResizeChanged } = await import('./position');
        const viewport = { innerWidth: 500, innerHeight: 350 };
        const calls: string[] = [];
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        (globalThis as any).Neutralino = { window: {
            setSize: async () => { calls.push('size'); },
            getPosition: async () => ({ x: 0, y: 0 }),
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            move: async () => { calls.push('move'); },
        } };
        restoreUserContentSize({ width: 500, height: 350 });
        nativeResizeChanged(true);
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await setContentSize({ width: 700, height: 490 }, false, true);
        await new Promise(resolve => setTimeout(resolve, 250));
        nativeResizeChanged(false);
        await new Promise(resolve => setTimeout(resolve, 200));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual({ width: 500, height: 350 });
        expect(calls).toEqual([]);
    });

    it('drops a stale correction when a Mac resize gesture starts during a pending size request', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize, nativeResizeChanged } = await import('./position');
        const viewport = { innerWidth: 500, innerHeight: 350 };
        const calls: string[] = [];
        let finishNative!: () => void;
        let markStarted!: () => void;
        const started = new Promise<void>(resolve => { markStarted = resolve; });
        const nativeDone = new Promise<void>(resolve => { finishNative = resolve; });
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        (globalThis as any).Neutralino = { window: {
            setSize: async () => { calls.push('size'); markStarted(); await nativeDone; },
            getPosition: async () => ({ x: 0, y: 0 }),
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            move: async () => { calls.push('move'); },
        } };
        restoreUserContentSize();
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = setContentSize({ width: 700, height: 490 }, false, true);
        await started;
        nativeResizeChanged(true);
        finishNative();
        const actual = await pending;
        await new Promise(resolve => setTimeout(resolve, 250));
        nativeResizeChanged(false);
        await new Promise(resolve => setTimeout(resolve, 200));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual({ width: 500, height: 350 });
        expect(calls).toEqual(['size']);
    });

    it('identifies a native resize caused by content sizing until it settles', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, isProgrammaticResize, restoreUserContentSize } = await import('./position');
        const viewport = { innerWidth: 300, innerHeight: 200 };
        (globalThis as any).NL_OS = 'Windows';
        (globalThis as any).window = viewport;
        (globalThis as any).Neutralino = { window: { setSize: async (size: { width: number; height: number }) => { viewport.innerWidth = size.width; viewport.innerHeight = size.height; }, getPosition: async () => ({ x: 0, y: 0 }), getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }), move: async () => {} } };
        restoreUserContentSize();
        // ============================================================================
        // ACT
        // ============================================================================
        await setContentSize({ width: 400, height: 300 });
        const during = isProgrammaticResize();
        await new Promise(resolve => setTimeout(resolve, 250));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(during).toBe(true);
        expect(isProgrammaticResize()).toBe(false);
    });

    it('records Mac user size only for a native user resize gesture', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, getUserContentSize, restoreUserContentSize, nativeResizeChanged } = await import('./position');
        const viewport = { innerWidth: 700, innerHeight: 460 };
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        restoreUserContentSize({ width: 700, height: 460 });
        await setContentSize({ width: 700, height: 460 });
        // ============================================================================
        // ACT
        // ============================================================================
        viewport.innerWidth = 600; viewport.innerHeight = 400;
        const afterAutomatic = getUserContentSize();
        nativeResizeChanged(true);
        viewport.innerWidth = 500; viewport.innerHeight = 350;
        nativeResizeChanged(false);
        await new Promise(resolve => setTimeout(resolve, 200));
        const afterGesture = getUserContentSize();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(afterAutomatic).toEqual({ width: 700, height: 460 });
        expect(afterGesture).toEqual({ width: 500, height: 350 });
    });

    it('captures the settled Mac viewport when resize completion precedes the viewport update', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, getUserContentSize, restoreUserContentSize, nativeResizeChanged } = await import('./position');
        const viewport = { innerWidth: 300, innerHeight: 200 };
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        restoreUserContentSize({ width: 300, height: 200 });
        await setContentSize({ width: 300, height: 200 });
        // ============================================================================
        // ACT
        // ============================================================================
        nativeResizeChanged(true);
        nativeResizeChanged(false);
        viewport.innerWidth = 600; viewport.innerHeight = 400;
        await new Promise(resolve => setTimeout(resolve, 200));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(getUserContentSize()).toEqual({ width: 600, height: 400 });
    });

    it('accepts a native toggle size before the web viewport finishes updating', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { getUserContentSize, restoreUserContentSize, acceptNativeSizeChoice } = require('./position');
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = { innerWidth: 300, innerHeight: 200 };
        restoreUserContentSize({ width: 300, height: 200 });
        // ============================================================================
        // ACT
        // ============================================================================
        acceptNativeSizeChoice({ width: 900, height: 700 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(getUserContentSize()).toEqual({ width: 900, height: 700 });
    });

    it('does not repeatedly retry an unchanged size after native sizing settles', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize } = await import('./position');
        const viewport = { innerWidth: 300, innerHeight: 200 };
        const requests: unknown[] = [];
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        (globalThis as any).Neutralino = { window: {
            setSize: async (size: unknown) => { requests.push(size); },
            getPosition: async () => ({ x: 0, y: 0 }),
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            move: async () => {},
        } };
        restoreUserContentSize();
        // ============================================================================
        // ACT
        // ============================================================================
        await setContentSize({ width: 400, height: 300 });
        await new Promise(resolve => setTimeout(resolve, 250));
        const countAfterFirst = requests.length;
        await setContentSize({ width: 400, height: 300 });
        await new Promise(resolve => setTimeout(resolve, 250));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(countAfterFirst).toBeGreaterThan(0);
        expect(requests.length).toBe(countAfterFirst);
    });

    it('preserves the chosen Mac overlay size when its rendered size is constrained', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, getUserContentSize, restoreUserContentSize } = await import('./position');
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = { innerWidth: 400, innerHeight: 300 };
        restoreUserContentSize({ width: 700, height: 460 });

        // ============================================================================
        // ACT
        // ============================================================================
        await setContentSize({ width: 400, height: 300 }, false, true);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(getUserContentSize()).toEqual({ width: 700, height: 460 });
    });

    it('does not record a screen-imposed resize as a user choice on Mac', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, getUserContentSize, restoreUserContentSize } = await import('./position');
        const viewport = { innerWidth: 700, innerHeight: 460 };
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        (globalThis as any).Neutralino = { window: {
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            getPosition: async () => ({ x: 0, y: 0 }),
            setSize: async (size: { width: number; height: number }) => { viewport.innerWidth = size.width; viewport.innerHeight = size.height; },
            move: async () => {},
        } };
        restoreUserContentSize({ width: 700, height: 460 });
        await setContentSize({ width: 700, height: 460 });
        // ============================================================================
        // ACT
        // ============================================================================
        screensChanged([{ x: 0, y: 0, width: 400, height: 300 }]);
        await new Promise(resolve => setTimeout(resolve, 250));
        screensChanged([{ x: 0, y: 0, width: 1000, height: 800 }]);
        await new Promise(resolve => setTimeout(resolve, 250));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(getUserContentSize()).toEqual({ width: 700, height: 460 });
        expect(viewport).toEqual({ innerWidth: 700, innerHeight: 460 });
    });

    it('restores the requested size when native sizing clamps the first resize', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, getUserContentSize, restoreUserContentSize } = await import('./position');
        const viewport = { innerWidth: 300, innerHeight: 200 };
        let screen = { x: 0, y: 0, width: 400, height: 300 };
        const requests: Array<{ width: number; height: number }> = [];
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        (globalThis as any).Neutralino = { window: {
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            getPosition: async () => ({ x: 0, y: 0 }),
            setSize: async (size: { width: number; height: number }) => { requests.push(size); viewport.innerWidth = Math.min(size.width, screen.width); viewport.innerHeight = Math.min(size.height, screen.height); },
            move: async () => {},
        } };
        restoreUserContentSize({ width: 700, height: 460 });
        screensChanged([screen]);
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ACT
        // ============================================================================
        await setContentSize({ width: 700, height: 460 });
        await new Promise(resolve => setTimeout(resolve, 250));
        screen = { x: 0, y: 0, width: 1000, height: 800 };
        screensChanged([screen]);
        await new Promise(resolve => setTimeout(resolve, 250));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(getUserContentSize()).toEqual({ width: 700, height: 460 });
        expect(viewport).toEqual({ innerWidth: 700, innerHeight: 460 });
        expect(requests.every(size => size.width <= 700 && size.height <= 460)).toBe(true);
    });

    it('keeps the displayed size when an automatically sized Mac window moves to a larger screen', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { setContentSize, restoreUserContentSize } = await import('./position');
        const viewport = { innerWidth: 300, innerHeight: 200 };
        let screen = { x: 0, y: 0, width: 580, height: 358 };
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).window = viewport;
        (globalThis as any).Neutralino = { window: {
            getSize: async () => ({ width: viewport.innerWidth, height: viewport.innerHeight }),
            getPosition: async () => ({ x: 0, y: 0 }),
            setSize: async (size: { width: number; height: number }) => { viewport.innerWidth = Math.min(size.width, screen.width); viewport.innerHeight = Math.min(size.height, screen.height); },
            move: async () => {},
        } };
        restoreUserContentSize();
        screensChanged([screen]);
        await new Promise(resolve => setTimeout(resolve, 0));
        await setContentSize({ width: 1160, height: 716 });
        await new Promise(resolve => setTimeout(resolve, 250));

        // ============================================================================
        // ACT
        // ============================================================================
        screen = { x: 0, y: 0, width: 1600, height: 1000 };
        screensChanged([screen]);
        await new Promise(resolve => setTimeout(resolve, 250));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(viewport).toEqual({ innerWidth: 580, innerHeight: 358 });
    });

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
