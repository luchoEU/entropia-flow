import { renderHtmlTemplate } from './template'
import type { StreamRenderSingle } from './data'

type Entry = { key: string, row?: any, group?: any, header?: boolean, index: number, height: number, top: number, heightKey: string }
type VirtualState = { top: number, height: number, heights: Map<string, number>, pinned?: string, start?: number, end?: number, entries?: Entry[], signature?: string, anchor?: string, anchorOffset?: number, anchorAdjustment?: number, restore?: { key: string, index: number, value?: string, selection?: [number | null, number | null] } }
const states = new Map<string, VirtualState>()
const controllers = new WeakMap<HTMLElement, () => void>()
const OVERSCAN = 12
const ESTIMATED_ROW = 30
const ESTIMATED_DETAILS = 160
const gap = '{{#_virtualGap}}<tr aria-hidden="true" class="owned-virtual-spacer"><td colspan="9" style="height:{{_virtualGap}}px;padding:0;border:0"></td></tr>{{/_virtualGap}}'

/** Recognize the standard editable Owned Items table without altering its saved source. */
export function ownedVirtualTemplate(template: string | undefined): string | undefined {
    if (!template || !/<section\b[^>]*\bclass\s*=\s*(["'])([^"']*)\1/i.exec(template)?.[2].split(/\s+/).includes('trader-owned') || !template.includes('{{#ownedView.rows}}') || !template.includes('{{#ownedView.groups}}')) return undefined
    const groupStart = '{{#ownedView.groups}}<tr class="group">'
    const groupEnd = '</button></td></tr>{{^closed}}{{#rows}}'
    if (!template.includes(groupStart) || !template.includes(groupEnd)) return undefined
    let result = template.replace('<tbody>', '<tbody data-owned-virtual-body="true">')
        .replace('{{#ownedView.rows}}<tr ', '{{#ownedView.rows}}' + gap + '<tr data-owned-virtual-key="{{_virtualKey}}" ')
        .replace(groupStart, '{{#ownedView.groups}}{{#_virtualHeader}}' + gap + '<tr data-owned-virtual-key="{{_virtualKey}}" class="group">')
        .replace(groupEnd, '</button></td></tr>{{/_virtualHeader}}{{^closed}}{{#rows}}' + gap)
        .replace('{{^closed}}{{#rows}}' + gap + '<tr ', '{{^closed}}{{#rows}}' + gap + '<tr data-owned-virtual-key="{{_virtualKey}}" ')

    const bodyEnd = result.lastIndexOf('</tbody>')
    if (bodyEnd < 0) return undefined
    result = result.slice(0, bodyEnd) + '{{#ownedView._virtualBottom}}<tr aria-hidden="true" class="owned-virtual-spacer"><td colspan="9" style="height:{{ownedView._virtualBottom}}px;padding:0;border:0"></td></tr>{{/ownedView._virtualBottom}}' + result.slice(bodyEnd)
    return result
}

function stateFor(key: string): VirtualState {
    let state = states.get(key)
    if (!state) { state = { top: 0, height: 600, heights: new Map() }; states.set(key, state) }
    return state
}
function identity(id: string, single: StreamRenderSingle): string { return id + ':' + String(single.viewId ?? single.layout?.name ?? '') }

/** Slice before Mustache, sanitization, and React conversion. The original data stays intact. */
export function prepareOwnedVirtual(id: string, single: StreamRenderSingle): StreamRenderSingle {
    const template = ownedVirtualTemplate(single.layout?.htmlTemplate)
    const view = (single.data as any)?.ownedView
    if (!template || !view || !Array.isArray(view.rows) || !Array.isArray(view.groups)) return single
    const state = stateFor(identity(id, single))
    const entries: Entry[] = []
    let top = 0
    const push = (key: string, row?: any, group?: any, header = false) => {
        const heightKey = key + (row?.selected ? ':selected:' + [row.markupEditing, row.detailMarkupEditing, row.reserveEditing, row.notesEditing].join(':') : ':plain')
        const height = state.heights.get(heightKey) ?? (ESTIMATED_ROW + (row?.selected ? ESTIMATED_DETAILS : 0))
        entries.push({ key, row, group, header, index: entries.length, top, height, heightKey }); top += height
    }
    const seen: Record<string, number> = {}
    const rowKey = (row: any) => { const key = JSON.stringify([row.n, row.c]); const n = seen[key] ?? 0; seen[key] = n + 1; return 'r:' + key + ':' + n }
    if (view.tree) {
        view.groups.forEach((group: any, gi: number) => {
            push('g:' + group.name, undefined, group, true)
            if (!group.closed) group.rows.forEach((row: any, ri: number) => push(rowKey(row), row, group))
        })
    } else view.rows.forEach((row: any, i: number) => push(rowKey(row), row))
    const signature = entries.map(entry => entry.key).join('\n')
    if (state.signature !== undefined && signature !== state.signature && state.anchor) {
        const anchor = entries.find(entry => entry.key === state.anchor)
        if (anchor) { const next = anchor.top + (state.anchorOffset ?? 0); state.anchorAdjustment = next - state.top; state.top = next }
    }
    state.signature = signature; state.entries = entries
    const offset = Math.max(0, Math.min(state.top, Math.max(0, top - state.height)))
    let start = entries.findIndex(entry => entry.top + entry.height >= offset)
    if (start < 0) start = Math.max(0, entries.length - 1)
    let end = start
    while (end < entries.length && entries[end].top < offset + state.height) end++
    start = Math.max(0, start - OVERSCAN); end = Math.min(entries.length, end + OVERSCAN)
    const visible = entries.filter(entry => (entry.index >= start && entry.index < end) || entry.key === state.pinned)
    let previous = 0
    const list: any[] = [], groups: any[] = []
    for (const entry of visible) {
        const space = Math.max(0, Math.round(entry.top - previous)); previous = entry.top + entry.height
        if (!view.tree) list.push({ ...entry.row, _virtualGap: space, _virtualKey: entry.key })
        else {
            let group = groups[groups.length - 1]
            if (!group || group._original !== entry.group) {
                group = { ...entry.group, _original: entry.group, _virtualHeader: false, rows: [] }; groups.push(group)
            }
            if (entry.header) Object.assign(group, { _virtualHeader: true, _virtualGap: space, _virtualKey: entry.key })
            else group.rows.push({ ...entry.row, _virtualGap: space, _virtualKey: entry.key })
        }
    }
    for (const group of groups) delete group._original
    state.start = start; state.end = end
    const sliced = { ...view, rows: view.tree ? view.rows : list, groups: view.tree ? groups : view.groups, _virtualBottom: Math.max(0, Math.round(top - previous)) }
    // rows.length drives the table's visibility even if a pinned row is the only row.
    return { ...single, layout: { ...single.layout, htmlTemplate: template }, data: { ...single.data, ownedView: sliced } }
}

/** Refresh only the table body on scroll, without a backend recalculation. */
export function setupOwnedVirtual(root: HTMLElement, id: string, single: StreamRenderSingle, requestRender?: () => void): () => void {
    controllers.get(root)?.()
    const body = root.querySelector<HTMLElement>('[data-owned-virtual-body]')
    if (!body) return () => {}
    const state = stateFor(identity(id, single))
    const layoutRoot = root.querySelector<HTMLElement>('.layout-root') ?? root
    const doc = root.ownerDocument
    const findScroller = (): HTMLElement => {
        let element: HTMLElement | null = layoutRoot
        while (element) {
            const style = doc.defaultView?.getComputedStyle(element)
            if (style && /(auto|scroll)/.test(style.overflowY) && element.clientHeight > 0) return element
            if (element.parentElement) element = element.parentElement
            else { const parent = element.getRootNode(); element = parent instanceof ShadowRoot ? parent.host as HTMLElement : null }
        }
        return (doc.scrollingElement ?? doc.documentElement) as HTMLElement
    }
    const scroller = findScroller()
    const documentScroller = scroller === doc.scrollingElement || scroller === doc.documentElement || scroller === doc.body
    const eventTarget: EventTarget = documentScroller ? doc : scroller
    if (state.anchorAdjustment) { scroller.scrollTop += state.anchorAdjustment; state.anchorAdjustment = 0 }
    let frame = 0, destroyed = false
    const update = () => {
        frame = 0
        if (destroyed || !body.isConnected) return
        const rect = scroller.getBoundingClientRect(), bodyRect = body.getBoundingClientRect()
        const scale = layoutRoot.offsetWidth > 0 ? layoutRoot.getBoundingClientRect().width / layoutRoot.offsetWidth || 1 : 1
        state.top = Math.max(0, ((documentScroller ? 0 : rect.top) - bodyRect.top) / scale)
        state.height = (documentScroller ? doc.defaultView?.innerHeight : scroller.clientHeight) || 600
        state.height /= scale
        if (state.restore) {
            const saved = state.restore; state.restore = undefined
            const row = Array.from(body.querySelectorAll<HTMLElement>('[data-owned-virtual-key]')).find(el => el.dataset.ownedVirtualKey === saved.key)
            const targets = row ? focusables(row) : []; const target = saved.index < 0 ? targets[targets.length - 1] : targets[saved.index]
            if (target) { if (target instanceof HTMLInputElement && saved.value !== undefined) target.value = saved.value; target.focus({ preventScroll: true }); if (target instanceof HTMLInputElement && saved.selection?.[0] != null && saved.selection?.[1] != null) target.setSelectionRange(saved.selection[0], saved.selection[1]) }
        }
        const shadow = body.getRootNode()
        const active = (shadow instanceof ShadowRoot ? shadow.activeElement : body.ownerDocument.activeElement) as HTMLElement | null
        let focused = active && body.contains(active) ? active.closest<HTMLElement>('[data-owned-virtual-key]') : null
        if (!focused && active && body.contains(active)) {
            const detail = active.closest('tr')
            const previous = detail?.previousElementSibling as HTMLElement | null
            if (previous?.dataset.ownedVirtualKey) focused = previous
        }
        state.pinned = focused?.dataset.ownedVirtualKey
        const selection = active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] : null
        const controlPosition = focused && active ? focusables(focused).indexOf(active) : -1
        const value = active instanceof HTMLInputElement ? active.value : undefined
        const oldStart = state.start, oldEnd = state.end
        const prepared = prepareOwnedVirtual(id, single)
        if (requestRender && (state.start !== oldStart || state.end !== oldEnd)) {
            if (!state.restore && state.pinned && controlPosition >= 0) state.restore = { key: state.pinned, index: controlPosition, value, ...(selection ? { selection: selection as [number | null, number | null] } : {}) }
            requestRender(); return
        }
        const html = renderHtmlTemplate(prepared.layout.htmlTemplate!, prepared.data)
        const container = body.ownerDocument.createElement('div'); container.innerHTML = html
        const replacement = container.querySelector<HTMLElement>('[data-owned-virtual-body]')
        if (!replacement) return
        const changed = replacement.innerHTML !== body.innerHTML
        if (changed && !requestRender) body.replaceChildren(...Array.from(replacement.childNodes))
        if (changed && !requestRender && state.pinned && controlPosition >= 0) {
            const row = Array.from(body.querySelectorAll<HTMLElement>('[data-owned-virtual-key]')).find(el => el.dataset.ownedVirtualKey === state.pinned)
            const target = row ? focusables(row)[controlPosition] : undefined
            if (target) {
                if (target instanceof HTMLInputElement && value !== undefined) target.value = value
                target.focus({ preventScroll: true })
                if (target instanceof HTMLInputElement && selection?.[0] !== null && selection?.[1] !== null) target.setSelectionRange(selection[0], selection[1])
            }
        }
        let changedHeight = false
        body.querySelectorAll<HTMLElement>('[data-owned-virtual-key]').forEach(row => {
            let height = row.getBoundingClientRect().height / scale
            const next = row.nextElementSibling as HTMLElement | null
            if (row.classList.contains('selected') && next && !next.hasAttribute('data-owned-virtual-key') && !next.classList.contains('owned-virtual-spacer')) height += next.getBoundingClientRect().height / scale
            const entry = state.entries?.find(item => item.key === row.dataset.ownedVirtualKey)
            if (height > 0 && entry && Math.abs((state.heights.get(entry.heightKey) ?? entry.height) - height) > 0.5) { state.heights.set(entry.heightKey, height); changedHeight = true }
        })
        const anchor = state.entries?.find(entry => entry.top + entry.height > state.top)
        if (anchor) { state.anchor = anchor.key; state.anchorOffset = state.top - anchor.top }
        if (changedHeight) { if (requestRender) requestRender(); else schedule() }
    }
    const focusables = (row: HTMLElement): HTMLElement[] => {
        const selector = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        const result = Array.from(row.querySelectorAll<HTMLElement>(selector))
        const next = row.nextElementSibling as HTMLElement | null
        if (row.classList.contains('selected') && next && !next.hasAttribute('data-owned-virtual-key') && !next.classList.contains('owned-virtual-spacer')) result.push(...Array.from(next.querySelectorAll<HTMLElement>(selector)))
        return result
    }
    const keydown = (event: KeyboardEvent) => {
        if (event.key !== 'Tab') return
        const target = event.target as HTMLElement
        let row = target.closest<HTMLElement>('[data-owned-virtual-key]')
        if (!row) { const previous = target.closest('tr')?.previousElementSibling as HTMLElement | null; if (previous?.dataset.ownedVirtualKey) row = previous }
        if (!row) return
        const controls = focusables(row), position = controls.indexOf(target)
        if (position < 0 || (event.shiftKey ? position !== 0 : position !== controls.length - 1)) return
        const entries = state.entries ?? [], index = entries.findIndex(entry => entry.key === row!.dataset.ownedVirtualKey)
        const next = entries[index + (event.shiftKey ? -1 : 1)]
        if (!next || Array.from(body.querySelectorAll<HTMLElement>('[data-owned-virtual-key]')).some(el => el.dataset.ownedVirtualKey === next.key)) return
        event.preventDefault()
        scroller.scrollTop += next.top - state.top
        state.top = next.top
        if (requestRender) state.restore = { key: next.key, index: event.shiftKey ? -1 : 0 }
        update()
        const nextRow = Array.from(body.querySelectorAll<HTMLElement>('[data-owned-virtual-key]')).find(el => el.dataset.ownedVirtualKey === next.key)
        const nextControls = nextRow ? focusables(nextRow) : []
        ;(event.shiftKey ? nextControls[nextControls.length - 1] : nextControls[0])?.focus({ preventScroll: true })
    }
    body.addEventListener('keydown', keydown)
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    eventTarget.addEventListener('scroll', schedule, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
    observer?.observe(scroller)
    schedule()
    const cleanup = () => { destroyed = true; if (frame) cancelAnimationFrame(frame); eventTarget.removeEventListener('scroll', schedule); body.removeEventListener('keydown', keydown); observer?.disconnect() }
    controllers.set(root, cleanup)
    return cleanup
}
