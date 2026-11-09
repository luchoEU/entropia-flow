import { describe, expect, it } from 'bun:test';
import { createLayoutGenerator } from './standaloneLayoutGemini';
import { OverlayDesignSystems, DEFAULT_SYSTEM_ID } from './overlayDesignSystems';

describe('standalone layout Gemini generator', () => {
    it('records available transport context when no response is received', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
        const records = new Map<string, string>();
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => records.set(key, value) } };
        globalThis.fetch = (async () => { throw new TypeError('Load failed', { cause: Object.assign(new Error('connection failed secret-key'), { code: 'ECONNRESET' }) }); }) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await expect(createLayoutGenerator('secret-key', 'model', '')({ name: 'Layout', author: '', lastModified: 0, backgroundType: 0 }, [], 'Change', new AbortController().signal, 'one')).rejects.toThrow('Load failed');
            const record = JSON.parse([...records.values()][0]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(record.request).toMatchObject({ serviceHost: 'generativelanguage.googleapis.com', operation: 'generateContent', responseReceived: false, httpStatus: null, interrupted: false });
            expect(record.request.durationMs).toBeGreaterThanOrEqual(0);
            expect(record.error.cause).toMatchObject({ code: 'ECONNRESET', message: 'connection failed [redacted]' });
            expect(JSON.stringify(record)).not.toContain('secret-key');
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
    });
    it('sends variable type descriptions and parses a conversational undo', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = globalThis.fetch;
        let request: any;
        globalThis.fetch = (async (_url: any, init: any) => {
            request = JSON.parse(init.body);
            return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"explanation":"Undone","action":"undo"}' }] } }] }), { status: 200 });
        }) as typeof fetch;
        const generate = createLayoutGenerator('key', 'model', 'loot: number');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await generate({ name: 'Layout', author: '', lastModified: 0, backgroundType: 0 }, [{ role: 'user', text: 'Undo' }], 'Undo', new AbortController().signal, 'one');

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.action).toBe('undo');
            expect(request.system_instruction.parts[0].text).toContain('loot: number');
            expect(request.system_instruction.parts[0].text).toContain('return { total: helper }');
            expect(request.system_instruction.parts[0].text).toContain('legacy automatic exports');
            expect(request.system_instruction.parts[0].text).toContain('{{image.name}}');
            expect(request.system_instruction.parts[0].text).toContain('return { total: helper }');
            expect(request.system_instruction.parts[0].text).toContain('legacy automatic exports');
            expect(request.system_instruction.parts[0].text).toContain('{{image.name}}');
            expect(request.contents).toEqual([{ role: 'user', parts: [{ text: 'Undo' }] }]);
        } finally {
            globalThis.fetch = original;
        }
    });

    it('records the actual editing prompt and history without the API key', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch; const originalNeutralino = (globalThis as any).Neutralino;
        const records = new Map<string, string>(); let request: any;
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => records.set(key, value) } };
        globalThis.fetch = (async (_url: any, init: any) => { request = JSON.parse(init.body); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"explanation":"Done"}' }] } }] })); }) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await createLayoutGenerator('private-key', 'model', 'loot: number')({ name: 'Layout', author: '', lastModified: 0, backgroundType: 0 }, [{ role: 'user', text: 'Explain' }], 'Explain', new AbortController().signal, 'one');
            // ============================================================================
            // ASSERT
            // ============================================================================
            const snapshot = JSON.parse([...records.values()][0]);
            expect(snapshot.system).toBe(request.system_instruction.parts[0].text);
            expect(snapshot.input).toBe('Explain');
            expect(snapshot.status).toBe('completed');
            expect(snapshot.response).toBe('{"explanation":"Done"}');
            expect(JSON.stringify(snapshot)).not.toContain('private-key');
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
    });

    it('retains long request and response text without truncation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
        const records = new Map<string, string>();
        const input = 'x'.repeat(210000), response = JSON.stringify({ explanation: 'y'.repeat(210000) });
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => records.set(key, value) } };
        globalThis.fetch = (async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: response }] } }] }))) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await createLayoutGenerator('secret-key', 'model', '')({ name: 'Layout', author: '', lastModified: 0, backgroundType: 0 }, [{ role: 'user', text: input }], input, new AbortController().signal, 'one');
            const record = JSON.parse([...records.values()][0]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(record.input).toBe(input);
            expect(record.response).toBe(response);
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
    });
    it('records the failing request stage and sanitized provider error', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
        const records = new Map<string, string>();
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => records.set(key, value) } };
        globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for secret-key' } }), { status: 429 })) as typeof fetch;
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            await expect(createLayoutGenerator('secret-key', 'model', '')({ name: 'Layout', author: '', lastModified: 0, backgroundType: 0 }, [], 'Change it', new AbortController().signal, 'one')).rejects.toThrow();
            const record = JSON.parse([...records.values()][0]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(record).toMatchObject({ status: 'failed', stage: 'request', error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for [redacted]' } });
            expect(record.request).toMatchObject({ responseReceived: true, httpStatus: 429 });
            expect(JSON.stringify(record)).not.toContain('secret-key');
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
    });
    it('records response parsing failures rather than marking the request complete', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
        const records = new Map<string, string>();
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => records.set(key, value) } };
        globalThis.fetch = (async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'not JSON' }] } }] }))) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await expect(createLayoutGenerator('key', 'model', '')({ name: 'Layout', author: '', lastModified: 0, backgroundType: 0 }, [], 'Change', new AbortController().signal, 'one')).rejects.toThrow('JSON');
            const record = JSON.parse([...records.values()][0]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(record).toMatchObject({ status: 'failed', stage: 'response parsing', response: 'not JSON', error: { name: 'Error' } });
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
    });
    it('does not send custom component definitions without approval', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = { get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} };
        const design = (await new OverlayDesignSystems(area).load()).systems[DEFAULT_SYSTEM_ID];
        design.customComponents = { custom: { className: 'custom', css: '.custom{}', exampleMarkup: '<div class="custom"></div>' } };
        const original = globalThis.fetch;
        let sent = false;
        globalThis.fetch = (async () => { sent = true; throw new Error('Unexpected request'); }) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const generate = createLayoutGenerator('key', 'model', '', design);
            const result = await Promise.allSettled([generate({ name: 'Layout', author: '', lastModified: 0, backgroundType: 0 }, [], 'Change', new AbortController().signal, 'one')]);

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result[0].status).toBe('rejected');
            expect(sent).toBe(false);
        } finally { globalThis.fetch = original; }
    });

});
