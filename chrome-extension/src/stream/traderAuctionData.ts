import { createFavoritePlaceholder } from '../view/application/helpers/trader'
import type { ItemData } from '../common/state'

/** Compose the Trader auction view without changing its auction totals. */
export function traderAuctionRows(auction: ItemData[], owned: ItemData[], favorites: string[], includeFavorites: boolean, filter: string): ItemData[] {
    const names = new Set(auction.map(item => item.n))
    const extra = includeFavorites ? favorites.filter(name => !names.has(name)).map(name =>
        owned.find(item => item.n === name) ?? createFavoritePlaceholder(name).data) : []
    const query = filter.toLowerCase()
    return [...auction, ...extra].filter(item => item.n.toLowerCase().includes(query))
}

export function sortTraderAuctionRows(rows: ItemData[], column: 'name' | 'quantity' | 'value', ascending: boolean): ItemData[] {
    return [...rows].sort((a, b) => {
        const comparison = column === 'name' ? a.n.toLowerCase().localeCompare(b.n.toLowerCase())
            : column === 'quantity' ? parseFloat(a.q || '0') - parseFloat(b.q || '0')
                : parseFloat(a.v || '0') - parseFloat(b.v || '0')
        return ascending ? comparison : -comparison
    })
}
