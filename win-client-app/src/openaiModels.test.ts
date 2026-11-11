import { describe, expect, it } from 'bun:test';
import { listOpenAIModels } from './openaiModels';

describe('OpenAI model discovery', () => {
    it('lists account models separately for chat and supported realtime voice', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
            expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer private-key');
            return new Response(JSON.stringify({ data: [{ id: 'gpt-4.1' }, { id: 'gpt-4o' }, { id: 'gpt-realtime-2' }, { id: 'gpt-realtime-translate' }, { id: 'gpt-image-1' }] }));
        }) as typeof fetch;
        // ============================================================================
        // ACT
        // ============================================================================
        const chat = await listOpenAIModels('private-key', fetcher);
        const voice = await listOpenAIModels('private-key', fetcher, 'voice');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(chat.map(model => model.id)).toEqual(['gpt-4.1', 'gpt-4o']);
        expect(voice.map(model => model.id)).toEqual(['gpt-realtime-2']);
    });
});
