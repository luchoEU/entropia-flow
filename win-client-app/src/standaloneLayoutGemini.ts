import { buildStandaloneLayoutPrompt } from './standaloneLayoutPrompt';
import { writeDebug } from './layoutDebug';
import { callGemini, type GeminiMessage } from '../../chrome-extension/src/view/services/geminiService';
import type { StreamSavedLayout } from '../../chrome-extension/src/stream/data';
import type { DesignSystem } from './overlayDesignSystems';
import type { AgentResult, GenerateLayout } from './standaloneLayoutAgent';

/** Construct a generator using type descriptions, never live stream values. */
function createLayoutGenerator(apiKey: string, model: string, variableTypes: string, design?: DesignSystem): GenerateLayout {
    return async (layout, conversation, input, signal, layoutId) => {
        if (design?.customComponents && Object.keys(design.customComponents).length) throw new Error('Custom component definitions require approval before they can be sent to Gemini.');
        const system = buildStandaloneLayoutPrompt(layout, variableTypes, design);
        const history: GeminiMessage[] = conversation.slice(0, -1)
            .filter(message => message.role !== 'system')
            .map(message => ({ role: message.role === 'user' ? 'user' : 'model', parts: [{ text: message.text }] }));
        const requestId = crypto.randomUUID();
        const snapshot = { layoutId, model, time: Date.now(), status: 'pending', system, history, input };
        await writeDebug(layoutId, 'editing', requestId, snapshot, apiKey).catch(() => {});
        let raw: string;
        try {
            raw = await callGemini(apiKey, system, history, input, model, signal);
            await writeDebug(layoutId, 'editing', requestId, { ...snapshot, status: 'completed' }, apiKey).catch(() => {});
        } catch (error) {
            await writeDebug(layoutId, 'editing', requestId, { ...snapshot, status: signal.aborted ? 'interrupted' : 'failed' }, apiKey).catch(() => {});
            throw error;
        }
        const match = raw.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('Model did not return a JSON object');
        const result = JSON.parse(match[0]) as AgentResult;
        if (!result || typeof result.explanation !== 'string' || (result.action !== undefined && result.action !== 'undo' && result.action !== 'redo') || (result.action && result.changes)) throw new Error('Invalid agent response');
        if (result.changes !== undefined && (!result.changes || typeof result.changes !== 'object' || Array.isArray(result.changes))) throw new Error('Invalid layout changes');
        return result;
    };
}

export { createLayoutGenerator };
