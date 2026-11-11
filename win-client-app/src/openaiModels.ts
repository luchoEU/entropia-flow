import type { GeminiModel } from './geminiModels';

// Only models whose realtime protocol is supported by this client are offered.
export const OPENAI_VOICE_MODELS = new Set(['gpt-realtime', 'gpt-realtime-mini', 'gpt-realtime-1.5', 'gpt-realtime-2', 'gpt-realtime-2.1', 'gpt-realtime-2.1-mini']);

export async function listOpenAIModels(key: string, fetcher: typeof fetch = fetch, kind: 'chat' | 'voice' = 'chat'): Promise<GeminiModel[]> {
    const response = await fetcher('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` } });
    if (!response.ok) throw new Error('OpenAI model discovery failed');
    const payload = await response.json() as { data?: { id?: unknown }[] };
    if (!Array.isArray(payload.data)) throw new Error('Invalid OpenAI model list');
    const models = new Set<string>();
    for (const item of payload.data) {
        if (typeof item.id !== 'string') continue;
        const id = item.id;
        if (kind === 'voice' ? OPENAI_VOICE_MODELS.has(id) : /^(gpt-4o|gpt-4|gpt-5|gpt-6|o[134])(?:[-.]|$)/i.test(id) && !/(realtime|audio|transcri|tts|image|search|embedding|moderation)/i.test(id)) models.add(id);
    }
    return [...models].sort().map(id => ({ id, displayName: id }));
}
