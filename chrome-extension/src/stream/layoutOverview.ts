import type { StreamSavedLayout } from './data'
import { getUsedVariablesInTemplateList } from './templateVariables'

/** Build an inert overview from layout data, without trusting authored HTML. */
export function layoutOverview(layout: StreamSavedLayout): string {
    const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!))
    let variables: string[] = []
    try { variables = getUsedVariablesInTemplateList([layout.htmlTemplate, layout.cssTemplate]).sort() } catch { /* Incomplete templates can still be edited. */ }
    const rows = variables.map(name => `<tr><td>${escape(name)}</td></tr>`).join('')
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"></head><body><h1>${escape(layout.name)}</h1><p>${escape(layout.description || 'Describe the goal, data to show, and appearance in chat or voice.')}</p><h2>Template variables</h2>${rows ? `<table><thead><tr><th>Variable</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>No template variables are referenced.</p>'}</body></html>`
}
