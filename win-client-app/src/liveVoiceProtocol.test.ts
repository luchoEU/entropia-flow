import { describe, expect, it } from 'bun:test';
import { createLiveToken, liveSetup, liveUrl, pcm16 } from './liveVoiceProtocol';

describe('Gemini Live voice protocol', () => {
    it('requests a short-lived token without putting the API key in a URL or error', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: any[] = [];
        const fetcher = (async (...args: any[]) => { calls.push(args); return { ok: true, json: async () => ({ name: 'short lived' }) }; }) as typeof fetch;

        // ============================================================================
        // ACT
        // ============================================================================
        const token = await createLiveToken('private-key', fetcher);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls[0][0]).not.toContain('private-key');
        expect(calls[0][1].headers['x-goog-api-key']).toBe('private-key');
        expect(liveUrl(token)).toContain('access_token=short%20lived');
        expect(liveUrl(token)).not.toContain('private-key');
    });

    it('uses the selected compatible voice model and rejects unknown profiles', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const selected = 'gemini-3.8-live-extended-thinking';
        // ============================================================================
        // ACT
        // ============================================================================
        const setup = liveSetup('layout', [], selected);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(setup.setup.model).toBe(`models/${selected}`);
        expect(() => liveSetup('layout', [], 'unsupported')).toThrow('Settings');
    });

    it('includes the layout name and description in the initial voice context', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { name: 'My layout', description: 'Tracks mining' };
        // ============================================================================
        // ACT
        // ============================================================================
        const setup = liveSetup('layout', [], 'gemini-3.8-live', layout);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(setup.setup.systemInstruction.parts[0].text).toContain('My layout');
        expect(setup.setup.systemInstruction.parts[0].text).toContain('Tracks mining');
    });

    it('offers a read-only layout question tool with a compact summary', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { name: 'Hunt', description: 'Tracks hunts', author: 'Avatar', roles: ['hunter'], dependencies: ['stats'], resizeMode: 'scale' as const };
        // ============================================================================
        // ACT
        // ============================================================================
        const setup = liveSetup('layout', [], undefined, layout);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(setup.setup.tools[0].functionDeclarations.map(item => item.name)).toContain('ask_layout');
        expect(setup.setup.systemInstruction.parts[0].text).toContain('hunter');
        expect(liveSetup('design system', []).setup.tools[0].functionDeclarations.map(item => item.name)).not.toContain('ask_layout');
    });

    it('sets up a native audio session with the editing tool and encodes little-endian PCM', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history = [{ role: 'user' as const, text: 'Make it blue' }];

        // ============================================================================
        // ACT
        // ============================================================================
        const config = liveSetup('layout', history);
        const audio = pcm16(new Float32Array([-1, 0, 1]));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(config.setup.generationConfig.responseModalities).toEqual(['AUDIO']);
        expect(config.setup.tools[0].functionDeclarations[0].name).toBe('edit_entity');
        expect(config.setup.systemInstruction.parts[0].text).toContain('Make it blue');
        expect([...audio]).toEqual([0, 128, 0, 0, 255, 127]);
    });
});
