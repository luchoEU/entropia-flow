import { expect, it } from 'bun:test';

it('defaults the bundled client to release and enables development only explicitly', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const path = require.resolve('../webpack.config.js');
    const previous = process.env.ENTROPIA_DEVELOPMENT_BUILD;
    const flag = (value?: string) => {
        if (value === undefined) delete process.env.ENTROPIA_DEVELOPMENT_BUILD;
        else process.env.ENTROPIA_DEVELOPMENT_BUILD = value;
        delete require.cache[path];
        return require(path).plugins[0].definitions.__ENTROPIA_DEVELOPMENT__;
    };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const release = flag();
        const development = flag('1');
        const explicitRelease = flag('0');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(release).toBe('false');
        expect(development).toBe('true');
        expect(explicitRelease).toBe('false');
    } finally {
        if (previous === undefined) delete process.env.ENTROPIA_DEVELOPMENT_BUILD;
        else process.env.ENTROPIA_DEVELOPMENT_BUILD = previous;
        delete require.cache[path];
    }
});
