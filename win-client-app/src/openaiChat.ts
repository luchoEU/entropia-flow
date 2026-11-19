import { isOverlayScreenshot, redactOverlayData, type GeminiMessage } from '../../chrome-extension/src/view/services/geminiService';

type Round = { round: number; request?: unknown; response?: unknown; status?: number };

type ProviderError = { type?: unknown; code?: unknown; param?: unknown; message?: unknown };

/** Use only known service error fields; arbitrary messages can contain user data. */
function openAIError(status: number, error?: ProviderError): Error {
    const prefix = `OpenAI request failed (HTTP ${status}).`;
    if (status === 401) return new Error(`${prefix} Check the OpenAI API key in Settings.`);
    if (status === 403) return new Error(`${prefix} The account does not have access to this model or operation.`);
    if (status === 429 && (error?.code === 'insufficient_quota' || error?.type === 'insufficient_quota')) return new Error(`${prefix} The OpenAI account has insufficient quota or billing credit.`);
    if (status === 429) return new Error(`${prefix} The OpenAI rate limit was reached. Retry later.`);
    if (status === 400 && error?.param === 'reasoning_effort') return new Error(`${prefix} The model does not support this reasoning and tool configuration.`);
    if (status === 400 || status === 422) return new Error(`${prefix} The model rejected the request configuration. Check model compatibility.`);
    if (status === 404) return new Error(`${prefix} The requested model or service was not found.`);
    if (status >= 500) return new Error(`${prefix} OpenAI is temporarily unavailable. Retry later.`);
    return new Error(`${prefix} The service rejected the request.`);
}

/** Run a bounded Responses conversation; tool output is untrusted data. */
export async function callOpenAI(key: string, system: string, history: GeminiMessage[], input: string, model: string,
    signal?: AbortSignal, execute?: (name: string, args: any) => Promise<unknown>,
    onResponse?: (status: number) => void, onExchange?: (exchange: unknown) => Promise<void>,
    onRound?: (event: Round) => Promise<void>, screenshotTool = false, renderedTool = false, variablesTool = false, specificationTemplateTool = false): Promise<string> {
    const items: any[] = [...history.map(message => ({ role: message.role === 'model' ? 'assistant' : 'user', content: message.parts.map(part => part.text).join('') })), { role: 'user', content: input }];
    const tools: any[] = ['find_definitions', 'get_definition'].map(name => ({ type: 'function', strict: false,
        name, description: name === 'find_definitions' ? 'Find definitions or runtime authoring references by query terms, including layout source.' : 'Get a saved definition by ID and optional version.',
        parameters: { type: 'object', properties: { kind: { type: 'string', enum: name === 'find_definitions' ? ['variable', 'layout', 'module', 'design', 'reference'] : ['layout', 'module', 'design', 'reference'] }, ...(name === 'find_definitions' ? { query: { type: 'string' } } : { id: { type: 'string' }, version: { type: 'string' } }) }, required: name === 'find_definitions' ? ['kind', 'query'] : ['kind', 'id'] }
    }));
    if (specificationTemplateTool) tools.push({ type: 'function', strict: false, name: 'get_layout_specification_template', description: 'Get the layout specification template and guidance.', parameters: { type: 'object', properties: {} } });
    if (screenshotTool) tools.push({ type: 'function', strict: false, name: 'capture_overlay', description: 'Capture a specific open overlay. Omit overlayId only when the layout has exactly one open instance.', parameters: { type: 'object', properties: { layoutId: { type: 'string' }, overlayId: { type: 'string' } }, required: ['layoutId'] } });
    if (renderedTool) tools.push({ type: 'function', strict: false, name: 'get_rendered_overlay', description: 'Read the current rendered HTML and CSS of an open overlay. Omit overlayId only when there is one instance.', parameters: { type: 'object', properties: { layoutId: { type: 'string' }, overlayId: { type: 'string' } }, required: ['layoutId'] } });
    if (variablesTool) tools.push({ type: 'function', strict: false, name: 'get_overlay_variables', description: 'Read named current variables from an open overlay. Omit overlayId only when there is one instance.', parameters: { type: 'object', properties: { layoutId: { type: 'string' }, overlayId: { type: 'string' }, names: { type: 'array', items: { type: 'string' } } }, required: ['layoutId', 'names'] } });
    for (let round = 1; round <= 12; round++) {
        const body = { model, instructions: system, input: items, store: false, include: ['reasoning.encrypted_content'], ...(execute ? { tools } : {}) };
        await onRound?.({ round, request: redactOverlayData(body) });
        const response = await fetch('https://api.openai.com/v1/responses', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
        onResponse?.(response.status);
        const responseText = await response.text();
        await onRound?.({ round, response: responseText, status: response.status });
        let data: any;
        try { data = JSON.parse(responseText); } catch { data = undefined; }
        if (!response.ok) throw openAIError(response.status, data?.error);
        if (!data || !Array.isArray(data.output)) throw new Error('OpenAI returned an invalid response.');
        if (data.status === 'failed') throw new Error('OpenAI could not complete the request. Please retry.');
        if (data.status === 'incomplete') throw new Error('OpenAI returned an incomplete response. Please retry.');
        const calls = data.output.filter((item: any) => item.type === 'function_call');
        if (!calls.length) {
            const result = data.output.flatMap((item: any) => item.type === 'message' && Array.isArray(item.content) ? item.content : []).filter((part: any) => part.type === 'output_text' && typeof part.text === 'string').map((part: any) => part.text).join('');
            if (!result) throw new Error('OpenAI returned no text.');
            return result;
        }
        if (!execute) throw new Error('OpenAI requested an unavailable tool.');
        items.push(...data.output);
        if (signal?.aborted) throw new DOMException('The request was interrupted.', 'AbortError');
        const results = await Promise.all(calls.map(async (call: any) => {
            let args: any; let result: unknown;
            try { args = JSON.parse(call.arguments); result = await execute(call.name, args); }
            catch (error) { result = { error: error instanceof Error ? error.message : 'Lookup failed' }; }
            return { call, args, result };
        }));
        for (const { call, args, result } of results) {
            if (signal?.aborted) throw new DOMException('The request was interrupted.', 'AbortError');
            await onExchange?.({ request: { name: call.name, args }, result: redactOverlayData(result) });
            const output = isOverlayScreenshot(result)
                ? [{ type: 'input_text', text: JSON.stringify({ layoutId: result.layoutId, overlayId: result.overlayId, note: 'Window-only capture; other windows or the desktop visible through transparency may be absent.' }) }, { type: 'input_image', image_url: `data:${result.mimeType};base64,${result.data}` }]
                : JSON.stringify(result);
            items.push({ type: 'function_call_output', call_id: call.call_id, output });
        }
    }
    throw new Error('Too many definition lookup rounds. Please retry with a more specific request.');
}
