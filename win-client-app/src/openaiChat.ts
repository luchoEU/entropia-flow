import type { GeminiMessage } from '../../chrome-extension/src/view/services/geminiService';

type Round = { round: number; request?: unknown; response?: unknown; status?: number };

/** Run a bounded OpenAI conversation; tool output is untrusted data. */
export async function callOpenAI(key: string, system: string, history: GeminiMessage[], input: string, model: string,
    signal?: AbortSignal, execute?: (name: string, args: any) => Promise<unknown>,
    onResponse?: (status: number) => void, onExchange?: (exchange: unknown) => Promise<void>,
    onRound?: (event: Round) => Promise<void>): Promise<string> {
    const messages: any[] = [{ role: 'system', content: system }, ...history.map(message => ({ role: message.role === 'model' ? 'assistant' : 'user', content: message.parts.map(part => part.text).join('') })), { role: 'user', content: input }];
    const tools = ['find_definitions', 'get_definition'].map(name => ({ type: 'function', function: {
        name, description: name === 'find_definitions' ? 'Find definitions by name or description.' : 'Get a saved definition by ID and optional version.',
        parameters: { type: 'object', properties: { kind: { type: 'string', enum: name === 'find_definitions' ? ['variable', 'layout', 'module', 'design'] : ['layout', 'module', 'design'] }, ...(name === 'find_definitions' ? { query: { type: 'string' } } : { id: { type: 'string' }, version: { type: 'string' } }) }, required: name === 'find_definitions' ? ['kind', 'query'] : ['kind', 'id'] }
    } }));
    for (let round = 1; round <= 12; round++) {
        const body = { model, messages, ...(execute ? { tools } : {}) };
        await onRound?.({ round, request: JSON.parse(JSON.stringify(body)) });
        const response = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
        onResponse?.(response.status);
        const responseText = await response.text();
        await onRound?.({ round, response: responseText, status: response.status });
        if (!response.ok) throw new Error(`OpenAI request failed (HTTP ${response.status}). Check the API key, model and billing in Settings.`);
        let data: any;
        try { data = JSON.parse(responseText); } catch { throw new Error('OpenAI returned an invalid response.'); }
        const message = data?.choices?.[0]?.message;
        if (!message) throw new Error('OpenAI returned no response.');
        const calls: any[] = message.tool_calls ?? [];
        if (!calls.length) {
            if (typeof message.content !== 'string' || !message.content) throw new Error('OpenAI returned no text.');
            return message.content;
        }
        if (!execute) throw new Error('OpenAI requested an unavailable tool.');
        messages.push(message);
        for (const call of calls) {
            let args: any; let result: unknown;
            try { args = JSON.parse(call.function.arguments); result = await execute(call.function.name, args); }
            catch (error) { result = { error: error instanceof Error ? error.message : 'Lookup failed' }; }
            await onExchange?.({ request: { name: call.function.name, args }, result });
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
        }
    }
    throw new Error('Too many definition lookup rounds. Please retry with a more specific request.');
}
