import { afterEach, describe, expect, it, mock } from 'bun:test';
import { callOpenAI } from './openaiChat';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

describe('OpenAI chat', () => {
    it('runs a batch concurrently and returns ordered results despite a lookup failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void;
        let started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const bothStarted = new Promise<void>(resolve => { started = resolve; });
        const calls = ['one', 'two'].map(id => ({ type: 'function_call', call_id: id, name: 'get_definition', arguments: JSON.stringify({ id }) }));
        const fetchMock = mock().mockResolvedValueOnce(Response.json({ status: 'completed', output: calls }))
            .mockResolvedValueOnce(Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'done' }] }] }));
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        const lookup = mock(async (_name: string, args: { id: string }) => {
            if (args.id === 'one') { await gate; return 'first'; }
            started();
            throw new Error('second failed');
        });
        const exchanges: any[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = callOpenAI('key', 'system', [], 'question', 'model', undefined, lookup, undefined, async exchange => { exchanges.push(exchange); });
        await bothStarted;
        release();
        const result = await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe('done');
        const request = JSON.parse((fetchMock.mock.calls[1] as any)[1].body);
        expect(request.input.slice(-2)).toEqual([
            { type: 'function_call_output', call_id: 'one', output: '"first"' },
            { type: 'function_call_output', call_id: 'two', output: '{"error":"second failed"}' },
        ]);
        expect(exchanges.map(exchange => exchange.request.args.id)).toEqual(['one', 'two']);
    });

    it('sends history and executes definition tools before returning the response', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const fetchMock = mock()
            .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'completed', output: [{ type: 'function_call', call_id: 'call1', name: 'get_definition', arguments: '{"kind":"layout","id":"one"}' }] }), { status: 200 }))
            .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"explanation":"Done"}' }] }] }), { status: 200 }));
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        const lookup = mock(async () => ({ name: 'Layout' }));
        const rounds: unknown[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await callOpenAI('secret', 'instructions', [{ role: 'model', parts: [{ text: 'Earlier' }] }], 'Edit', 'model-id', undefined, lookup, undefined, undefined, async event => { rounds.push(event); });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe('{"explanation":"Done"}');
        expect(lookup).toHaveBeenCalledWith('get_definition', { kind: 'layout', id: 'one' });
        const request = JSON.parse((fetchMock.mock.calls[1] as any)[1].body);
        expect(request.model).toBe('model-id');
        expect(request.input[0]).toEqual({ role: 'assistant', content: 'Earlier' });
        expect(request.input[3]).toEqual({ type: 'function_call_output', call_id: 'call1', output: '{"name":"Layout"}' });
        expect(JSON.stringify(rounds)).not.toContain('secret');
    });

    it('reports API errors without exposing response credentials', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        globalThis.fetch = mock(async () => new Response('secret', { status: 401 })) as unknown as typeof fetch;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = callOpenAI('secret', 'system', [], 'hello', 'model', undefined);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('OpenAI request failed (HTTP 401)');
    });
});

describe('Responses API regression', () => {
    it('reproduces the provider rejection of the legacy tool-enabled Chat Completions request', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const legacy = { model: 'gpt-6.1-terra', messages: [{ role: 'user', content: 'Explain' }], tools: [{ type: 'function' }] };
        const provider = async (path: string, body: typeof legacy) => path === '/v1/chat/completions' && body.tools.length ? new Response(JSON.stringify({ error: { type: 'invalid_request_error', param: 'reasoning_effort' } }), { status: 400 }) : new Response('{}');
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await provider('/v1/chat/completions', legacy);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.status).toBe(400);
        expect((await result.json() as any).error.param).toBe('reasoning_effort');
    });

    it('uses Responses and replays reasoning and function outputs in order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: { url: string; body: any }[] = [];
        const provider = mock(async (url: string, init: RequestInit) => {
            calls.push({ url, body: JSON.parse(String(init.body)) });
            if (url.endsWith('/chat/completions')) return new Response(JSON.stringify({ error: { type: 'invalid_request_error', param: 'reasoning_effort', message: 'Function tools with reasoning_effort are not supported' } }), { status: 400 });
            if (calls.length === 1) return Response.json({ status: 'completed', output: [{ type: 'reasoning', id: 'rs1', encrypted_content: 'encrypted' }, { type: 'function_call', id: 'fc1', call_id: 'call1', name: 'get_definition', arguments: '{"kind":"layout","id":"one"}' }] });
            return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '{"explanation":"Done"}' }] }] });
        });
        globalThis.fetch = provider as unknown as typeof fetch;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await callOpenAI('secret', 'instructions', [], 'Explain', 'gpt-6.1-terra', undefined, async () => ({ name: 'Layout' }));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe('{"explanation":"Done"}');
        expect(calls[0].url).toBe('https://api.openai.com/v1/responses');
        expect(calls[0].body.store).toBe(false);
        expect(calls[0].body.include).toContain('reasoning.encrypted_content');
        expect(calls[1].body.input.slice(-3)).toEqual([{ type: 'reasoning', id: 'rs1', encrypted_content: 'encrypted' }, { type: 'function_call', id: 'fc1', call_id: 'call1', name: 'get_definition', arguments: '{"kind":"layout","id":"one"}' }, { type: 'function_call_output', call_id: 'call1', output: '{"name":"Layout"}' }]);
    });

    it('reports incompatible requests without blaming credentials or leaking secrets', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        globalThis.fetch = mock(async () => Response.json({ error: { type: 'invalid_request_error', param: 'reasoning_effort', message: 'Function tools with reasoning_effort are not supported. secret-token' } }, { status: 400 })) as unknown as typeof fetch;
        // ============================================================================
        // ACT
        // ============================================================================
        const error = await callOpenAI('secret-token', 'instructions', [], 'question', 'gpt-6.1-terra').catch(e => e as Error);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(error.message).toContain('reasoning');
        expect(error.message).not.toContain('billing');
        expect(error.message).not.toContain('API key');
        expect(error.message).not.toContain('secret-token');
    });
    it('distinguishes quota and rate limits without displaying untrusted service text', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const responses = [
            Response.json({ error: { code: 'insufficient_quota', message: 'private prompt and secret-token' } }, { status: 429 }),
            Response.json({ error: { code: 'rate_limit_exceeded', message: 'private prompt and secret-token' } }, { status: 429 }),
        ];
        globalThis.fetch = mock(async () => responses.shift()!) as unknown as typeof fetch;
        // ============================================================================
        // ACT
        // ============================================================================
        const quota = await callOpenAI('secret-token', 'instructions', [], 'question', 'model').catch(e => e as Error);
        const rate = await callOpenAI('secret-token', 'instructions', [], 'question', 'model').catch(e => e as Error);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(quota.message).toContain('quota'); expect(rate.message).toContain('rate limit');
        expect(quota.message).not.toContain('private prompt'); expect(rate.message).not.toContain('secret-token');
    });

    it('does not continue a tool round after cancellation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const controller = new AbortController();
        const fetchMock = mock(async () => Response.json({ status: 'completed', output: [{ type: 'function_call', call_id: 'one', name: 'get_definition', arguments: '{}' }] }));
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = callOpenAI('key', 'instructions', [], 'question', 'model', controller.signal, async () => { controller.abort(); return 'done'; });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not send batch results when cancelled while lookups are running', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const controller = new AbortController();
        let release!: () => void;
        let started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const bothStarted = new Promise<void>(resolve => { started = resolve; });
        const fetchMock = mock(async () => Response.json({ status: 'completed', output: ['one', 'two'].map(call_id => ({ type: 'function_call', call_id, name: 'get_definition', arguments: '{}' })) }));
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        let count = 0;
        const lookup = async () => { if (++count === 2) started(); await gate; return 'done'; };
        const exchanges = mock(async () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        const result = callOpenAI('key', 'instructions', [], 'question', 'model', controller.signal, lookup, undefined, exchanges);
        await bothStarted;
        controller.abort();
        release();
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(exchanges).not.toHaveBeenCalled();
    });
});

it('passes a captured overlay as an image without recording its bytes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const image = { type: 'overlay_screenshot', mimeType: 'image/png', data: 'c2VjcmV0', layoutId: 'hunt', overlayId: 'one' };
    const requests: any[] = [], exchanges: any[] = [], rounds: any[] = [];
    globalThis.fetch = mock(async (_url: unknown, options: any) => {
        requests.push(JSON.parse(options.body));
        return Response.json(requests.length === 1
            ? { status: 'completed', output: [{ type: 'function_call', call_id: 'capture', name: 'capture_overlay', arguments: '{"layoutId":"hunt"}' }] }
            : { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] });
    }) as unknown as typeof fetch;
    // ============================================================================
    // ACT
    // ============================================================================
    await callOpenAI('key', 'system', [], 'Inspect', 'model', undefined, async () => image, undefined,
        async event => { exchanges.push(event); }, async event => { rounds.push(event); }, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(requests[0].tools.map((tool: any) => tool.name)).toContain('capture_overlay');
    expect(requests[1].input.at(-1).output).toEqual([
        { type: 'input_text', text: '{"layoutId":"hunt","overlayId":"one","note":"Window-only capture; other windows or the desktop visible through transparency may be absent."}' },
        { type: 'input_image', image_url: 'data:image/png;base64,c2VjcmV0' },
    ]);
    expect(JSON.stringify({ exchanges, rounds })).not.toContain(image.data);
});

it('sends requested rendered HTML while omitting live markup from diagnostics', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const requests: any[] = [], rounds: any[] = [], exchanges: any[] = [];
    globalThis.fetch = mock(async (_url: unknown, options: any) => {
        requests.push(JSON.parse(options.body));
        return Response.json(requests.length === 1
            ? { status: 'completed', output: [{ type: 'function_call', call_id: 'dom', name: 'get_rendered_overlay', arguments: '{"layoutId":"hunt"}' }] }
            : { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done' }] }] });
    }) as unknown as typeof fetch;
    const result = { type: 'rendered_overlay', layoutId: 'hunt', overlayId: 'one', html: '<div>private-value</div>', css: '.private-style{}' };
    // ============================================================================
    // ACT
    // ============================================================================
    await callOpenAI('key', 'system', [], 'Rendered HTML', 'model', undefined, async () => result, undefined,
        async event => { exchanges.push(event); }, async event => { rounds.push(event); }, false, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(requests[0].tools.map((tool: any) => tool.name)).toContain('get_rendered_overlay');
    expect(requests[1].input.at(-1).output).toContain('private-value');
    expect(JSON.stringify({ rounds, exchanges })).not.toContain('private-value');
    expect(JSON.stringify({ rounds, exchanges })).not.toContain('private-style');
});
