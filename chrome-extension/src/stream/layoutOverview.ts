import Mustache from 'mustache'
import type { StreamSavedLayout } from './data'

/** Build an inert overview from layout data, without trusting authored HTML. */
export function layoutOverview(layout: StreamSavedLayout, data?: Record<string, any>): string {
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
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"></head><body><p>${escape(layout.description || 'Describe the goal, data to show, and appearance in chat or voice.')}</p><h2>Template variables</h2>${rows ? `<table><thead><tr><th>Variable</th><th>Current value</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>No template variables are referenced.</p>'}</body></html>`
}
