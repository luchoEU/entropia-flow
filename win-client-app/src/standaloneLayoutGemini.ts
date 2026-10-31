import { callGemini, type GeminiMessage } from '../../chrome-extension/src/view/services/geminiService';
import type { StreamSavedLayout } from '../../chrome-extension/src/stream/data';
import type { DesignSystem } from './overlayDesignSystems';
import type { AgentResult, GenerateLayout } from './standaloneLayoutAgent';

/** Construct a generator using type descriptions, never live stream values. */
function createLayoutGenerator(apiKey: string, model: string, variableTypes: string, design?: DesignSystem): GenerateLayout {
    return async (layout, conversation, input, signal) => {
        if (design?.customComponents && Object.keys(design.customComponents).length) throw new Error('Custom component definitions require approval before they can be sent to Gemini.');
        const system = `You help create Entropia Flow overlay layouts. Work on the HTML specification and overlay together.
The specification is an HTML document containing a goal, a data table and mockups. Ask about important unknowns.
Use the available variable names and types below, and never assume values that are not provided:
${variableTypes || '(No variable descriptions available.)'}
If the current layout has no specification, derive one from its content and ask about important unknowns.
Selected design system specification and reusable markup: ${JSON.stringify(design ? { specification: design.specification, exampleMarkup: design.exampleMarkup, css: design.css, palettes: design.palettes } : null)}
Use the shared component markup and CSS, adapting examples as needed. Keep custom component styles in the layout CSS when needed.
Current layout: ${JSON.stringify(layout)}
Return only JSON with an explanation string and optionally changes containing name, specification, description, formulaJavaScript, htmlTemplate or cssTemplate strings, roles or dependencies string arrays, or images or parameters arrays of {id, name, value, description?}. Give new entries unique numeric IDs. Omit unchanged fields.
If the user asks to undo or redo, return {"explanation":"...", "action":"undo"} or {"explanation":"...", "action":"redo"}, without changes.
Audio and video must start only on user activation; do not use autoplay. HTML and CSS are Mustache templates. Do not change the selected background. JavaScript root-level variables are exposed to the template.`;
        const history: GeminiMessage[] = conversation.slice(0, -1)
            .filter(message => message.role !== 'system')
            .map(message => ({ role: message.role === 'user' ? 'user' : 'model', parts: [{ text: message.text }] }));
        const raw = await callGemini(apiKey, system, history, input, model, signal);
        const match = raw.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('Model did not return a JSON object');
        const result = JSON.parse(match[0]) as AgentResult;
        if (!result || typeof result.explanation !== 'string' || (result.action !== undefined && result.action !== 'undo' && result.action !== 'redo') || (result.action && result.changes)) throw new Error('Invalid agent response');
        if (result.changes !== undefined && (!result.changes || typeof result.changes !== 'object' || Array.isArray(result.changes))) throw new Error('Invalid layout changes');
        return result;
    };
}

export { createLayoutGenerator };
