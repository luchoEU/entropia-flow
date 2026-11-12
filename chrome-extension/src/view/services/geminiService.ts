const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
const GEMINI_MODEL = 'gemini-2.0-flash'

export interface GeminiMessage {
    role: 'user' | 'model'
    parts: { text: string }[]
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
    onRound?: (event: { round: number; request?: unknown; response?: unknown; status?: number; startedAt?: number; durationMs?: number }) => Promise<void>
): Promise<string> {
    const contents: any[] = [...history, { role: 'user', parts: [{ text: input }] }];
    const declarations = [{
        name: 'find_definitions', description: 'Find definitions or runtime authoring references by query terms, including layout source.',
        parameters: { type: 'OBJECT', properties: { kind: { type: 'STRING', enum: ['variable', 'layout', 'module', 'design', 'reference'] }, query: { type: 'STRING' } }, required: ['kind', 'query'] }
    }, {
        name: 'get_definition', description: 'Get a definition by ID. Version is latest or a numbered available history version. Use current for unsaved state.',
        parameters: { type: 'OBJECT', properties: { kind: { type: 'STRING', enum: ['layout', 'module', 'design', 'reference'] }, id: { type: 'STRING' }, version: { type: 'STRING' } }, required: ['kind', 'id'] }
    }];
    for (let round = 0; round < 12; round++) {
        const body = { system_instruction: { parts: [{ text: system }] }, contents, tools: [{ functionDeclarations: declarations }], generationConfig: { temperature: 0.4 } };
        await onRound?.({ round: round + 1, request: JSON.parse(JSON.stringify(body)) });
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
            const exchange = { round: round + 1, index: index + 1, request: call, result, startedAt, durationMs: performance.now() - started, outcome };
            try { void onExchange?.(exchange).catch(() => {}); } catch { /* Diagnostic failure must not alter the tool result. */ }
            replies.push({ functionResponse: { name: call.name, response: { result } } });
        }
        contents.push({ role: 'user', parts: replies });
    }
    throw new Error('Too many definition lookup rounds. Please retry with a more specific request.');
}
