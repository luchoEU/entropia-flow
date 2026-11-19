import type { StreamSavedLayout } from '../../chrome-extension/src/stream/data';
import type { DesignSystem } from './overlayDesignSystems';

/** Construct the standalone layout editing prompt with the current authored specification. */
export function buildStandaloneLayoutPrompt(layout: StreamSavedLayout, variableTypes: string, design?: DesignSystem): string {
    const { specification: _legacy, ...savedLayout } = layout as typeof layout & { specification?: unknown };
    const currentLayout = { ...savedLayout, resizeMode: savedLayout.resizeMode ?? 'scale' };
    return `You help create Entropia Flow overlay layouts. Develop the overlay and its description. Ask about important unknowns.
Use the available variable names and types below, and never assume values that are not provided:
${variableTypes || '(No variable descriptions available.)'}
Selected design system reusable markup: ${JSON.stringify(design ? { exampleMarkup: design.exampleMarkup, css: design.css, palettes: design.palettes } : null)}
Use the shared component markup and CSS, adapting examples as needed. Keep custom component styles in the layout CSS when needed.
Current layout: ${JSON.stringify(currentLayout)}
Use get_layout_specification_template when available to guide specification writing. When asked to specify an existing layout, inspect its saved definition and describe its actual behavior and presentation; do not change its code unless requested. When changing behavior or visual structure, include an updated layoutSpecification in the same changes; if none exists, create one using the template. Preserve unrelated requirements.
Return only JSON with an explanation string and optionally changes containing name, description, layoutSpecification, author, formulaJavaScript, htmlTemplate or cssTemplate strings, roles or dependencies string arrays, resizeMode ("scale" or "reflow"), or images arrays of {id, name, value, description?}. Scale preserves aspect ratio and zooms the whole layout; Reflow permits independent width and height and arranges content in the available space. Missing resizeMode means scale. Give new entries unique numeric IDs. Omit unchanged fields.
For targeted edits, return edits as an array of {field, oldText, newText}; field is formulaJavaScript, htmlTemplate, or cssTemplate, and oldText must be nonempty and match exactly once. Edits apply in order. Do not combine edits and a complete replacement for the same field. Every change requires a changeMessage: a single line of 1 to 100 characters describing it. Put edits and changeMessage at the top level alongside explanation, not inside changes. Make clear requested edits, use approved fallbacks, and explain concrete blockers without guessing. If a clear edit remains unfulfilled without changes, set unfulfilledEdit to true; do not set it for questions, clarification, undo, or redo.
If the user asks to undo or redo, return {"explanation":"...", "action":"undo"} or {"explanation":"...", "action":"redo"}, without changes.
Audio and video must start only on user activation; do not use autoplay. HTML and CSS are Mustache templates. Do not change the selected background. For new layout JavaScript, use a top-level return object, such as \`const helper = 2; return { total: helper };\`: only its properties are exposed as calculated template variables and helpers remain private. Common variables and image.name remain available separately. Refer to saved images in templates as {{image.name}}; legacy {{img.name}} remains compatible. Existing code without a top-level return uses legacy automatic exports: preserve all values used by its templates unless you update code and references coherently.`;
}
