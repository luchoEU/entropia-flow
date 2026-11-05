import { sortTraderAuctionRows, traderAuctionRows } from './traderAuctionData'
import type { ItemData } from '../common/state'
import { itemActionError } from './traderFavorites'

type State = { expanded: boolean, favorites: boolean, filter: string, column: 'name' | 'quantity' | 'value', ascending: boolean, error: string }
const states = new WeakMap<HTMLElement, Map<string, { state: State, initialized: boolean }>>()
const button = (label: string, title: string, click: () => void) => {
    const element = document.createElement('button')
    element.textContent = label; element.title = title; element.setAttribute('aria-label', title); element.onclick = click
    return element
}

export function renderTraderAuction(root: HTMLElement, identity: string, data: any, action: (action: { type: string, name: string }) => Promise<void>, persist?: (value: string) => void): void {
    let views = states.get(root)
    if (!views) { views = new Map(); states.set(root, views) }
    let entry = views.get(identity)
    if (!entry) {
        entry = { state: { expanded: true, favorites: false, filter: '', column: 'value', ascending: false, error: '' }, initialized: false }
        views.set(identity, entry)
    }
    const current = entry
    const st = current.state
    if (!current.initialized && typeof data.traderAuctionState === 'string') {
        try { Object.assign(st, JSON.parse(decodeURIComponent(data.traderAuctionState)), { error: '' }) } catch { /* Ignore invalid saved state. */ }
        current.initialized = true
    }
    const focus = document.activeElement instanceof HTMLInputElement && document.activeElement.dataset.key === 'trader-filter' ? document.activeElement.selectionStart : undefined
    const redraw = () => { current.initialized = true; persist?.(encodeURIComponent(JSON.stringify({ ...st, error: '' }))); renderTraderAuction(root, identity, data, action, persist) }
    root.replaceChildren()
    const card = document.createElement('div'); card.className = 'trader-auction'; root.append(card)
    const source = data.traderAuction
    if (!source || !Array.isArray(source.auction) || !Array.isArray(source.owned) || !Array.isArray(source.favorites)) {
        const error = document.createElement('div'); error.setAttribute('role', 'alert'); error.textContent = typeof data.traderAuctionError === 'string' && data.traderAuctionError ? data.traderAuctionError : 'Trader data is not available yet. Check the client connection and retry.'; card.append(error); return
    }
    const auction = source.auction as ItemData[], owned = source.owned as ItemData[], favorites = source.favorites as string[]
    const total = auction.reduce((sum, item) => sum + parseFloat(item.v || '0'), 0)
    const header = document.createElement('div'); header.className = 'trader-header'; card.append(header)
    const title = st.favorites ? 'ON AUCTION + FAVORITES' : 'ON AUCTION'
    header.append(button(`${title} ${total.toFixed(2)} PED ${st.expanded ? '▴' : `(${auction.length}) ▾`}`, 'Toggle auction section', () => { st.expanded = !st.expanded; redraw() }))
    if (!st.expanded) return
    const subtitle = document.createElement('div'); subtitle.textContent = `(${auction.length} items)`; header.append(subtitle)
    const filterRow = document.createElement('div'); filterRow.className = 'trader-filter'; card.append(filterRow)
    const input = document.createElement('input'); input.placeholder = 'Filter by name…'; input.setAttribute('aria-label', 'Filter by name'); input.dataset.key = 'trader-filter'; input.value = st.filter; input.oninput = () => { st.filter = input.value; redraw() }; filterRow.append(input)
    if (st.filter) filterRow.append(button('✕', 'Clear filter', () => { st.filter = ''; redraw() }))
    const toggle = button('★', 'Show auction items and favorites', () => { st.favorites = !st.favorites; redraw() }); toggle.setAttribute('aria-pressed', String(st.favorites)); filterRow.append(toggle)
    if (st.error) { const error = document.createElement('div'); error.setAttribute('role', 'alert'); error.textContent = st.error; card.append(error) }
    const rows = sortTraderAuctionRows(traderAuctionRows(auction, owned, favorites, st.favorites, st.filter), st.column, st.ascending)
    if (rows.length) {
        const table = document.createElement('table'); card.append(table); const head = table.createTHead().insertRow()
        if (st.favorites) head.insertCell().className = 'trader-favorite-column'
        for (const [label, column] of [['Name', 'name'], ['Qty', 'quantity'], ['Value', 'value']] as const) {
            const th = document.createElement('th'); head.append(th)
            th.append(button(label + (st.column === column ? st.ascending ? ' ▲' : ' ▼' : ''), `Sort by ${label}`, () => { st.ascending = st.column === column ? !st.ascending : true; st.column = column; redraw() }))
        }
        const body = table.createTBody(), auctionNames = new Set(auction.map(row => row.n))
        for (const item of rows) {
            const row = body.insertRow()
            if (st.favorites) {
                const cell = row.insertCell(), favorite = favorites.includes(item.n)
                cell.className = 'trader-favorite-column'
                cell.append(button(favorite ? '★' : '☆', favorite ? 'Remove from favorites' : 'Add to favorites', () => {
                    void action({ type: favorite ? 'unfavorite' : 'favorite', name: item.n }).then(() => { st.error = ''; redraw() }, error => { st.error = itemActionError(error); redraw() })
                }))
                if (auctionNames.has(item.n)) { const badge = document.createElement('span'); badge.className = 'trader-badge'; badge.textContent = 'AUC'; badge.title = 'On auction'; cell.append(badge) }
            }
            for (const value of [item.n, item.q, item.v]) row.insertCell().textContent = value
        }
    }
    if (focus !== undefined) { input.focus(); if (focus !== null) input.setSelectionRange(focus, focus) }
}
