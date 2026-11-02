import { layoutResize } from './layoutResize'

describe('layout resizing', () => {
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
