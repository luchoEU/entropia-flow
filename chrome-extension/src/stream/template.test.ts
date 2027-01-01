/**
 * @jest-environment jsdom
 */
import { renderHtmlTemplate } from './template'

describe('HTML template images', () => {
    it('keeps an image bundled with the desktop client, served from its own origin', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const template = '<img src="{{img.logoWhite}}">'
        const variables = { img: { logoWhite: 'flow://localhost/stream/img/flow128w.png' } }

        // ============================================================================
        // ACT
        // ============================================================================
        const html = renderHtmlTemplate(template, variables)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).toMatch(/src="flow:/)
    })

    it('still removes script addresses and other unknown schemes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const template = '<a href="{{{script}}}">a</a><img src="{{{other}}}">'
        const variables = { script: 'javascript:alert(1)', other: 'flow://elsewhere/a.png' }

        // ============================================================================
        // ACT
        // ============================================================================
        const html = renderHtmlTemplate(template, variables)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).not.toMatch(/javascript:|elsewhere/)
    })
})
