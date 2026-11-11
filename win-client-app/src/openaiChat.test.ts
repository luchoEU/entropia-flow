import { afterEach, describe, expect, it, mock } from 'bun:test';
import { callOpenAI } from './openaiChat';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

describe('OpenAI chat', () => {
    it('sends history and executes definition tools before returning the response', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const fetchMock = mock()
            .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'call1', type: 'function', function: { name: 'get_definition', arguments: '{"kind":"layout","id":"one"}' } }] } }] }), { status: 200 }))
            .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '{"explanation":"Done"}' } }] }), { status: 200 }));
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
        expect(request.messages[1]).toEqual({ role: 'assistant', content: 'Earlier' });
        expect(request.messages[4]).toEqual({ role: 'tool', tool_call_id: 'call1', content: '{"name":"Layout"}' });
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
