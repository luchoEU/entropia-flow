import { matchDate } from '../../../common/date'
import { Inventory } from '../../../common/state'
import { ViewItemData } from '../state/history'
import { getDifference, getValue } from './diff'

export interface AuctionChange {
    historyIndex: number
    timestamp: number
    items: ViewItemData[]
    pedChange: number
}

export interface InventoryUpdateComparison {
    historyIndex: number
    timestamp: number
    huntingChanges: ViewItemData[]
}

/** Compare adjacent valid records in recorded order; an invalid record breaks the chain. */
export function compareInventoryUpdates(history: Inventory[], boundary: number): {
    updates: InventoryUpdateComparison[], auctionChanges: AuctionChange[], incomplete: boolean
} {
    const valid = (entry: Inventory) => !entry.log && Array.isArray(entry.itemlist)
    let baselineIndex = -1
    for (let i = history.length - 1; i >= 0; i--) {
        if (valid(history[i]) && matchDate(history[i], boundary)) {
            baselineIndex = i
            break
        }
    }
    const result: { updates: InventoryUpdateComparison[], auctionChanges: AuctionChange[], incomplete: boolean } = {
        updates: [], auctionChanges: [], incomplete: baselineIndex < 0
    }
    if (baselineIndex < 0) return result
    let previous: Inventory | undefined = history[baselineIndex]
    for (let i = baselineIndex + 1; i < history.length; i++) {
        const current = history[i]
        if (current.log !== undefined) continue
        if (!valid(current)) {
            result.incomplete = true
            previous = undefined
            continue
        }
        if (previous) {
            const diff = getDifference(current, previous) ?? []
            const sold = diff.filter(row => row.c === 'AUCTION' && Number(row.q) < 0)
            const ped = sold.length ? diff.filter(row => row.n === 'PED Card') : []
            if (sold.length) {
                result.auctionChanges.push({ historyIndex: i, timestamp: current.meta.date, items: sold,
                    pedChange: Math.round(ped.reduce((sum, row) => sum + getValue(row), 0) * 100) / 100 })
            }
            result.updates.push({ historyIndex: i, timestamp: current.meta.date,
                huntingChanges: diff.filter(row => !sold.includes(row) && !ped.includes(row)) })
        }
        previous = current
    }
    return result
}
