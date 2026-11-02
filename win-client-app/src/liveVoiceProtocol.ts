/** Gemini Live wire format. API keys are used only in the token request header. */
const LIVE_VOICE_MODEL = 'gemini-3.8-live';
const LIVE_VOICE_MODELS = new Set([LIVE_VOICE_MODEL, 'gemini-3.8-live-extended-thinking']);
const TOKEN_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
const LIVE_ENDPOINT = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

type VoiceLayoutContext = { name: string; description: string; author?: string; roles?: string[]; dependencies?: string[]; resizeMode?: string };
type VoiceMessage = { role: 'user' | 'assistant' | 'system'; text: string };

async function createLiveToken(apiKey: string, fetcher: typeof fetch = fetch): Promise<string> {
    if (!apiKey.trim()) throw new Error('Set a Gemini API key in Settings before starting voice.');
    let response: Response;
    try {
        response = await fetcher(TOKEN_ENDPOINT, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({ uses: 1 }),
        });
    } catch { throw new Error('Could not connect to Google to start voice.'); }
    if (!response.ok) throw new Error(`Could not start voice (Google returned ${response.status}).`);
    const data = await response.json() as { name?: unknown };
    if (typeof data.name !== 'string' || !data.name) throw new Error('Google returned an invalid voice session token.');
    return data.name;
}

function liveUrl(token: string): string { return `${LIVE_ENDPOINT}?access_token=${encodeURIComponent(token)}`; }

function liveSetup(kind: 'layout' | 'design system', history: VoiceMessage[], model = LIVE_VOICE_MODEL, layout?: VoiceLayoutContext) {
    if (!LIVE_VOICE_MODELS.has(model)) throw new Error('The selected voice model is not supported. Choose a voice model in Settings.');
    const recent = history.filter(message => message.role !== 'system').slice(-40);
    return { setup: {
        model: `models/${model}`, generationConfig: { responseModalities: ['AUDIO'] },
        inputAudioTranscription: {}, outputAudioTranscription: {},
        systemInstruction: { parts: [{ text: `You are the spoken assistant for an Entropia Flow ${kind}. Converse naturally. Delegate every edit, undo or redo to the edit_entity tool. Never claim work succeeded until the tool returns success; explain failures. Ask clarifying questions when needed. For questions about layout details not in the summary, use ask_layout; it is read-only. Layout context: ${JSON.stringify(layout ?? null)}. Recent conversation: ${JSON.stringify(recent)}` }] },
        tools: [{ functionDeclarations: [{ name: 'edit_entity', behavior: 'NON_BLOCKING', description: `Ask the ${kind} editing agent to make a change, undo, or redo.`, parameters: { type: 'OBJECT', properties: { instruction: { type: 'STRING', description: 'Complete user request for the editing agent.' } }, required: ['instruction'] } }, ...(kind === 'layout' ? [{ name: 'ask_layout', behavior: 'NON_BLOCKING', description: 'Ask a read-only question about the current layout. This cannot make changes.', parameters: { type: 'OBJECT', properties: { question: { type: 'STRING', description: 'Question about the layout.' } }, required: ['question'] } }] : [])] }],
    } };
}

function pcm16(samples: Float32Array): Uint8Array {
    const bytes = new Uint8Array(samples.length * 2); const view = new DataView(bytes.buffer);
    samples.forEach((sample, index) => { const value = Math.max(-1, Math.min(1, sample)); view.setInt16(index * 2, value < 0 ? value * 32768 : value * 32767, true); });
    return bytes;
}

export { LIVE_VOICE_MODEL, LIVE_VOICE_MODELS, createLiveToken, liveUrl, liveSetup, pcm16 };
export type { VoiceMessage, VoiceLayoutContext };
