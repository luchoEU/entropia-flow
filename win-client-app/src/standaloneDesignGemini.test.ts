import { describe, expect, it } from 'bun:test';
import { OverlayDesignSystems, DEFAULT_SYSTEM_ID } from './overlayDesignSystems';
import { createDesignGenerator } from './standaloneDesignGemini';

describe('standalone design Gemini generator', () => {
    it('does not send custom component definitions without approval', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} };
        const system = (await new OverlayDesignSystems(area).load()).systems[DEFAULT_SYSTEM_ID];
        system.customComponents = { custom: { className: 'custom', css: '.custom{}', exampleMarkup: '<div class="custom"></div>' } };
        const original = globalThis.fetch; let sent = false;
        globalThis.fetch = (async () => { sent = true; throw new Error('Unexpected request'); }) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await Promise.allSettled([createDesignGenerator('key', 'model')(system, [], 'Change', new AbortController().signal)]);

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result[0].status).toBe('rejected');
            expect(sent).toBe(false);
        } finally { globalThis.fetch = original; }
    });
});
