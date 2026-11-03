import { layoutResize, nextLayoutResize } from './layoutResize'

describe('layout resizing', () => {
    it('keeps an aspect-corrected size stable when the same requested size is redrawn', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const natural = { width: 400, height: 200 }
        const requested = { width: 800, height: 300 }
        // ============================================================================
        // ACT
        // ============================================================================
        const first = layoutResize('scale', natural, requested, { width: 800, height: 400 })
        const oldRedraw = layoutResize('scale', natural, requested, first)
        const oldAgain = layoutResize('scale', natural, requested, oldRedraw)
        const redraw = layoutResize('scale', natural, requested, first, requested)
        const again = layoutResize('scale', natural, requested, redraw, requested)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(redraw).toEqual(again)
        expect(redraw).toEqual({ width: 600, height: 300, scale: 1.5 })
        expect(oldRedraw).not.toEqual(oldAgain)
    })
    it('keeps the viewport on a next-layout change and fits Scale content when necessary', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const viewport = { width: 400, height: 300 }
        // ============================================================================
        // ACT
        // ============================================================================
        const fits = nextLayoutResize('scale', { width: 100, height: 80 }, viewport, 2)
        const overflow = nextLayoutResize('scale', { width: 800, height: 400 }, viewport, 2)
        const reflow = nextLayoutResize('reflow', { width: 800, height: 400 }, viewport, 2)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fits).toEqual({ ...viewport, scale: 2 })
        expect(overflow).toEqual({ ...viewport, scale: 0.5 })
        expect(reflow).toEqual({ ...viewport, scale: 1 })
    })
    it('uses Scale by default and follows either resized axis without changing aspect ratio', () => {
        // ARRANGE
        const natural = { width: 400, height: 200 }
        const previous = { width: 400, height: 200 }
        // ACT
        const wider = layoutResize(undefined, natural, { width: 800, height: 200 }, previous)
        const shorter = layoutResize('scale', natural, { width: 400, height: 100 }, previous)
        // ASSERT
        expect(wider).toEqual({ width: 800, height: 400, scale: 2 })
        expect(shorter).toEqual({ width: 200, height: 100, scale: 0.5 })
    })

    it('keeps Reflow dimensions independent and uses natural size without a user resize', () => {
        // ARRANGE
        const natural = { width: 400, height: 200 }
        // ACT
        const reflow = layoutResize('reflow', natural, { width: 200, height: 500 })
        const initial = layoutResize('scale', natural)
        // ASSERT
        expect(reflow).toEqual({ width: 200, height: 500, scale: 1 })
        expect(initial).toEqual({ width: 400, height: 200, scale: 1 })
    })
})
