import { ItemData } from '../../../common/state'

export interface CrafterRow {
    name: string
    quantity: number
    owned: boolean | undefined
    favorite: boolean
}
export interface CrafterFilters {
    scope: 'mine' | 'all'
    query: string
    favoritesOnly: boolean
    sort: 'name' | 'quantity' | 'favorite'
    ascending: boolean
}

export function inventoryQuantities(items: ItemData[]): Map<string, number> {
    const quantities = new Map<string, number>()
    for (const item of items) {
        const quantity = Number(item.q)
        if (Number.isFinite(quantity) && quantity > 0)
            quantities.set(item.n, (quantities.get(item.n) ?? 0) + quantity)
    }
    return quantities
}

export function buildCrafterRows(catalog: string[], items: ItemData[], inventoryKnown: boolean, favorites: string[], filters: CrafterFilters): CrafterRow[] {
    const quantities = inventoryQuantities(items.filter(item => item.n.includes('Blueprint')))
    const names = new Set(filters.scope === 'all' ? [...catalog, ...quantities.keys()] : inventoryKnown ? [...quantities.keys()] : [])
    const terms = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const favoriteNames = new Set(favorites)
    return [...names].map(name => ({
        name,
        quantity: inventoryKnown ? quantities.get(name) ?? 0 : 0,
        owned: inventoryKnown ? (quantities.get(name) ?? 0) > 0 : undefined,
        favorite: favoriteNames.has(name)
    })).filter(row => (!filters.favoritesOnly || row.favorite) && terms.every(term => row.name.toLowerCase().includes(term)))
        .sort((a, b) => {
            const primary = filters.sort === 'quantity' ? a.quantity - b.quantity : filters.sort === 'favorite' ? Number(a.favorite) - Number(b.favorite) : a.name.localeCompare(b.name)
            return (filters.ascending ? primary : -primary) || a.name.localeCompare(b.name)
        })
}
