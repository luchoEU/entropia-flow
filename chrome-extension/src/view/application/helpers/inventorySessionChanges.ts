import { matchDate } from '../../../common/date'
import { Inventory } from '../../../common/state'
import { ItemsMap, ItemStateMarkupData } from '../state/items'
import { PersistedLastState } from '../state/last'
import { calculateInventoryDelta, _pedSum } from './lastDelta'
import { getValueWithMarkup } from './items'
import { getValue } from './diff'
import { compareInventoryUpdates } from './inventoryAuction'

/** Apply the legacy baseline comparison and expose its exclusions alongside update-level attribution. */
export function calculateInventorySessionChanges(history: Inventory[], boundary: number,
    settings: Partial<PersistedLastState>, markups: Record<string, ItemStateMarkupData>) {
    const valid = (entry: Inventory) => entry.log === undefined && Array.isArray(entry.itemlist)
    const baseline = [...history].reverse().find(entry => valid(entry) && matchDate(entry, boundary))
    const latest = [...history].reverse().find(valid)
    if (!baseline || !latest) return { available: false as const, error: 'Inventory session baseline or latest snapshot is unavailable' }
    const itemsMap: ItemsMap = Object.fromEntries(Object.entries(markups ?? {}).map(([name, markup]) => [name, { markup }]))
    const computed = baseline === latest ? { diff: null, deltaNoMarkup: 0, deltaWithMarkup: 0 } : calculateInventoryDelta({
        inv: baseline, lastInv: latest, blacklist: settings.blacklist ?? [], permanentBlacklist: settings.permanentBlacklist ?? [],
        peds: settings.peds ?? [], sortType: settings.sortType ?? 0, itemsMap
    })
    const sessionDiff = computed.diff ?? []
    const deltaItems = sessionDiff.map(row => ({ name: row.n, quantity: Number(row.q), value: Number(row.v) || 0,
        container: row.c, excluded: !!row.e, permanentExcluded: !!row.x }))
    const comparisons = compareInventoryUpdates(history, boundary)
    // Use the legacy baseline comparison when no sale needs separating. When sales
    // occurred, reconcile the remaining per-update rows by item and container.
    const rawHunting = comparisons.auctionChanges.length === 0 ? sessionDiff : comparisons.updates.flatMap(update => update.huntingChanges)
    const reconciled = new Map<string, { row: typeof rawHunting[number], quantity: number, cents: number }>()
    const transfers: typeof rawHunting = []
    for (const row of rawHunting) {
        if (row.c.includes('⭢') || row.c.includes('⟹') || !Number.isFinite(Number(row.q)) || !Number.isFinite(Number(row.v))) {
            transfers.push(row)
            continue
        }
        const id = JSON.stringify([row.n, row.c])
        const value = reconciled.get(id) ?? { row, quantity: 0, cents: 0 }
        value.quantity += Number(row.q)
        value.cents += Math.round(Number(row.v) * 100)
        reconciled.set(id, value)
    }
    const combined = comparisons.auctionChanges.length === 0 ? rawHunting : [
        ...Array.from(reconciled.values()).filter(value => value.quantity !== 0 || value.cents !== 0).map(value => ({ ...value.row,
            q: value.quantity === 0 ? '' : String(value.quantity), v: value.cents === 0 ? '' : (value.cents / 100).toFixed(2) })),
        ...transfers
    ]
    const huntingDiff = combined.map((row, key) => {
        const permanent = (settings.permanentBlacklist ?? []).includes(row.n)
        const excluded = permanent || (settings.blacklist ?? []).includes(row.n)
        return { ...row, key, e: excluded, x: permanent }
    })
    const included = huntingDiff.filter(row => !row.e && !row.c.includes('⭢'))
    const huntingDeltaNoMarkup = included.reduce((sum, row) => sum + getValue(row), 0) + _pedSum(settings.peds ?? [])
    const huntingDeltaWithMarkup = included.reduce((sum, row) => sum + getValueWithMarkup(row.q, row.v, itemsMap[row.n]), 0) + _pedSum(settings.peds ?? [])
    return { available: true as const, sessionDiff, deltaItems, deltaNoMarkup: computed.deltaNoMarkup,
        deltaWithMarkup: computed.deltaWithMarkup, huntingDiff, huntingDeltaNoMarkup, huntingDeltaWithMarkup, ...comparisons }
}
