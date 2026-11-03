import { readHunterChanges } from '../view/application/helpers/hunterStreamData'
import { cloneSortList, SORT_VALUE_DESCENDING, nextSortType, sortTypeToColumnIndex } from '../view/application/helpers/inventory.sort'
import { getValueWithMarkup } from '../view/application/helpers/items'
import { sortByMu } from '../view/application/helpers/trader'

type Action = { type: string, name: string, value?: string, unit?: string }
type State = { expanded: boolean, tree: boolean, mu: boolean, filter: string, groups: Record<string, boolean>, sort: any, editing?: string, value: string, unit: string, error: string }
const states = new Map<string, State>()
const button = (text: string, label: string, fn: () => void) => { const b = document.createElement('button'); b.textContent = text; b.title = label; b.setAttribute('aria-label', label); b.onclick = fn; return b }

/** Render one overlay's Hunter Items controls using the published stream data. */
export function renderHunterItems(root: HTMLElement, identity: string, data: any, action: (action: Action) => Promise<void>, persist?: (value: string) => void): void {
    let state = states.get(identity)
    if (!state) { state = { expanded: false, tree: false, mu: false, filter: '', groups: { Looted: true, Decayed: true, Excluded: true }, sort: { mode: 'standard', sortType: SORT_VALUE_DESCENDING }, value: '', unit: '%', error: '' }; try { const saved = JSON.parse(decodeURIComponent(String(data.hunterItemsState ?? ''))); Object.assign(state, saved, { editing: undefined, error: '' }) } catch { /* First use or invalid stored presentation state. */ } states.set(identity, state) }
    const st = state
    const focus = document.activeElement instanceof HTMLInputElement ? { key: document.activeElement.dataset.key, start: document.activeElement.selectionStart } : undefined
    const redraw = () => {
        const { expanded, tree, mu, filter, groups, sort } = st
        persist?.(encodeURIComponent(JSON.stringify({ expanded, tree, mu, filter, groups, sort })))
        renderHunterItems(root, identity, data, action, persist)
    }
    root.replaceChildren()
    const card = document.createElement('div'); card.className = 'hunter-items'
    root.append(card)
    const module = readHunterChanges(data.hunterItemsOutput, data.hunterItemsError)
    if (module.error) { const e = document.createElement('div'); e.setAttribute('role', 'alert'); e.textContent = module.error; card.append(e); return }
    const changes = module.value!
    const markups = data.inventoryMarkups ?? {}
    const itemsMap = Object.fromEntries(Object.entries(markups).map(([name, markup]) => [name, { markup }])) as any
    const delta = st.mu ? changes.huntingDeltaWithMarkup : changes.huntingDeltaNoMarkup
    const peds = (data.inventorySessionSettings?.peds ?? []).reduce((sum: number, p: any) => sum + Number(p.value || 0), 0)
    const header = document.createElement('div'); header.className = 'hunter-header'; card.append(header)
    header.append(button(`ITEMS ${(delta - peds).toFixed(2)} PED ${st.expanded ? '▴' : `(${changes.huntingDiff.length}) ▾`}`, 'Toggle Items', () => { st.expanded = !st.expanded; redraw() }))
    if (!st.expanded) return
    const subtitle = document.createElement('span'); subtitle.textContent = `(${changes.huntingDiff.length} items)`; header.append(subtitle)
    header.append(button('☰', 'List view', () => { st.tree = false; redraw() }), button('▤', 'Tree view', () => { st.tree = true; redraw() }), button('MU', 'Toggle markup values', () => { st.mu = !st.mu; redraw() }))
    const input = document.createElement('input'); input.placeholder = 'Filter by name…'; input.setAttribute('aria-label', 'Filter by name'); input.dataset.key = 'filter'; input.value = st.filter; input.oninput = () => { st.filter = input.value; redraw() }; card.append(input)
    if (st.filter) card.append(button('✕', 'Clear filter', () => { st.filter = ''; redraw() }))
    if (st.error) { const e = document.createElement('div'); e.setAttribute('role', 'alert'); e.textContent = st.error; card.append(e) }
    let rows = st.sort.mode === 'standard' ? cloneSortList(changes.huntingDiff, st.sort.sortType) : sortByMu(changes.huntingDiff, itemsMap, st.sort.mode, st.sort.desc)
    rows = rows.filter(row => row.n.toLowerCase().includes(st.filter.toLowerCase()))
    if (!rows.length) { if (focus?.key === 'filter') { input.focus(); if (focus.start !== null) input.setSelectionRange(focus.start!, focus.start!) } return }
    const table = document.createElement('table'); card.append(table); const head = table.createTHead().insertRow()
    const columns: [string, number | 'mu-ped' | 'total' | null][] = [['', null], ['Name', 0], ['Qty', 1], ['Value', 2], ...(st.mu ? [['+MU', 'mu-ped'], ['MU', null], ['Total', 'total']] as [string, 'mu-ped' | 'total' | null][] : [])]
    for (const [label, col] of columns) { const th = document.createElement('th'); head.append(th); if (col === null) { th.textContent = label; continue } const selected = typeof col === 'number' ? st.sort.mode === 'standard' && sortTypeToColumnIndex(st.sort.sortType).column === col : st.sort.mode === col; const asc = typeof col === 'number' ? sortTypeToColumnIndex(st.sort.sortType ?? 0).ascending : !st.sort.desc; th.append(button(label + (selected ? asc ? ' ▲' : ' ▼' : ''), `Sort by ${label}`, () => { if (typeof col === 'number') st.sort = { mode: 'standard', sortType: nextSortType(col, st.sort.mode === 'standard' ? st.sort.sortType : SORT_VALUE_DESCENDING) }; else st.sort = { mode: col, desc: st.sort.mode === col ? !st.sort.desc : true }; redraw() })) }
    const body = table.createTBody()
    const addRow = (item: typeof rows[number]) => {
        const tr = body.insertRow(); if (item.e) tr.className = 'excluded'
        const run = async (a: Action) => { try { await action(a); st.error = ''; if (a.type === 'markup') st.editing = undefined } catch (e) { st.error = e instanceof Error ? e.message : String(e) } redraw() }
        tr.insertCell().append(button(item.e ? '+' : '✕', item.e ? 'Include this item' : 'Exclude this item', () => { void run({ type: item.e ? 'include' : 'exclude', name: item.n }) }))
        for (const value of [item.n, item.q, item.v]) tr.insertCell().textContent = value
        if (!st.mu) return
        const markup: any = markups[item.n]; const adjusted = markup?.value ? getValueWithMarkup(item.q, item.v, { markup } as any) : undefined
        tr.insertCell().textContent = adjusted === undefined ? '—' : (adjusted - parseFloat(item.v || '0')).toFixed(2)
        const cell = tr.insertCell()
        if (st.editing === item.n) { const edit = document.createElement('input'); edit.value = st.value; edit.setAttribute('aria-label', 'Markup value'); edit.oninput = () => { st.value = edit.value }; cell.append(edit, button(st.unit, 'Change markup unit', () => { st.unit = st.unit === '%' ? '+' : st.unit === '+' ? '/k' : '%'; redraw() }), button('✓', 'Save markup', () => { void run({ type: 'markup', name: item.n, value: st.value, unit: st.unit }) }), button('✕', 'Cancel markup', () => { st.editing = undefined; redraw() })) }
        else { cell.textContent = markup?.value ? `${markup.value}${markup.unit ?? '%'}` : '—'; cell.append(button('✎', 'Edit markup', () => { st.editing = item.n; st.value = markup?.value ?? '100'; st.unit = markup?.unit ?? '%'; redraw() })) }
        tr.insertCell().textContent = adjusted === undefined ? item.v : adjusted.toFixed(2)
    }
    if (!st.tree) rows.forEach(addRow)
    else for (const group of ['Looted', 'Decayed', 'Excluded']) { const groupRows = rows.filter(i => i.e ? group === 'Excluded' : Number(i.q) > 0 ? group === 'Looted' : group === 'Decayed'); if (!groupRows.length) continue; const tr = body.insertRow(); const td = tr.insertCell(); td.colSpan = columns.length; const total = groupRows.reduce((sum, i) => sum + (st.mu ? getValueWithMarkup(i.q, i.v, itemsMap[i.n]) : parseFloat(i.v || '0')), 0); td.append(button(`${st.groups[group] ? '▾' : '▸'} ${group} (${groupRows.length}) — ${total.toFixed(2)} PED`, `Toggle ${group}`, () => { st.groups[group] = !st.groups[group]; redraw() })); if (st.groups[group]) groupRows.forEach(addRow) }
    if (focus?.key === 'filter') { input.focus(); if (focus.start !== null) input.setSelectionRange(focus.start!, focus.start!) }
}
