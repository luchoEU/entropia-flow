import { LIVE_VOICE_MODELS } from './liveVoiceProtocol';

export interface GeminiModel { id: string; displayName: string; releasedAt?: number }

type ModelResponse = {
    models?: { name?: string; displayName?: string; createTime?: string; supportedGenerationMethods?: string[] }[];
    nextPageToken?: string;
};

// models.list does not expose text-output capabilities. Exclude dedicated media
// variants by name while retaining ordinary multimodal Gemini text models.
function isTextAgentModel(id: string): boolean {
    return /^gemini-/i.test(id) && !/(?:^|[-_.])(image|audio|tts|robotics|live)(?:[-_.]|$)/i.test(id);
}

export async function listGeminiModels(apiKey: string, fetcher: typeof fetch = fetch, kind: 'chat' | 'voice' = 'chat'): Promise<GeminiModel[]> {
    const models = new Map<string, GeminiModel>();
    const seenTokens = new Set<string>();
    let token = '';
    do {
        const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
        url.searchParams.set('pageSize', '1000');
        if (token) url.searchParams.set('pageToken', token);
        const result = await fetcher(url.toString(), { headers: { 'x-goog-api-key': apiKey } });
        if (!result.ok) throw new Error('Gemini model list request failed');
        const page = await result.json() as ModelResponse;
        if (!page || (page.models !== undefined && !Array.isArray(page.models))) throw new Error('Invalid Gemini model list');
        for (const model of page.models ?? []) {
            if (!model || typeof model.name !== 'string' || !model.name.startsWith('models/') || !Array.isArray(model.supportedGenerationMethods) || !model.supportedGenerationMethods.includes(kind === 'chat' ? 'generateContent' : 'bidiGenerateContent')) continue;
            const id = model.name.slice('models/'.length);
            if ((kind === 'chat' ? isTextAgentModel(id) : LIVE_VOICE_MODELS.has(id)) && !models.has(id)) models.set(id, { id, displayName: typeof model.displayName === 'string' && model.displayName.trim() ? model.displayName : id, ...(typeof model.createTime === 'string' && Number.isFinite(Date.parse(model.createTime)) ? { releasedAt: Date.parse(model.createTime) } : {}) });
        }
        token = typeof page.nextPageToken === 'string' ? page.nextPageToken : '';
        if (token && seenTokens.has(token)) throw new Error('Invalid Gemini model pagination');
        if (token) seenTokens.add(token);
    } while (token);
    return [...models.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Pick the newest documented release; otherwise compare version numbers naturally. */
export function latestModel(models: GeminiModel[]): GeminiModel {
    return [...models].sort((a, b) => {
        if (a.releasedAt !== undefined && b.releasedAt !== undefined && a.releasedAt !== b.releasedAt) return b.releasedAt - a.releasedAt;
        if (a.releasedAt !== undefined && b.releasedAt === undefined) return -1;
        if (a.releasedAt === undefined && b.releasedAt !== undefined) return 1;
        return b.id.localeCompare(a.id, 'en', { numeric: true, sensitivity: 'base' }) || b.id.localeCompare(a.id);
    })[0];
}

export class GeminiModelSelector {
    private generation = 0;
    private key = '';
    private saved = '';

    constructor(private readonly select: HTMLSelectElement, private readonly status: HTMLElement,
        private readonly retry: HTMLButtonElement, private readonly load: (key: string) => Promise<GeminiModel[]> = listGeminiModels,
        private readonly defaultModel = 'gemini-3.8-flash', private readonly modelType = 'text', private readonly provider = 'Gemini',
        private readonly saveSelection: (model: string, current: () => boolean) => Promise<void> = async () => {}) {
        retry.addEventListener('click', () => { void this.refresh(this.key, this.saved); });
    }

    setSavedModel(model: string): void { this.saved = model; }
    refreshForKey(key: string): Promise<void> { return this.refresh(key, this.saved || this.defaultModel); }

    invalidate(): void {
        ++this.generation;
        this.select.disabled = true;
        this.retry.disabled = true;
        this.status.textContent = 'Save the key to load models.';
    }

    async refresh(key: string, saved: string): Promise<void> {
        const generation = ++this.generation;
        this.key = key;
        this.saved = saved;
        this.select.replaceChildren();
        this.select.disabled = true;
        this.retry.disabled = true;
        if (!key) { this.status.textContent = `Enter a ${this.provider} API key to load models.`; return; }
        this.status.textContent = 'Loading models…';
        try {
            const models = await this.load(key);
            if (generation !== this.generation) return;
            if (!models.length) { this.status.textContent = `No supported ${this.modelType} models were returned. Try refreshing or check the key.`; this.retry.disabled = false; return; }
            const exists = models.some(model => model.id === saved);
            const selection = exists ? saved : latestModel(models).id;
            for (const model of models) {
                const option = this.select.ownerDocument.createElement('option');
                option.value = model.id; option.textContent = `${model.displayName} (${model.id})`; this.select.append(option);
            }
            if (!exists) {
                try { await this.saveSelection(selection, () => generation === this.generation); }
                catch {
                    if (generation !== this.generation) return;
                    this.select.value = ''; this.select.disabled = true; this.retry.disabled = false;
                    this.status.textContent = 'Could not save the selected model. Retry.'; return;
                }
                if (generation !== this.generation) return;
                this.saved = selection;
            }
            this.select.value = selection;
            this.select.disabled = false;
            this.retry.disabled = false;
            this.status.textContent = '';
        } catch {
            if (generation !== this.generation) return;
            this.status.textContent = `Could not load ${this.provider} models. Check the key and connection, then retry.`;
            this.retry.disabled = false;
        }
    }
}


export class GeminiKeyAutosave {
    private revision = 0;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private queue: Promise<void> = Promise.resolve();

    constructor(input: HTMLInputElement, private readonly status: HTMLElement,
        private readonly save: (key: string) => Promise<void>, private readonly saved: (key: string) => void,
        private readonly pending: () => void, private readonly delay = 400) {
        input.addEventListener('input', () => {
            const revision = ++this.revision;
            const key = input.value.trim();
            if (this.timer) clearTimeout(this.timer);
            this.pending();
            this.status.textContent = 'Saving key…';
            this.timer = setTimeout(() => {
                this.timer = undefined;
                this.queue = this.queue.then(async () => {
                    if (revision !== this.revision) return;
                    try {
                        await this.save(key);
                        if (revision !== this.revision) return;
                        this.status.textContent = key ? 'Key saved.' : 'Key cleared.';
                        this.saved(key);
                    } catch {
                        if (revision === this.revision) this.status.textContent = 'Could not save the key. Edit the field to retry.';
                    }
                });
            }, this.delay);
        });
    }

    get hasEdits(): boolean { return this.revision > 0; }
    settled(): Promise<void> { return this.queue; }
}
