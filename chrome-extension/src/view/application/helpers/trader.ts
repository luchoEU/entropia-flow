import { ItemOwned } from '../state/inventory'
import { ItemsMap, unitText } from '../state/items'
import { ItemData } from '../../../common/state'
import { getValueWithMarkup } from './items'
import { cloneSortList, SortItemData } from './inventory.sort'
import { parseAggregatedName } from './inventory'

// ─── Types ───────────────────────────────────────────────────────────────────

interface TraderStats {
    totalValue: number
    hiddenCount: number
}

interface AuctionStats {
    totalPed: number
    count: number
}

type MuSortMode = 'mu-ped' | 'total'

type DashboardSort =
    | { mode: 'standard', sortType: number }
    | { mode: MuSortMode, desc: boolean }

type ContainerGroup = [string, ItemOwned[]]

interface ItemDetails {
    baseName: string
    sources?: string[]
    type?: string
    value?: number
    markup?: string
    reserve?: string
    notes?: string
}

// ─── Stats ───────────────────────────────────────────────────────────────────

function calcTraderStats(items: ItemOwned[]): TraderStats {
    let totalValue = 0
    let hiddenCount = 0
    for (const item of items) {
        totalValue += parseFloat(item.data.v || '0')
        if (item.c.hidden.any) hiddenCount++
    }
    return { totalValue, hiddenCount }
}

function calcAuctionStats(items: ItemData[]): AuctionStats {
    let totalPed = 0
    for (const item of items) {
        totalPed += parseFloat(item.v || '0')
    }
    return { totalPed, count: items.length }
}

function calcTotalWithMarkup(items: ItemOwned[], itemsMap: ItemsMap): number {
    let total = 0
    for (const item of items) {
        const m = itemsMap[item.data.n]
        if (m?.markup?.value) {
            total += getValueWithMarkup(item.data.q, item.data.v, m)
        } else {
            total += parseFloat(item.data.v || '0')
        }
    }
    return total
}

// ─── Filtering ───────────────────────────────────────────────────────────────

function filterByText<T extends { n: string, c: string }>(items: T[], filter: string): T[] {
    if (!filter) return items
    const lower = filter.toLowerCase()
    return items.filter(item =>
        item.n.toLowerCase().includes(lower) || item.c.toLowerCase().includes(lower)
    )
}

function filterItemsByName<T extends { n: string }>(items: T[], filter: string): T[] {
    if (!filter) return items
    const lower = filter.toLowerCase()
    return items.filter(item => item.n.toLowerCase().includes(lower))
}

function filterByFavorites<T extends { n: string }>(items: T[], favoriteNames: string[]): T[] {
    if (favoriteNames.length === 0) return []
    const set = new Set(favoriteNames)
    return items.filter(item => set.has(item.n))
}

/**
 * Keep favorite names visible after an inventory refresh removes all copies.
 * The placeholder rows are only used by the favorites view; they are not
 * included in normal owned-item totals or lists.
 */
function createFavoritePlaceholder(name: string): ItemOwned {
    return {
        data: {
            id: `favorite:${name}`,
            n: name,
            q: '0',
            v: '0.00',
            c: 'NOT OWNED',
        },
        c: {
            hidden: {
                name: false,
                container: false,
                value: false,
                any: false,
            },
        },
    }
}

function addFavoritePlaceholders(items: ItemOwned[], favoriteNames: string[]): ItemOwned[] {
    const existingNames = new Set(items.map(item => item.data.n))
    const placeholders = favoriteNames
        .filter(name => !existingNames.has(name))
        .map(createFavoritePlaceholder)
    return [...items, ...placeholders]
}

// ─── MU-aware sorting ────────────────────────────────────────────────────────
// Shared between HunterDashboard and TraderDashboard

function getMuValue(name: string, q: string, v: string, itemsMap: ItemsMap, mode: MuSortMode): number | null {
    const m = itemsMap[name]
    if (!m?.markup?.value) return null
    const raw = parseFloat(v || '0')
    const total = getValueWithMarkup(q, v, m)
    if (mode === 'mu-ped') return total - raw
    return total
}

function sortByMu<T extends SortItemData>(
    items: T[],
    itemsMap: ItemsMap,
    mode: MuSortMode,
    desc: boolean
): T[] {
    const list = [...items]
    list.sort((a, b) => {
        const va = getMuValue(a.n, a.q, a.v, itemsMap, mode)
        const vb = getMuValue(b.n, b.q, b.v, itemsMap, mode)
        if (va === null && vb === null) return a.n.localeCompare(b.n)
        if (va === null) return 1
        if (vb === null) return -1
        const d = Math.abs(va) - Math.abs(vb)
        if (d !== 0) return desc ? -d : d
        return desc ? -a.n.localeCompare(b.n) : a.n.localeCompare(b.n)
    })
    return list
}

function sortOwnedItems(
    items: ItemOwned[],
    sort: DashboardSort,
    itemsMap: ItemsMap
): ItemOwned[] {
    if (sort.mode === 'standard') {
        const sortedData = cloneSortList(items.map(i => i.data), sort.sortType)
        return sortedData
            .map(d => items.find(i => i.data.id === d.id || (i.data.n === d.n && i.data.c === d.c))!)
            .filter(Boolean)
    }
    const sortedData = sortByMu(
        items.map(i => i.data),
        itemsMap,
        sort.mode,
        sort.desc
    )
    return sortedData
        .map(d => items.find(i => i.data.id === d.id || (i.data.n === d.n && i.data.c === d.c))!)
        .filter(Boolean)
}

// ─── Container grouping ──────────────────────────────────────────────────────

function groupByContainer(items: ItemOwned[]): ContainerGroup[] {
    const groups: Record<string, ItemOwned[]> = {}
    for (const item of items) {
        const c = item.data.c || '(no container)'
        if (!groups[c]) groups[c] = []
        groups[c].push(item)
    }
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b))
}

function calcGroupTotal(items: ItemOwned[]): number {
    return items.reduce((sum, item) => sum + parseFloat(item.data.v || '0'), 0)
}

// ─── Item details ───────────────────────────────────────────────────────────

function getItemDetails(itemName: string, itemsMap: ItemsMap): ItemDetails {
    const { baseName, sources } = parseAggregatedName(itemName)
    const material = itemsMap[baseName]

    if (!material) {
        return { baseName, sources }
    }

    const type = material.user?.type ?? material.web?.item?.data?.value?.type
    const value = material.user?.value ?? material.web?.item?.data?.value?.value
    const markup = material.markup?.value
        ? `${material.markup.value}${unitText(material.markup.unit)}`
        : undefined
    const reserve = material.reserveAmount
        ? `${material.reserveAmount} PED`
        : undefined

    return { baseName, sources, type, value, markup, reserve, notes: material.notes }
}

// ─── Exports ─────────────────────────────────────────────────────────────────

export {
    TraderStats,
    AuctionStats,
    MuSortMode,
    DashboardSort,
    ContainerGroup,
    calcTraderStats,
    calcAuctionStats,
    calcTotalWithMarkup,
    filterByText,
    filterItemsByName,
    filterByFavorites,
    createFavoritePlaceholder,
    addFavoritePlaceholders,
    getMuValue,
    sortByMu,
    sortOwnedItems,
    groupByContainer,
    calcGroupTotal,
    getItemDetails,
    ItemDetails,
}
