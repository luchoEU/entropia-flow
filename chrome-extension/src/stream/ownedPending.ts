import type { StreamRenderSingle } from './data'
import type { ItemActionTiming } from './itemActionTiming'

type Intent = { value: boolean, acknowledged: boolean, sequence: number, timing?: ItemActionTiming, rows?: any[], items?: any[] }

/** Per-overlay optimistic name criteria. Authoritative snapshots remain untouched. */
export class OwnedPending {
    private intents = new Map<string, Intent>()
    private nextSequence = 0
    private latest?: any
    begin(name: string, value: boolean, timing?: ItemActionTiming): number {
        const sequence = ++this.nextSequence
        const rows = this.latest?.ownedView?.rows?.filter((row: any) => row.n === name)
        const items = this.latest?.traderInventory?.owned?.filter((item: any) => item.n === name)
        this.intents.set(name, { value, acknowledged: false, sequence, timing, rows, items })
        return sequence
    }
    finish(name: string, sequence: number, ok: boolean, unknown = false): boolean {
        const current = this.intents.get(name)
        if (!current || current.sequence !== sequence) return false
        if (unknown) current.acknowledged = false
        else if (ok) current.acknowledged = true
        else this.intents.delete(name)
        return true
    }
    resolve(name: string, sequence: number, value: boolean): void {
        const current = this.intents.get(name)
        if (current?.sequence === sequence) { current.value = value; current.acknowledged = true }
    }
    clear(): void { this.intents.clear() }
    project(single: StreamRenderSingle): { single: StreamRenderSingle, confirmed: ItemActionTiming[] } {
        const data = single.data as any, view = data?.ownedView, source = data?.traderSource, inventory = data?.traderInventory
        const confirmed: ItemActionTiming[] = []
        this.latest = data
        if (!this.intents.size || !view || !source?.hidden || !Array.isArray(source.hidden.name) || !Array.isArray(inventory?.owned) || !Array.isArray(view.rows) || !Array.isArray(view.groups)) return { single, confirmed }
        const names: string[] = source.hidden.name
        for (const [name, intent] of this.intents) {
            if (intent.acknowledged && names.includes(name) === intent.value) {
                this.intents.delete(name)
                if (intent.timing) confirmed.push(intent.timing)
            }
        }
        if (!this.intents.size) return { single, confirmed }
        const show = !!source.hidden.show
        const placeholderNames = new Set<string>()
        const rows = view.rows.flatMap((row: any) => {
            const intent = this.intents.get(row.n)
            if (!intent) return [row]
            const already = names.includes(row.n)
            if (intent.value && !show && !already) {
                if (!view.favorites || placeholderNames.has(row.n)) return []
                placeholderNames.add(row.n)
                const filter = String(view.filter || '').toLowerCase()
                if (!row.n.toLowerCase().includes(filter) && !'not owned'.includes(filter)) return []
                return [{ ...row, c: 'NOT OWNED', q: '0', v: '0.00', adjusted: 0, adjustedText: '0.00', extra: row.hasMarkup ? '0.00' : '—', onAuction: false, hidden: true, hideNext: 'false', hideLabel: 'Show this item', hideSymbol: '+' }]
            }
            if (!show) return [row]
            const original = inventory.owned.find((item: any) => item.n === row.n && item.c === row.c)
            const other = !!(original?.hidden?.container || original?.hidden?.value)
            const hidden = intent.value || other
            return [{ ...row, hidden, hideNext: intent.value ? 'false' : 'true', hideLabel: hidden ? 'Show this item' : 'Hide this item', hideSymbol: hidden ? '+' : '✕' }]
        })
        let count = view.count, total = Number(view.total)
        // An unhide can be pending while the user switches off "show hidden".
        // Keep the previously observed rows until the authoritative snapshot arrives.
        let restored = false
        for (const [name, intent] of this.intents) {
            if (intent.value || show || !names.includes(name)) continue
            const available = (intent.items ?? []).filter(item => !item.hidden?.container && !item.hidden?.value)
            count += available.length
            for (const item of available) {
                let value = parseFloat(item.v || '0') || 0
                const markup = data.traderItemMetadata?.[item.n]?.markup
                if (view.mu && markup?.value) {
                    const n = parseFloat(markup.value), q = parseInt(item.q || '0', 10)
                    if (!isNaN(n)) value = markup.unit === '/k' ? q * n / 1000 : markup.unit === '+' ? value + q * n : value * n / 100
                }
                total += value
            }
            const filter = String(view.filter || '').toLowerCase()
            for (const row of intent.rows ?? []) {
                if (!available.some(item => item.c === row.c) || rows.some((item: any) => item.n === row.n && item.c === row.c)) continue
                if (!row.n.toLowerCase().includes(filter) && !String(row.c || '').toLowerCase().includes(filter)) continue
                if (view.favorites && !inventory.favorites?.includes(row.n)) continue
                rows.push({ ...row, hidden: false, hideNext: 'true', hideLabel: 'Hide this item', hideSymbol: '✕' })
                restored = true
            }
        }
        for (const item of inventory.owned) {
            const intent = this.intents.get(item.n)
            if (!intent || show || names.includes(item.n) || !intent.value) continue
            count--
            let value = parseFloat(item.v || '0') || 0
            const markup = data.traderItemMetadata?.[item.n]?.markup
            if (view.mu && markup?.value) {
                const n = parseFloat(markup.value), q = parseInt(item.q || '0', 10)
                if (!isNaN(n)) value = markup.unit === '/k' ? q * n / 1000 : markup.unit === '+' ? value + q * n : value * n / 100
            }
            total -= value
        }
        if (restored) {
            const column = ['name', 'quantity', 'value', 'container', 'extra', 'total'].find(key => view[key + 'Arrow']) ?? 'value'
            const ascending = String(view[column + 'Arrow'] || ' ▼').includes('▲')
            const direction = ascending ? 1 : -1
            rows.sort((a: any, b: any) => {
                if (column === 'name') return direction * a.n.localeCompare(b.n)
                if (column === 'container') return direction * (a.c.localeCompare(b.c) || a.n.localeCompare(b.n))
                if (column === 'value' && a.v.startsWith('(') !== b.v.startsWith('(')) return a.v.startsWith('(') ? 1 : -1
                if ((column === 'extra' || column === 'total') && a.hasMarkup !== b.hasMarkup) return a.hasMarkup ? -1 : 1
                if ((column === 'extra' || column === 'total') && !a.hasMarkup && !b.hasMarkup) return a.n.localeCompare(b.n)
                const number = (row: any) => column === 'quantity' ? Number(row.q) : column === 'extra' ? Number(row.extra) : column === 'total' ? row.adjusted : Number(row.v.replace(/[()]/g, ''))
                return direction * (Math.abs(number(a)) - Math.abs(number(b)) || a.n.localeCompare(b.n))
            })
        }
        const groupNames = new Set(view.groups.map((group: any) => group.name))
        for (const row of rows) groupNames.add(row.c || '(no container)')
        const groups = Array.from(groupNames).sort((a: any, b: any) => String(a).localeCompare(String(b))).map((name: any) => {
            const group: any = view.groups.find((item: any) => item.name === name) ?? { name, closed: false, next: '{}' }
            const items = rows.filter((row: any) => (row.c || '(no container)') === group.name)
            return { ...group, rows: items, count: items.length, total: items.reduce((sum: number, row: any) => sum + (parseFloat(row.v || '0') || 0), 0).toFixed(2) }
        }).filter((group: any) => group.count > 0)
        const projected = { ...view, rows, groups, count: Math.max(0, count), total: total.toFixed(2), hasHidden: true }
        const template = single.layout.htmlTemplate?.replace('<div class="header">', '<div class="header"><span role="status">Saving…</span>')
        return { single: { ...single, layout: { ...single.layout, htmlTemplate: template }, data: { ...data, ownedView: projected } }, confirmed }
    }
}
