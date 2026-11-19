const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
const GEMINI_MODEL = 'gemini-2.0-flash'

export interface GeminiMessage {
    role: 'user' | 'model'
    parts: { text: string }[]
}

/** Image returned by the overlay capture tool; image bytes are never diagnostic data. */
export interface OverlayScreenshotResult {
    type: 'overlay_screenshot'
    mimeType: 'image/png'
    data: string
    layoutId: string
    overlayId: string
}

export function isOverlayScreenshot(value: unknown): value is OverlayScreenshotResult {
    const image = value as Partial<OverlayScreenshotResult> | null
    return !!image && image.type === 'overlay_screenshot' && image.mimeType === 'image/png' &&
        typeof image.data === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(image.data) &&
        typeof image.layoutId === 'string' && typeof image.overlayId === 'string'
}

/** Strip screenshots and live markup from provider diagnostics. */
export function redactOverlayData(value: unknown): unknown {
    if (isOverlayScreenshot(value)) return { ...value, data: '[image omitted]' }
    if (Array.isArray(value)) return value.map(redactOverlayData)
    if (value && typeof value === 'object') {
        if ((value as any).type === 'overlay_variables') return { type: 'overlay_variables', layoutId: (value as any).layoutId, overlayId: (value as any).overlayId, values: '[live values omitted]' }
        if ((value as any).type === 'rendered_overlay') return { type: 'rendered_overlay', layoutId: (value as any).layoutId, overlayId: (value as any).overlayId, html: '[live markup omitted]', css: '[stylesheet omitted]' }
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
            key === 'inlineData' ? '[image omitted]' : redactOverlayData(item)]))
    }
    if (typeof value === 'string' && value.startsWith('{') && (value.includes('"rendered_overlay"') || value.includes('"overlay_variables"'))) {
        try {
            const parsed = JSON.parse(value)
            if (parsed?.type === 'rendered_overlay' || parsed?.type === 'overlay_variables') return JSON.stringify(redactOverlayData(parsed))
        } catch { return '[live markup omitted]' }
    }
    return typeof value === 'string' && value.startsWith('data:image/') ? '[image omitted]' : value
}

export interface GeminiRequestBody {
    system_instruction?: { parts: { text: string }[] }
    contents: GeminiMessage[]
    generationConfig?: {
        temperature?: number
        responseMimeType?: string
    }
}

export interface GeminiError {
    code: number
    message: string
    status: string
}

export class GeminiApiError extends Error {
    constructor(
        public readonly code: number,
        public readonly status: string,
        message: string
    ) {
        super(message)
        this.name = 'GeminiApiError'
    }
}

/**
 * Calls the Gemini API with the given system prompt, conversation history, and user message.
 * Returns the raw text of the model's reply.
 */
export async function callGemini(
    apiKey: string,
    systemPrompt: string,
    history: GeminiMessage[],
    userMessage: string,
    modelName: string = 'gemini-3.5-flash',
    signal?: AbortSignal,
    onResponse?: (status: number) => void,
    onRound?: (event: { round: number; request?: unknown; response?: unknown; status?: number }) => Promise<void>
): Promise<string> {
    const url = `${GEMINI_API_BASE}/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`

    const body: GeminiRequestBody = {
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [
            ...history,
            { role: 'user', parts: [{ text: userMessage }] }
        ],
        generationConfig: {
            temperature: 0.4,
            responseMimeType: 'application/json',
        }
    }

    const recordRound = (event: { round: number; request?: unknown; response?: unknown; status?: number }) => { try { void onRound?.(event).catch(() => {}) } catch { /* Diagnostics do not change model requests. */ } }
    recordRound({ round: 1, request: JSON.parse(JSON.stringify(body)) })
    const response = await fetch(url, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
    onResponse?.(response.status)
    if (onRound) {
        try { recordRound({ round: 1, response: await response.clone().text(), status: response.status }) } catch { /* A diagnostic read cannot fail the model request. */ }
    }

    if (!response.ok) {
        const err = await response.json().catch(() => ({})) as { error?: GeminiError }
        const apiErr = err.error
        throw new GeminiApiError(
            apiErr?.code ?? response.status,
            apiErr?.status ?? 'UNKNOWN',
            apiErr?.message ?? `HTTP ${response.status}`
        )
    }

    const data = await response.json()
    const text: string | undefined = data?.candidates?.[0]?.content?.parts?.[0]?.text
    if (text === undefined) {
        throw new GeminiApiError(0, 'EMPTY_RESPONSE', 'Gemini returned no text in the response')
    }
    return text
}


/** Run a bounded function-calling conversation. Tool results are untrusted data. */
export async function callGeminiWithTools(
    apiKey: string, system: string, history: GeminiMessage[], input: string, model: string,
    signal: AbortSignal, execute: (name: string, args: any) => Promise<unknown>,
    onResponse?: (status: number) => void, onExchange?: (exchange: unknown) => Promise<void>,
    onRound?: (event: { round: number; request?: unknown; response?: unknown; status?: number; startedAt?: number; durationMs?: number }) => Promise<void>,
    screenshotTool = false, renderedTool = false, variablesTool = false, specificationTemplateTool = false, definitionTools = true
): Promise<string> {
    const contents: any[] = [...history, { role: 'user', parts: [{ text: input }] }];
    const declarations: any[] = definitionTools ? [{
        name: 'find_definitions', description: 'Find definitions or runtime authoring references by query terms, including layout source.',
        parameters: { type: 'OBJECT', properties: { kind: { type: 'STRING', enum: ['variable', 'layout', 'module', 'design', 'reference'] }, query: { type: 'STRING' } }, required: ['kind', 'query'] }
    }, {
        name: 'get_definition', description: 'Get a definition by ID. Version is latest or a numbered available history version. Use current for unsaved state.',
        parameters: { type: 'OBJECT', properties: { kind: { type: 'STRING', enum: ['layout', 'module', 'design', 'reference'] }, id: { type: 'STRING' }, version: { type: 'STRING' } }, required: ['kind', 'id'] }
    }] : [];
    if (specificationTemplateTool) declarations.push({ name: 'get_layout_specification_template', description: 'Get the layout specification template and guidance.', parameters: { type: 'OBJECT', properties: {} } });
    if (screenshotTool) declarations.push({ name: 'capture_overlay', description: 'Capture a specific open overlay. Omit overlayId only when the layout has exactly one open instance.', parameters: { type: 'OBJECT', properties: { layoutId: { type: 'STRING' }, overlayId: { type: 'STRING' } }, required: ['layoutId'] } });
    if (renderedTool) declarations.push({ name: 'get_rendered_overlay', description: 'Read the current rendered HTML and CSS of an open overlay. Omit overlayId only when there is one instance.', parameters: { type: 'OBJECT', properties: { layoutId: { type: 'STRING' }, overlayId: { type: 'STRING' } }, required: ['layoutId'] } });
    if (variablesTool) declarations.push({ name: 'get_overlay_variables', description: 'Read named current variables from an open overlay. Omit overlayId only when there is one instance.', parameters: { type: 'OBJECT', properties: { layoutId: { type: 'STRING' }, overlayId: { type: 'STRING' }, names: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['layoutId', 'names'] } });
    for (let round = 0; round < 12; round++) {
        const body = { system_instruction: { parts: [{ text: system }] }, contents, tools: [{ functionDeclarations: declarations }], generationConfig: { temperature: 0.4 } };
        await onRound?.({ round: round + 1, request: redactOverlayData(body) });
        const roundStartedAt = Date.now();
        const roundStarted = performance.now();
        let response: Response;
        try { response = await fetch(`${GEMINI_API_BASE}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
        catch (error) { await onRound?.({ round: round + 1, startedAt: roundStartedAt, durationMs: performance.now() - roundStarted }); throw error; }
        onResponse?.(response.status);
        const responseText = await response.text();
        let data: any;
        try { data = JSON.parse(responseText); } catch { data = undefined; }
        await onRound?.({ round: round + 1, response: responseText, status: response.status, startedAt: roundStartedAt, durationMs: performance.now() - roundStarted });
        if (!response.ok) {
            const error = (data ?? {}) as { error?: GeminiError };
            throw new GeminiApiError(error.error?.code ?? response.status, error.error?.status ?? 'UNKNOWN', error.error?.message ?? `HTTP ${response.status}`);
        }
        if (data === undefined) throw new Error('Gemini returned an invalid JSON response');
        const content = data?.candidates?.[0]?.content;
        const parts: any[] = content?.parts ?? [];
        const calls = parts.filter(part => part.functionCall);
        if (!calls.length) {
            const result = parts.filter(part => typeof part.text === 'string').map(part => part.text).join('');
            if (!result) throw new GeminiApiError(0, 'EMPTY_RESPONSE', 'Gemini returned no text in the response');
            return result;
        }
        contents.push({ role: 'model', parts });
        const replies = [];
        for (const [index, part] of calls.entries()) {
            const call = part.functionCall;
            let result: unknown;
            const startedAt = Date.now(), started = performance.now();
            let outcome = 'completed';
            try { result = await execute(call.name, call.args ?? {}); if (result && typeof result === 'object' && 'error' in result) outcome = 'error'; }
            catch (error) { outcome = signal.aborted ? 'interrupted' : 'failed'; result = { error: error instanceof Error ? error.message : 'Lookup failed' }; }
            if (signal.aborted) outcome = 'interrupted';
            const exchange = { round: round + 1, index: index + 1, request: call, result: redactOverlayData(result), startedAt, durationMs: performance.now() - started, outcome };
            try { void onExchange?.(exchange).catch(() => {}); } catch { /* Diagnostic failure must not alter the tool result. */ }
            const identity = typeof call.id === 'string' ? { id: call.id } : {};
            if (isOverlayScreenshot(result)) {
                const note = 'Window-only capture; other windows or the desktop visible through transparency may be absent.';
                if (/^gemini-(?:[3-9]|\d{2,})(?:\.|-)/i.test(model)) {
                    replies.push({ functionResponse: { name: call.name, ...identity, response: { result: { layoutId: result.layoutId, overlayId: result.overlayId, note, image: { $ref: 'overlay.png' } } }, parts: [{ inlineData: { mimeType: result.mimeType, data: result.data, displayName: 'overlay.png' } }] } });
                } else {
                    replies.push({ functionResponse: { name: call.name, ...identity, response: { result: { layoutId: result.layoutId, overlayId: result.overlayId, note } } } });
                    replies.push({ inlineData: { mimeType: result.mimeType, data: result.data } });
                }
            } else replies.push({ functionResponse: { name: call.name, ...identity, response: { result } } });
        }
        contents.push({ role: 'user', parts: replies });
    }
    throw new Error('Too many definition lookup rounds. Please retry with a more specific request.');
}
