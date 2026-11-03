import { layoutResize, nextLayoutResize, macLayoutSelectionResize, macStableResize } from './layoutResize'

describe('layout resizing', () => {
    it('reproduces the fixed viewport behavior of the previous fit path', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const natural = { width: 300, height: 100 }
        const viewport = { width: 400, height: 300 }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = nextLayoutResize('scale', natural, viewport, 2)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ ...viewport, scale: 4 / 3 })
    })
    it('sizes a Mac selection to its natural ratio at the existing zoom', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const natural = { width: 300, height: 100 }
        const viewport = { width: 400, height: 300 }
        // ============================================================================
        // ACT
        // ============================================================================
        const selected = macLayoutSelectionResize('scale', natural, viewport, 2)
        const reflow = macLayoutSelectionResize('reflow', natural, viewport, 2)
        const bounded = macLayoutSelectionResize('scale', natural, viewport, 2, { width: 450, height: 500 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected).toEqual({ width: 600, height: 200, scale: 2 })
        expect(reflow).toEqual({ ...viewport, scale: 1 })
        expect(bounded).toEqual({ width: 450, height: 150, scale: 1.5 })
    })
    it('reproduces distortion when natural dimensions are independently clamped', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const natural = { width: 80, height: 30 }
        const minimum = { width: 100, height: 50 }
        // ============================================================================
        // ACT
        // ============================================================================
        const oldSize = { width: Math.max(natural.width, minimum.width), height: Math.max(natural.height, minimum.height) }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(oldSize.width / oldSize.height).not.toBe(natural.width / natural.height)
    })
    it('honors minimum dimensions without distorting a Mac Scale selection', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const natural = { width: 80, height: 30 }
        const minimum = { width: 100, height: 50 }
        // ============================================================================
        // ACT
        // ============================================================================
        const size = macLayoutSelectionResize('scale', natural, { width: 400, height: 300 }, 1, undefined, minimum)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(size.width).toBe(133)
        expect(size.height).toBe(50)
        expect(size.scale).toBeCloseTo(5 / 3)
    })
    it('reproduces zoom loss when a growing layout is fitted into the saved viewport', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const viewport = { width: 400, height: 200 }
        const growingContent = { width: 400, height: 1000 }
        // ============================================================================
        // ACT
        // ============================================================================
        const oldFit = nextLayoutResize('scale', growingContent, viewport, Infinity)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(oldFit.scale).toBe(0.2)
    })
    it('keeps zoom and viewport during content redraws and scales with a manual resize', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = { width: 400, height: 200 }
        // ============================================================================
        // ACT
        // ============================================================================
        const redraw = macStableResize(previous, previous, 0.8)
        const resized = macStableResize({ width: 600, height: 300 }, previous, 0.8)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(redraw).toEqual({ ...previous, scale: 0.8 })
        expect(resized.width).toBe(600)
        expect(resized.height).toBe(300)
        expect(resized.scale).toBeCloseTo(1.2)
    })
    it('keeps fixed zoom as natural content changes and applies absolute viewport limits', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = { width: 400, height: 200 }
        const minimum = { width: 100, height: 50 }
        const maximum = { width: 600, height: 400 }
        // ============================================================================
        // ACT
        // ============================================================================
        const grown = macStableResize(previous, previous, 2, { width: 350, height: 120 }, maximum, minimum)
        const shrunk = macStableResize(previous, previous, 2, { width: 30, height: 10 }, maximum, minimum)
        const normal = macStableResize(previous, previous, 2, { width: 150, height: 120 }, maximum, minimum)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(grown).toEqual({ width: 600, height: 240, scale: 2 })
        expect(shrunk).toEqual({ width: 100, height: 50, scale: 2 })
        expect(normal).toEqual({ width: 300, height: 240, scale: 2 })
    })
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
