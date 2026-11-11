import type { GeminiModel } from './geminiModels';

// Only models whose realtime protocol is supported by this client are offered.
export const OPENAI_VOICE_MODELS = new Set(['gpt-live-1']);

export async function listOpenAIModels(key: string, fetcher: typeof fetch = fetch, kind: 'chat' | 'voice' = 'chat'): Promise<GeminiModel[]> {
    const response = await fetcher('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` } });
    if (!response.ok) throw new Error('OpenAI model discovery failed');
    const payload = await response.json() as { data?: { id?: unknown; created?: unknown }[] };
    if (!Array.isArray(payload.data)) throw new Error('Invalid OpenAI model list');
    const models = new Map<string, GeminiModel>();
    for (const item of payload.data) {
        if (typeof item.id !== 'string') continue;
        const id = item.id;
        if (kind === 'voice' ? OPENAI_VOICE_MODELS.has(id) : /^(gpt-4o|gpt-4|gpt-5|gpt-6|o[134])(?:[-.]|$)/i.test(id) && !/(realtime|audio|transcri|tts|image|search|embedding|moderation)/i.test(id)) models.set(id, { id, displayName: id, ...(typeof item.created === 'number' && Number.isFinite(item.created) ? { releasedAt: item.created * 1000 } : {}) });
    }
    return [...models.values()].sort((a, b) => a.id.localeCompare(b.id));
}
