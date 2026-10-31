import { ViewItemData } from '../state/history'

interface HunterChanges {
    available: true
    incomplete: boolean
    huntingDiff: ViewItemData[]
    huntingDeltaNoMarkup: number
    huntingDeltaWithMarkup: number
    auctionChanges: { historyIndex: number, timestamp: number, pedChange: number, items: ViewItemData[] }[]
}

/** Reject missing and malformed module output before any dashboard calculations. */
export function readHunterChanges(data: unknown, error: unknown): { value?: HunterChanges, error?: string } {
    if (typeof error === 'string' && error) return { error }
    if (!data || typeof data !== 'object') return { error: 'Inventory changes module is missing or disabled. Restore or enable it in Stream.' }
    const value = data as any
    if (value.available === false) return { error: typeof value.error === 'string' ? value.error : 'Inventory changes are unavailable.' }
    const rowValid = (row: any) => row && typeof row.key === 'number' && typeof row.n === 'string' &&
        typeof row.q === 'string' && typeof row.v === 'string' && typeof row.c === 'string'
    if (value.available !== true || typeof value.incomplete !== 'boolean' || !Array.isArray(value.huntingDiff) ||
        !value.huntingDiff.every(rowValid) || !Array.isArray(value.auctionChanges) ||
        !value.auctionChanges.every((entry: any) => entry && Number.isFinite(entry.historyIndex) && Number.isFinite(entry.timestamp) && Number.isFinite(entry.pedChange) && Array.isArray(entry.items) && entry.items.every(rowValid)) ||
        !Number.isFinite(value.huntingDeltaNoMarkup) || !Number.isFinite(value.huntingDeltaWithMarkup)) {
        return { error: 'Inventory changes module returned invalid outputs. Repair or restore it in Stream.' }
    }
    if (value.incomplete) return { error: 'Inventory history is incomplete; auction attribution and hunting totals are unavailable.' }
    return { value }
}
