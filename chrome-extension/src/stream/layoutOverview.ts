import Mustache from 'mustache'
import type { StreamSavedLayout } from './data'

/** Build an inert overview from layout data, without trusting authored HTML. */
export function layoutOverview(layout: StreamSavedLayout, data?: Record<string, any>, includeVariables = true, includeDetails = false): string {
    const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!))
    const values = new Map<string, string[]>()
    const format = (value: any): string => {
        if (value === undefined) return 'Unavailable'
        let result: string
        try { result = typeof value === 'string' ? JSON.stringify(value) : JSON.stringify(value) ?? String(value) }
        catch { result = '[Unable to display value]' }
        return result.length > 256 ? `${result.slice(0, 256)}…` : result
    }
    const visit = (tokens: any[], contexts: any[]) => {
        for (const token of tokens) {
            const [type, name, , , children] = token
            if (!['name', '&', '{', '#', '^'].includes(type)) continue
            const found = values.get(name) ?? []
            const results = contexts.map(context => context.lookup(name))
            for (const value of results) {
                const rendered = format(value)
                if (!found.includes(rendered) && found.length < 5) found.push(rendered)
            }
            values.set(name, found)
            if (Array.isArray(children)) {
                const nested: any[] = []
                for (let i = 0; i < contexts.length && nested.length < 50; i++) {
                    const value = results[i]
                    if (type === '^') { if (!value || (Array.isArray(value) && !value.length)) nested.push(contexts[i]) }
                    else if (Array.isArray(value)) { for (const item of value.slice(0, 50 - nested.length)) nested.push(contexts[i].push(item)) }
                    else if (value && typeof value === 'object') nested.push(contexts[i].push(value))
                    else if (value) nested.push(contexts[i])
                }
                visit(children, nested)
            }
        }
    }
    for (const template of [layout.htmlTemplate, layout.cssTemplate]) {
        if (!template) continue
        try { visit(Mustache.parse(template), data === undefined ? [] : [new (Mustache as any).Context(data)]) } catch { /* Incomplete templates can still be edited. */ }
    }
    const rows = [...values].sort(([a], [b]) => a.localeCompare(b)).map(([name, found]) => `<tr><td>${escape(name)}</td><td>${escape(found.length ? found.join(', ') : 'Unavailable')}</td></tr>`).join('')
    const present = (value: string | undefined) => escape(value?.trim() || 'Not specified')
    const timestamp = Number(layout.lastModified)
    const lastModified = Number.isFinite(timestamp) && timestamp > 0 && !Number.isNaN(new Date(timestamp).getTime()) ? new Date(timestamp).toLocaleString() : ''
    const list = (items: string[] | undefined) => items?.filter(item => typeof item === 'string' && item.trim()).join(', ') || ''
    const details = includeDetails ? `<details><summary>Information</summary><dl class="layout-details"><dt>Author</dt><dd>${present(layout.author)}</dd><dt>Last modified</dt><dd>${present(lastModified)}</dd><dt>Roles</dt><dd>${present(list(layout.roles))}</dd><dt>Dependencies</dt><dd>${present(list(layout.dependencies))}</dd><dt>Resize mode</dt><dd>${layout.resizeMode === 'reflow' ? 'Reflow' : 'Scale'}</dd></dl></details>` : ''
    const specification = `<details><summary>Specification</summary>${layout.layoutSpecification ? `<pre>${escape(layout.layoutSpecification)}</pre>` : '<p>No specification yet.</p>'}</details>`
    return `<!doctype html><html><head><meta charset="utf-8"><style>.layout-summary{display:flex;gap:1em;align-items:flex-start}.layout-summary>p{flex:1;min-width:0;overflow-wrap:anywhere}.layout-details{flex:1;display:grid;grid-template-columns:auto 1fr;gap:.2em .7em;margin:1em 0}.layout-details dt{font-weight:bold}.layout-details dd{margin:0;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"></head><body><div class="layout-summary"><p>${escape(layout.description || 'Describe the goal, data to show, and appearance in chat or voice.')}</p>${details}</div>${specification}${includeVariables ? `<h2>Template variables</h2>${rows ? `<table><thead><tr><th>Variable</th><th>Current value</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>No template variables are referenced.</p>'}` : ''}</body></html>`
}
