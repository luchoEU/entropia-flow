import { describe, expect, it } from 'bun:test';
import { validateCss, validateNoAutoplay } from './overlayValidation';

describe('overlay CSS validation', () => {
    it('accepts balanced CSS and rejects unfinished rules without misreading strings or comments', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const valid = '.a { content: "}"; color: rgb(1, 2, 3); /* { */ }';
        const invalid = '.a { color: red;';

        // ============================================================================
        // ACT
        // ============================================================================
        const checkValid = () => validateCss(valid);
        const checkInvalid = () => validateCss(invalid);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(checkValid).not.toThrow();
        expect(checkInvalid).toThrow('Invalid CSS');
    });

    it('rejects autoplay on media while allowing the word in another attribute', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const autoplay = '<video autoplay controls></video>';
        const userActivated = '<video title="autoplay example" controls></video>';

        // ============================================================================
        // ACT
        // ============================================================================
        const invalid = () => validateNoAutoplay(autoplay);
        const valid = () => validateNoAutoplay(userActivated);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(invalid).toThrow('user activation');
        expect(valid).not.toThrow();
    });

});
