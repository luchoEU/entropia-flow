import { listGeminiModels, type GeminiModel } from './geminiModels';

export type ProbeResult = { id: string; state: 'checking' | 'working' | 'error' | 'timeout'; detail?: string };

export function newestAlternatives(models: GeminiModel[], failed: string): GeminiModel[] {
    const version = (id: string) => id.match(/^gemini-(\d+(?:\.\d+)*)-/i)?.[1].split('.').map(Number);
    return models.filter(model => model.id !== failed && version(model.id)).sort((a, b) => {
        const left = version(a.id)!, right = version(b.id)!;
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
            const difference = (right[i] ?? 0) - (left[i] ?? 0);
            if (difference) return difference;
        }
        return a.id.localeCompare(b.id);
    }).slice(0, 5);
}

async function timedFetch(fetcher: typeof fetch, url: string, init: RequestInit, signal: AbortSignal, timeout: number): Promise<Response> {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) controller.abort();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            fetcher(url, { ...init, signal: controller.signal }),
            new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')); }, timeout); }),
        ]);
    } finally { if (timer) clearTimeout(timer); signal.removeEventListener('abort', cancel); }
}

export async function checkAlternatives(key: string, failed: string, signal: AbortSignal, update: (result: ProbeResult[]) => void, fetcher: typeof fetch = fetch, timeout = 15000): Promise<void> {
    const discoveryFetch = ((url: string | URL | Request, init?: RequestInit) => timedFetch(fetcher, String(url), init ?? {}, signal, timeout)) as typeof fetch;
    const models = newestAlternatives(await listGeminiModels(key, discoveryFetch), failed);
    if (signal.aborted) return;
    const results: ProbeResult[] = models.map(model => ({ id: model.id, state: 'checking' }));
    update([...results]);
    await Promise.all(results.map(async (result, index) => {
        try {
            const response = await timedFetch(fetcher, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(result.id)}:generateContent`, {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
                body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with the word OK.' }] }] }),
            }, signal, timeout);
            if (!response.ok) results[index] = { id: result.id, state: 'error', detail: `HTTP ${response.status}` };
            else {
                const data = await response.json();
                const text = data?.candidates?.[0]?.content?.parts?.some((part: { text?: unknown }) => typeof part.text === 'string' && part.text.trim());
                results[index] = text ? { id: result.id, state: 'working' } : { id: result.id, state: 'error', detail: 'No text response' };
            }
        } catch (error) {
            results[index] = { id: result.id, state: error instanceof Error && error.message === 'timeout' ? 'timeout' : 'error', detail: error instanceof Error && error.message === 'timeout' ? 'Timed out' : 'Connection failed' };
        }
        if (!signal.aborted) update([...results]);
    }));
}
