import { callOpenAI } from './openaiChat';
import { callGemini, type GeminiMessage } from '../../chrome-extension/src/view/services/geminiService';
import { REQUIRED_COLORS, STANDARD_COMPONENT_CLASSES } from './overlayDesignSystems';
import type { GenerateDesign, DesignResult } from './standaloneDesignAgent';

function createDesignGenerator(apiKey: string, model: string, provider: 'gemini' | 'openai' = 'gemini'): GenerateDesign {
    return async (system, messages, input, signal) => {
        if (system.customComponents && Object.keys(system.customComponents).length) throw new Error('Custom component definitions require approval before they can be sent to the model provider.');
        const { specification: _legacy, ...currentSystem } = system as typeof system & { specification?: unknown };
        const prompt = `You create reusable Entropia Flow overlay design systems in HTML and CSS. The application generates the visual reference from the current palettes, shared CSS, and example markup. Shared CSS styles stable component markup and consumes palette CSS variables. Do not override the overlay root background; the layout background is selected separately. Standard component names are text, labeled value, panel, list, table, progress indicator, button, status indicator, image, separator, audio/video media, toggle, badge, and select. Support their named parts and states; preserve their markup contract. Audio and video must start only on user activation; do not use autoplay. Charts are custom. Preserve these standard component classes in reusable example markup: ${STANDARD_COMPONENT_CLASSES.join(', ')}.
Every palette must define these CSS variables: ${REQUIRED_COLORS.join(', ')}. Additional CSS color variables are allowed. A palette has id, name, colors and optional suitableFor array containing light and/or dark. Keep the defaultPaletteId present in palettes.
Current system: ${JSON.stringify(currentSystem)}
Return only JSON with an explanation and optionally changes containing name, css, exampleMarkup, palettes, defaultPaletteId, or customComponents. Represent customComponents as a map of names to {className, css, exampleMarkup}, using a stable class name and including each custom component CSS in its css field. Omit unchanged fields. If asked to undo or redo, return an explanation and action of undo or redo without changes.`;
        const history: GeminiMessage[] = messages.slice(0, -1).filter(message => message.role !== 'system').map(message => ({ role: message.role === 'user' ? 'user' : 'model', parts: [{ text: message.text }] }));
        const raw = provider === 'openai' ? await callOpenAI(apiKey, prompt, history, input, model, signal) : await callGemini(apiKey, prompt, history, input, model, signal);
        const match = raw.match(/\{[\s\S]*\}/); if (!match) throw new Error('Model did not return a JSON object');
        const result = JSON.parse(match[0]) as DesignResult;
        if (!result || typeof result.explanation !== 'string' || (result.action !== undefined && result.action !== 'undo' && result.action !== 'redo') || (result.action && result.changes)) throw new Error('Invalid agent response');
        if (result.changes !== undefined && (!result.changes || typeof result.changes !== 'object' || Array.isArray(result.changes))) throw new Error('Invalid system changes');
        return result;
    };
}
export { createDesignGenerator };
