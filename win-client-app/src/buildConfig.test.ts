import { describe, expect, it } from 'bun:test';
import config from '../tsconfig.json';

describe('Windows TypeScript build configuration', () => {
    it('sets a shared root for client and extension source files', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const options = config.compilerOptions as { rootDir?: string };

        // ============================================================================
        // ACT
        // ============================================================================
        const root = options.rootDir;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(root).toBe('..');
    });

    it('keeps dependency JavaScript outside the TypeScript source program', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const options = config.compilerOptions as { allowJs?: boolean };

        // ============================================================================
        // ACT
        // ============================================================================
        const compilesJavaScript = options.allowJs === true;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(compilesJavaScript).toBe(false);
    });

});
