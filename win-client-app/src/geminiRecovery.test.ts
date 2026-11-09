import { describe, expect, it } from 'bun:test';
import { checkAlternatives, newestAlternatives } from './geminiRecovery';

describe('Gemini recovery', () => {
    it('chooses the newest five versioned alternatives', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const ids = ['gemini-3.8-flash', 'gemini-3.10-flash', 'gemini-3.9-pro', 'gemini-3.7-flash', 'gemini-4.0-flash', 'gemini-2.5-flash', 'gemini-3.6-flash', 'gemini-flash-latest'];
        // ============================================================================
        // ACT
        // ============================================================================
        const selected = newestAlternatives(ids.map(id => ({ id, displayName: id })), 'gemini-3.8-flash');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected.map(item => item.id)).toEqual(['gemini-4.0-flash', 'gemini-3.10-flash', 'gemini-3.9-pro', 'gemini-3.7-flash', 'gemini-3.6-flash']);
    });

    it('uses a fixed probe, reports outcomes, and keeps the key out of URLs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: { url: string; init?: RequestInit }[] = [];
        const updates: any[] = [];
        const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
            calls.push({ url: String(url), init });
            if (String(url).includes('?pageSize=')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash'].map(id => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] })) }));
            if (String(url).includes('3.7')) return new Response('{}', { status: 503 });
            return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }));
        }) as typeof fetch;
        // ============================================================================
        // ACT
        // ============================================================================
        await checkAlternatives('secret', 'gemini-3.8-flash', new AbortController().signal, results => updates.push(results), fetcher);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(updates.at(-1)).toEqual([{ id: 'gemini-3.7-flash', state: 'error', detail: 'HTTP 503' }, { id: 'gemini-3.6-flash', state: 'working' }]);
        expect(calls.every(call => !call.url.includes('secret'))).toBe(true);
        expect(calls.slice(1).every(call => JSON.parse(call.init!.body as string).contents[0].parts[0].text === 'Reply with the word OK.')).toBe(true);
    });
});
