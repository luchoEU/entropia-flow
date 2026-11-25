import { describe, expect, it } from 'bun:test';
import { createLayoutGenerator, definitionLookup } from './standaloneLayoutGemini';
import { OverlayDesignSystems, DEFAULT_SYSTEM_ID } from './overlayDesignSystems';
import { callGemini, callGeminiWithTools } from '../../chrome-extension/src/view/services/geminiService';

describe('standalone layout Gemini generator', () => {
    it('does not wait for diagnostic writes before sending or completing a request', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = globalThis.fetch; let sent = false;
        globalThis.fetch = (async () => { sent = true; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'done' }] } }] })); }) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await Promise.race([callGemini('key', 'instructions', [], 'question', 'model', undefined, undefined, () => new Promise(() => {})), new Promise<string>(resolve => setTimeout(() => resolve('timed out'), 100))]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(sent).toBe(true); expect(result).toBe('done');
        } finally { globalThis.fetch = original; }
    });
    it('continues when the diagnostic response copy is unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = globalThis.fetch;
        globalThis.fetch = (async () => { const response = new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'done' }] } }] })); response.clone = () => { throw new Error('diagnostic copy unavailable'); }; return response; }) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await callGemini('key', 'instructions', [], 'question', 'model', undefined, undefined, async () => {});
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result).toBe('done');
        } finally { globalThis.fetch = original; }
    });
    it('times each tool result and preserves results when diagnostics fail', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch;
        const exchanges: any[] = [];
        let requests = 0;
        globalThis.fetch = (async () => {
            requests++;
            const parts = requests === 1 ? ['ok', 'returned-error', 'throws'].map(name => ({ functionCall: { name, args: {} } })) : [{ text: 'done' }];
            return new Response(JSON.stringify({ candidates: [{ content: { parts } }] }));
        }) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await callGeminiWithTools('key', 'system', [], 'question', 'model', new AbortController().signal, async name => {
                if (name === 'throws') throw new Error('failed');
                return name === 'returned-error' ? { error: 'unavailable' } : { value: 1 };
            }, undefined, async exchange => { exchanges.push(exchange); throw new Error('diagnostic unavailable'); });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result).toBe('done');
            expect(exchanges.map(item => [item.round, item.index, item.outcome])).toEqual([[1, 1, 'completed'], [1, 2, 'error'], [1, 3, 'failed']]);
            expect(exchanges.every(item => typeof item.startedAt === 'number' && item.durationMs >= 0)).toBe(true);
        } finally { globalThis.fetch = originalFetch; }
    });
    it('marks a tool call interrupted when cancellation occurs during execution', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch;
        const abort = new AbortController(); const exchanges: any[] = []; let calls = 0;
        globalThis.fetch = (async () => {
            calls++;
            return new Response(JSON.stringify({ candidates: [{ content: { parts: calls === 1 ? [{ functionCall: { name: 'lookup', args: {} } }] : [{ text: 'done' }] } }] }));
        }) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await callGeminiWithTools('key', 'system', [], 'question', 'model', abort.signal, async () => { abort.abort(); throw new Error('cancelled'); }, undefined, async exchange => { exchanges.push(exchange); });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(exchanges[0]).toMatchObject({ outcome: 'interrupted', round: 1, index: 1 });
        } finally { globalThis.fetch = originalFetch; }
    });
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

    it('records only the current request data in a correlated diagnostic', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino, originalOs = (globalThis as any).NL_OS;
        const records = new Map<string, string>();
        (globalThis as any).NL_OS = 'Linux';
        (globalThis as any).Neutralino = { storage: { getData: async (key: string) => records.get(key), getKeys: async () => [...records.keys()], setData: async (key: string, value: string) => { records.set(key, value); } } };
        globalThis.fetch = (async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"explanation":"Done"}' }] } }], instructions: 'repeated system instructions', tools: [{ name: 'repeated-tool-definition' }] }))) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await createLayoutGenerator('secret-key', 'model', '')({ name: 'Layout', author: '', lastModified: 0 }, [{ role: 'user', text: 'older private context' }, { role: 'user', text: 'current' }], 'current', new AbortController().signal, 'correlated-layout', '11111111-1111-4111-8111-111111111113', Date.now());
            for (let i = 0; i < 100 && ![...records.values()].some(value => value.includes('completed')); i++) await new Promise(resolve => setTimeout(resolve, 2));
            // ============================================================================
            // ASSERT
            // ============================================================================
            const value = [...records.values()][0];
            expect(value).toContain('completed');
            expect(value).toContain('Done');
            expect(value).not.toContain('older private context');
            expect(value).not.toContain('secret-key');
            expect(value).not.toContain('repeated system instructions');
            expect(value).not.toContain('repeated-tool-definition');
            expect(records.size).toBe(1);
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; (globalThis as any).NL_OS = originalOs; }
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
            expect(snapshot.system).toBeUndefined();
            expect(snapshot.rounds[0].request.system_instruction.parts[0].text).toBe(request.system_instruction.parts[0].text);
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
    it('retries plain text and displays the second answer', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
        const records = new Map<string, string>();
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => records.set(key, value) } };
        let calls = 0;
        globalThis.fetch = (async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: ++calls === 1 ? 'first answer' : 'second answer' }] } }] }))) as typeof fetch;
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await createLayoutGenerator('key', 'model', '')({ name: 'Layout', author: '', lastModified: 0, backgroundType: 0 }, [], 'Change', new AbortController().signal, 'one');
            const record = JSON.parse([...records.values()][0]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result).toEqual({ explanation: 'second answer' });
            expect(calls).toBe(2);
            expect(record).toMatchObject({ status: 'completed', response: 'second answer' });
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
    });
    for (const provider of ['gemini', 'openai'] as const) {
        it(`accepts a structured correction from ${provider}`, async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const original = globalThis.fetch; const requests: any[] = [];
            globalThis.fetch = (async (_url: any, init: any) => {
                requests.push(JSON.parse(init.body));
                const text = requests.length === 1 ? 'First answer' : '{"explanation":"Corrected"}';
                return Response.json(provider === 'openai' ? { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] } : { candidates: [{ content: { parts: [{ text }] } }] });
            }) as typeof fetch;
            try {
                // ============================================================================
                // ACT
                // ============================================================================
                const result = await createLayoutGenerator('key', 'model', '', undefined, undefined, provider)({ name: 'Layout', author: '', lastModified: 0 }, [], 'Explain', new AbortController().signal, 'one');
                // ============================================================================
                // ASSERT
                // ============================================================================
                expect(result).toEqual({ explanation: 'Corrected' });
                expect(requests).toHaveLength(2);
                expect(JSON.stringify(requests[1])).toContain('First answer');
            } finally { globalThis.fetch = original; }
        });
    }
    it('rejects malformed JSON without retrying it as plain text', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = globalThis.fetch; let calls = 0;
        globalThis.fetch = (async () => { calls++; return Response.json({ candidates: [{ content: { parts: [{ text: '{"explanation":' }] } }] }); }) as typeof fetch;
        try {
            // ============================================================================
            // ACT / ASSERT
            // ============================================================================
            await expect(createLayoutGenerator('key', 'model', '')({ name: 'Layout', author: '', lastModified: 0 }, [], 'Change', new AbortController().signal, 'one')).rejects.toThrow();
            expect(calls).toBe(1);
        } finally { globalThis.fetch = original; }
    });
    it('does not retry after cancellation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = globalThis.fetch; const controller = new AbortController(); let calls = 0;
        globalThis.fetch = (async () => { calls++; controller.abort(); return Response.json({ candidates: [{ content: { parts: [{ text: 'Answer' }] } }] }); }) as typeof fetch;
        try {
            // ============================================================================
            // ACT / ASSERT
            // ============================================================================
            await expect(createLayoutGenerator('key', 'model', '')({ name: 'Layout', author: '', lastModified: 0 }, [], 'Explain', controller.signal, 'one')).rejects.toThrow();
            expect(calls).toBe(1);
        } finally { globalThis.fetch = original; }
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

describe('definition lookup', () => {
    it('retains the request round when the transport fails before a response', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
        const records = new Map<string, string>();
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => records.set(key, value) } };
        globalThis.fetch = (async () => { throw new Error('Network unavailable'); }) as typeof fetch;
        const sources = { stream: async () => ({ layouts: {} } as any), designs: async () => ({ systems: {}, histories: {}, selectedId: '' } as any), variables: async () => '' };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await expect(createLayoutGenerator('key', 'model', '', undefined, sources)({ name: 'Current', author: '', lastModified: 0 }, [], 'Explain', new AbortController().signal, 'current')).rejects.toThrow('Network unavailable');
            const record = JSON.parse([...records.values()][0]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(record.status).toBe('failed');
            expect(record.rounds).toHaveLength(2);
            expect(record.rounds[0].request.contents[0].parts[0].text).toBe('Explain');
            expect(record.rounds[1]).toMatchObject({ startedAt: expect.any(Number), durationMs: expect.any(Number) });
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
    });
    it('records the unsuccessful HTTP round with the credential redacted', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
        const records = new Map<string, string>();
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => records.set(key, value) } };
        globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'secret-key exhausted' } }), { status: 429 })) as typeof fetch;
        const sources = { stream: async () => ({ layouts: {} } as any), designs: async () => ({ systems: {}, histories: {}, selectedId: '' } as any), variables: async () => '' };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await expect(createLayoutGenerator('secret-key', 'model', '', undefined, sources)({ name: 'Current', author: '', lastModified: 0 }, [], 'Explain', new AbortController().signal, 'current')).rejects.toThrow();
            const record = JSON.parse([...records.values()][0]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(record.rounds[0].request.tools[0].functionDeclarations.map((tool: any) => tool.name)).toContain('get_layout_specification_template');
            expect(record.rounds[0].request.system_instruction.parts[0].text).toContain('include an updated layoutSpecification in the same changes');
            expect(record.rounds[0].request.system_instruction.parts[0].text).toContain('describe its actual behavior and presentation; do not change its code unless requested');
            expect(record.rounds[1].status).toBe(429);
            expect(record.rounds[1].response).toContain('[redacted] exhausted');
            expect(JSON.stringify(record)).not.toContain('secret-key');
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
    });
    it('finds definitions and identifies available versions', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { definitionLookup } = await import('./standaloneLayoutGemini');
        const layout = { name: 'Hunting', formulaJavaScript: 'return 2', dependencies: ['calc'] };
        const lookup = definitionLookup({ stream: async () => ({ layouts: { hunt: layout }, modules: [{ id: 'calc', name: 'Calculation', source: 'return 1', dependencies: [] }], layoutEditing: { hunt: { undo: [{ name: 'Old Hunting' }], redo: [] } } } as any), designs: async () => ({ systems: {}, histories: {}, selectedId: 'default' } as any), variables: async () => '- inventoryTime (number) - last update\n- loot (Array)' });
        // ============================================================================
        // ACT
        // ============================================================================
        const found = await lookup('find_definitions', { kind: 'layout', query: 'hunt' });
        const current = await lookup('get_definition', { kind: 'layout', id: 'hunt' });
        const previous = await lookup('get_definition', { kind: 'layout', id: 'hunt', version: '1' });
        const unavailable = await lookup('get_definition', { kind: 'module', id: 'calc', version: '1' });
        const variables = await lookup('find_definitions', { kind: 'variable', query: 'inventory' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(found).toEqual([{ id: 'hunt', name: 'Hunting', description: undefined }]);
        expect(current).toMatchObject({ version: 2, total: 2, definition: layout, selectedDesignSystemId: 'default' });
        expect(previous).toMatchObject({ version: 1, definition: { name: 'Old Hunting' } });
        expect(unavailable).toMatchObject({ error: expect.stringContaining('unavailable') });
        expect(variables).toEqual(['- inventoryTime (number) - last update']);
    });
    it('discovers the runtime search contract and source-based examples without exposing state', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { definitionLookup } = await import('./standaloneLayoutGemini');
        const lookup = definitionLookup({ stream: async () => ({ layouts: { inventory: { name: 'Inventory', htmlTemplate: '<div data-search-scope><input data-search-input><tr data-search-row></tr></div>', state: { secret: 'private-live-value' } }, unrelated: { name: 'Other' } } } as any), designs: async () => ({ systems: {}, histories: {}, selectedId: '' } as any), variables: async () => '' });
        // ============================================================================
        // ACT
        // ============================================================================
        const references = await lookup('find_definitions', { kind: 'reference', query: 'immediate local filter input' });
        const reference = await lookup('get_definition', { kind: 'reference', id: 'overlay-interactions' });
        const recipeReferences = await lookup('find_definitions', { kind: 'reference', query: 'crafter-recipe-load' });
        const examples = await lookup('find_definitions', { kind: 'layout', query: 'local data-search-input' });
        const missing = await lookup('find_definitions', { kind: 'reference', query: 'unfindablexyz' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(references).toEqual([expect.objectContaining({ id: 'overlay-interactions' })]);
        expect(JSON.stringify(reference)).toContain('entire textContent');
        expect(JSON.stringify(reference)).toContain('no name-only selector');
        expect(recipeReferences).toEqual([expect.objectContaining({ id: 'overlay-interactions' })]);
        expect(JSON.stringify(reference)).toContain('data-crafter-queue-name');
        expect(JSON.stringify(reference)).toContain('three downloads concurrently');
        expect(JSON.stringify(reference)).toContain('inventory-session-start');
        expect(JSON.stringify(reference)).toContain('without clearing the game log');
        expect(examples).toEqual([expect.objectContaining({ id: 'inventory' })]);
        expect(JSON.stringify(examples)).not.toContain('private-live-value');
        expect(missing).toEqual([]);
    });
    it('sends a tool result to Gemini and records it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
        const records = new Map<string, string>(); const requests: any[] = [];
        (globalThis as any).Neutralino = { storage: { setData: async (key: string, value: string) => records.set(key, value) } };
        globalThis.fetch = (async (_url: any, init: any) => {
            requests.push(JSON.parse(init.body));
            const parts = requests.length === 1 ? [{ functionCall: { name: 'get_definition', args: { kind: 'layout', id: 'hunt' } } }] : [{ text: '{"explanation":"Hunting uses the saved formula."}' }];
            return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts } }] }));
        }) as typeof fetch;
        const sources = { stream: async () => ({ layouts: { hunt: { name: 'Hunting', formulaJavaScript: 'return 1' } } } as any), designs: async () => ({ systems: {}, histories: {}, selectedId: 'default' } as any), variables: async () => '' };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await createLayoutGenerator('private-key', 'model', '', undefined, sources)({ name: 'Current', author: '', lastModified: 0 }, [], 'How does Hunting work?', new AbortController().signal, 'current');
            const record = JSON.parse([...records.values()][0]);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.explanation).toContain('saved formula');
            expect(requests).toHaveLength(2);
            expect(requests[0].system_instruction.parts[0].text).toContain('Never invent definitions, values, behavior, or lookup results.');
            expect(requests[0].system_instruction.parts[0].text).toContain('Distinguish inference from retrieved facts.');
            expect(requests[1].contents[2].parts[0].functionResponse.response.result.definition.formulaJavaScript).toBe('return 1');
            expect(record.toolExchanges[0].result).toMatchObject({ id: 'hunt', state: 'saved' });
            expect(record.toolExchanges[0].durationMs).toBeGreaterThanOrEqual(0);
            expect(record.toolExchanges[0]).toMatchObject({ round: 1, index: 1, outcome: 'completed', startedAt: expect.any(Number), durationMs: expect.any(Number) });
            expect(record.rounds[1]).toMatchObject({ startedAt: expect.any(Number), durationMs: expect.any(Number) });
            expect(record.rounds).toHaveLength(4);
            expect(record.rounds[0].request).toEqual(requests[0]);
            expect(record.rounds[2].request).toEqual(requests[1]);
            expect(JSON.parse(record.rounds[1].response).candidates[0].content.parts[0].functionCall.name).toBe('get_definition');
            expect(JSON.parse(record.rounds[3].response).candidates[0].content.parts[0].text).toContain('saved formula');
            expect(JSON.stringify(record)).not.toContain('private-key');
        } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
    });
});

it('passes a captured overlay to Gemini as image data and omits it from diagnostics', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = globalThis.fetch;
    const requests: any[] = [], rounds: any[] = [], exchanges: any[] = [];
    const image = { type: 'overlay_screenshot', mimeType: 'image/png', data: 'c2VjcmV0', layoutId: 'hunt', overlayId: 'one' };
    globalThis.fetch = (async (_url: unknown, options: any) => {
        requests.push(JSON.parse(options.body));
        return Response.json({ candidates: [{ content: { parts: requests.length === 1
            ? [{ functionCall: { name: 'capture_overlay', args: { layoutId: 'hunt' } } }]
            : [{ text: 'Done' }] } }] });
    }) as typeof fetch;
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await callGeminiWithTools('key', 'system', [], 'Inspect', 'model', new AbortController().signal,
            async () => image, undefined, async event => { exchanges.push(event); }, async event => { rounds.push(event); }, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(requests[0].tools[0].functionDeclarations.map((tool: any) => tool.name)).toContain('capture_overlay');
        expect(requests[1].contents.at(-1).parts[1]).toEqual({ inlineData: { mimeType: 'image/png', data: image.data } });
        expect(JSON.stringify({ rounds, exchanges })).not.toContain(image.data);
    } finally { globalThis.fetch = original; }
});

it('enables capture only for screenshot requests and only for identified layouts', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalFetch = globalThis.fetch;
    const originalNeutralino = (globalThis as any).Neutralino;
    const captures: string[] = [], requests: any[] = [];
    (globalThis as any).Neutralino = { storage: { setData: async () => {}, getData: async () => { throw { code: 'NE_ST_NOSTKEX' }; } } };
    let round = 0;
    globalThis.fetch = (async (_url: unknown, options: any) => {
        requests.push(JSON.parse(options.body));
        round++;
        return Response.json({ candidates: [{ content: { parts: round % 2
            ? [{ functionCall: { name: 'capture_overlay', args: { layoutId: 'other' } } }]
            : [{ text: '{"explanation":"done"}' }] } }] });
    }) as typeof fetch;
    const sources: any = { stream: async () => ({ layouts: { other: { name: 'Other Layout' } } }), designs: async () => ({ systems: {}, histories: {} }), variables: async () => '', capture: async (id: string) => { captures.push(id); return { ok: true }; } };
    const generator = createLayoutGenerator('key', 'model', '', undefined, sources);
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await generator({ name: 'Current', author: '', lastModified: 0 }, [], 'Explain the layout', new AbortController().signal, 'current');
        await generator({ name: 'Current', author: '', lastModified: 0 }, [], 'Screenshot the current overlay', new AbortController().signal, 'current');
        await generator({ name: 'Current', author: '', lastModified: 0 }, [], 'Screenshot Other Layout', new AbortController().signal, 'current');
        await generator({ name: 'Current', author: '', lastModified: 0 }, [{ role: 'assistant', text: 'May I capture a screenshot of Other Layout?' }, { role: 'user', text: 'yes' }], 'yes', new AbortController().signal, 'current');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(requests[0].tools[0].functionDeclarations.map((tool: any) => tool.name)).toContain('capture_overlay');
        expect(requests[2].tools[0].functionDeclarations.map((tool: any) => tool.name)).toContain('capture_overlay');
        expect(captures).toEqual(['other', 'other']);
        expect(requests[1].contents.at(-1).parts[0].functionResponse.response.result.error).toContain('Ask the user');
        expect(requests[3].contents.at(-1).parts[0].functionResponse.response.result.error).toContain('not identified');
    } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
});

it('returns Gemini 3 screenshot data inside the matching function response', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = globalThis.fetch;
    const requests: any[] = [], rounds: any[] = [];
    const image = { type: 'overlay_screenshot', mimeType: 'image/png', data: 'c2VjcmV0', layoutId: 'hunt', overlayId: 'one' };
    globalThis.fetch = (async (_url: unknown, options: any) => {
        requests.push(JSON.parse(options.body));
        return Response.json({ candidates: [{ content: { parts: requests.length === 1
            ? [{ functionCall: { id: 'call-id', name: 'capture_overlay', args: { layoutId: 'hunt' } } }]
            : [{ text: 'Done' }] } }] });
    }) as typeof fetch;
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await callGeminiWithTools('key', 'system', [], 'Inspect', 'gemini-3.1-pro', new AbortController().signal,
            async () => image, undefined, undefined, async event => { rounds.push(event); }, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        const response = requests[1].contents.at(-1).parts[0].functionResponse;
        expect(response.id).toBe('call-id');
        expect(response.response.result.image).toEqual({ $ref: 'overlay.png' });
        expect(response.parts[0].inlineData).toEqual({ mimeType: 'image/png', data: image.data, displayName: 'overlay.png' });
        expect(JSON.stringify(rounds)).not.toContain(image.data);
    } finally { globalThis.fetch = original; }
});

it('only inspects live rendered HTML when the conversation requests it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
    const requests: any[] = [], inspections: string[] = [];
    (globalThis as any).Neutralino = { storage: { setData: async () => {}, getData: async () => { throw { code: 'NE_ST_NOSTKEX' }; } } };
    globalThis.fetch = (async (_url: unknown, options: any) => {
        requests.push(JSON.parse(options.body));
        return Response.json({ candidates: [{ content: { parts: requests.length % 2
            ? [{ functionCall: { name: 'get_rendered_overlay', args: { layoutId: 'current' } } }]
            : [{ text: '{"explanation":"done"}' }] } }] });
    }) as typeof fetch;
    const sources: any = { stream: async () => ({ layouts: {} }), designs: async () => ({ systems: {}, histories: {} }), variables: async () => '', rendered: async (id: string) => { inspections.push(id); return { type: 'rendered_overlay', layoutId: id, overlayId: 'one', html: '<div>live-value</div>', css: '' }; } };
    const generator = createLayoutGenerator('key', 'model', '', undefined, sources);
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await generator({ name: 'Current', author: '', lastModified: 0 }, [], 'Explain this layout', new AbortController().signal, 'current');
        await generator({ name: 'Current', author: '', lastModified: 0 }, [], 'Show the rendered HTML', new AbortController().signal, 'current');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(inspections).toEqual(['current']);
        expect(requests[0].tools[0].functionDeclarations.map((tool: any) => tool.name)).toContain('get_rendered_overlay');
        expect(requests[1].contents.at(-1).parts[0].functionResponse.response.result.error).toContain('request rendered HTML');
        expect(requests[3].contents.at(-1).parts[0].functionResponse.response.result.html).toContain('live-value');
    } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
});

it('omits rendered HTML from Gemini diagnostic records while sending it to the model', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = globalThis.fetch, rounds: any[] = [], exchanges: any[] = [], requests: any[] = [];
    globalThis.fetch = (async (_url: unknown, options: any) => {
        requests.push(JSON.parse(options.body));
        return Response.json({ candidates: [{ content: { parts: requests.length === 1
            ? [{ functionCall: { name: 'get_rendered_overlay', args: { layoutId: 'hunt' } } }]
            : [{ text: 'Done' }] } }] });
    }) as typeof fetch;
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await callGeminiWithTools('key', 'system', [], 'Rendered HTML', 'model', new AbortController().signal,
            async () => ({ type: 'rendered_overlay', layoutId: 'hunt', overlayId: 'one', html: '<div>live-secret</div>', css: '' }), undefined,
            async event => { exchanges.push(event); }, async event => { rounds.push(event); }, false, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(requests[1].contents.at(-1).parts[0].functionResponse.response.result.html).toContain('live-secret');
        expect(JSON.stringify({ rounds, exchanges })).not.toContain('live-secret');
    } finally { globalThis.fetch = original; }
});

it('exposes live variables only on request and redacts tool results for both providers', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
    (globalThis as any).Neutralino = { storage: { setData: async () => {}, getData: async () => { throw { code: 'NE_ST_NOSTKEX' }; } } };
    const requests: any[] = [], inspections: string[] = [];
    const sources: any = { stream: async () => ({ layouts: {} }), designs: async () => ({ systems: {}, histories: {} }), variables: async () => '', liveVariables: async (id: string, _overlay: string, names: string[]) => { inspections.push(id); return { type: 'overlay_variables', layoutId: id, overlayId: 'one', values: [{ name: names[0], value: 'private-value' }] }; } };
    try {
        for (const provider of ['gemini', 'openai'] as const) {
            let calls = 0;
            globalThis.fetch = (async (_url: unknown, options: any) => {
                requests.push(JSON.parse(options.body)); calls++;
                if (provider === 'gemini') return Response.json({ candidates: [{ content: { parts: calls === 1 ? [{ functionCall: { name: 'get_overlay_variables', args: { layoutId: 'current', names: ['count'] } } }] : [{ text: '{"explanation":"done"}' }] } }] });
                return Response.json(calls === 1 ? { status: 'completed', output: [{ type: 'function_call', call_id: 'one', name: 'get_overlay_variables', arguments: '{"layoutId":"current","names":["count"]}' }] } : { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"explanation":"done"}' }] }] });
            }) as typeof fetch;
            // ============================================================================
            // ACT
            // ============================================================================
            await createLayoutGenerator('key', 'model', '', undefined, sources, provider)({ name: 'Current', author: '', lastModified: 0 }, [], provider === 'gemini' ? 'What is my DPP now?' : 'Read these values', new AbortController().signal, 'current');
        }
        const { redactOverlayData } = await import('../../chrome-extension/src/view/services/geminiService');
        const redacted = redactOverlayData({ type: 'overlay_variables', layoutId: 'current', overlayId: 'one', values: [{ value: 'private-value' }] });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(inspections).toEqual(['current', 'current']);
        expect(JSON.stringify(requests[1])).toContain('private-value');
        expect(JSON.stringify(requests[3])).toContain('private-value');
        expect(JSON.stringify(redacted)).not.toContain('private-value');
    } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
});


it('returns the layout specification template without reading or changing layout data', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let calls = 0;
    const sources = { stream: async () => { calls++; throw new Error('unexpected'); }, designs: async () => { calls++; throw new Error('unexpected'); }, variables: async () => { calls++; throw new Error('unexpected'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await definitionLookup(sources)('get_layout_specification_template', {}) as { sections: { name: string }[] };
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.sections.map(section => section.name)).toEqual(['Purpose', 'Data and calculations', 'Presentation', 'Interactions', 'Acceptance criteria']);
    expect(calls).toBe(0);
});

it('makes the specification template available to both standalone providers', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
    (globalThis as any).Neutralino = { storage: { setData: async () => {}, getData: async () => { throw { code: 'NE_ST_NOSTKEX' }; } } };
    const sources: any = { stream: async () => ({ layouts: {} }), designs: async () => ({ systems: {}, histories: {} }), variables: async () => '' };
    const exchanges: any[] = [];
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        for (const provider of ['gemini', 'openai'] as const) {
            const requests: any[] = [];
            globalThis.fetch = (async (_url: unknown, options: any) => {
                requests.push(JSON.parse(options.body));
                if (provider === 'gemini') return Response.json({ candidates: [{ content: { parts: requests.length === 1 ? [{ functionCall: { name: 'get_layout_specification_template', args: {} } }] : [{ text: '{"explanation":"done"}' }] } }] });
                return Response.json(requests.length === 1 ? { status: 'completed', output: [{ type: 'function_call', call_id: 'one', name: 'get_layout_specification_template', arguments: '{}' }] } : { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"explanation":"done"}' }] }] });
            }) as typeof fetch;
            await createLayoutGenerator('key', 'model', '', undefined, sources, provider)({ name: 'Current', author: '', lastModified: 0 }, [], 'Describe this layout', new AbortController().signal, 'current');
            exchanges.push(requests);
        }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(exchanges[0][0].tools[0].functionDeclarations.map((tool: any) => tool.name)).toContain('get_layout_specification_template');
        expect(exchanges[1][0].tools.map((tool: any) => tool.name)).toContain('get_layout_specification_template');
        expect(JSON.stringify(exchanges[0][1])).toContain('Acceptance criteria');
        expect(JSON.stringify(exchanges[1][1])).toContain('Acceptance criteria');
    } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
});

it('allows a contextual request to read the discussed DPP', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalFetch = globalThis.fetch, originalNeutralino = (globalThis as any).Neutralino;
    (globalThis as any).Neutralino = { storage: { setData: async () => {}, getData: async () => { throw { code: 'NE_ST_NOSTKEX' }; } } };
    const inspections: string[][] = [];
    const sources: any = { stream: async () => ({ layouts: {} }), designs: async () => ({ systems: {}, histories: {} }), variables: async () => '', liveVariables: async (_id: string, _overlay: string, names: string[]) => { inspections.push(names); return { type: 'overlay_variables', values: [{ name: 'dpp', value: '2.71' }] }; } };
    let calls = 0;
    globalThis.fetch = (async () => Response.json(++calls === 1 ? { status: 'completed', output: [{ type: 'function_call', call_id: 'one', name: 'get_overlay_variables', arguments: '{"layoutId":"current","names":["dpp"]}' }] } : { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"explanation":"2.71"}' }] }] })) as typeof fetch;
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await createLayoutGenerator('key', 'model', '', undefined, sources, 'openai')({ name: 'Current', author: '', lastModified: 0 }, [{ role: 'assistant', text: 'The DPP is available in the overlay.' }, { role: 'user', text: 'Can you read it?' }] as any, 'Can you read it?', new AbortController().signal, 'current');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(inspections).toEqual([['dpp']]);
    } finally { globalThis.fetch = originalFetch; (globalThis as any).Neutralino = originalNeutralino; }
});
