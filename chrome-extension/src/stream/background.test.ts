import loadBackground, { BackgroundType } from './background'

describe('overlay backgrounds with nested previews', () => {
    it('renders and switches the overlay background without removing preview canvases', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = document.createElement('div')
        root.id = 'background-test-overlay'
        const preview = document.createElement('div')
        const previewCanvas = document.createElement('canvas')
        preview.append(previewCanvas)
        root.append(preview)
        document.body.append(root)
        const previous = global.ResizeObserver
        global.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as any
        const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1)
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await loadBackground(BackgroundType.Light, root)
            const solid = root.querySelector(':scope > .background-test-overlay-solid-container')
            await loadBackground(BackgroundType.Transparent_White, root)
            const transparentColor = root.style.color
            await loadBackground(BackgroundType.Matrix, root)
            const ownCanvas = Array.from(root.children).find(child => child.tagName === 'CANVAS')
            await loadBackground(BackgroundType.Transparent_Black, root)

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(solid).not.toBeNull()
            expect(root.contains(solid)).toBe(false)
            expect(transparentColor).toBe('white')
            expect(ownCanvas).toBeDefined()
            expect(root.contains(previewCanvas)).toBe(true)
            expect(root.contains(ownCanvas!)).toBe(false)
            expect(root.style.color).toBe('black')
        } finally {
            root.remove()
            frame.mockRestore()
            global.ResizeObserver = previous
        }
    })
})
