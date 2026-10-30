import { ItemData } from '../../../common/state'
import { BlueprintData } from '../state/craft'
import { ItemsMap, ItemState } from '../state/items'

export function formatCraftValue(value: number | undefined): string {
    return value === undefined || !Number.isFinite(value) ? '—' : Number(value.toPrecision(15)).toLocaleString('en-US', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 20 })
}
export const validNumber = (value: unknown): number | undefined => {
    if (typeof value === 'string' && !value.trim() || value === null || value === undefined) return undefined
    const n = Number(value)
    return Number.isFinite(n) && n >= 0 ? n : undefined
}

/** Resolve container references through nested bags, guarding malformed cycles. */
export function inventoryLocation(item: ItemData, items: ItemData[]): string[] {
    const path: string[] = []
    const seen = new Set<string>([item.id])
    let current = item
    while (current) {
        const parent = items.find(row => row.id !== current.id && ((current.r && current.r !== '0') ? row.id === current.r : row.n === current.c))
        if (!parent || seen.has(parent.id)) { if (current.c) path.unshift(current.c); break }
        seen.add(parent.id)
        path.unshift(parent.n)
        current = parent
    }
    return path
}
export function inventoryPlanets(items: ItemData[]): string[] {
    return [...new Set(items.flatMap(item => inventoryLocation(item, items).flatMap(location => {
        const match = /^STORAGE \((?:Planet )?(.+)\)$/i.exec(location)
        return match ? [match[1].trim()] : []
    })))].sort()
}
export function planetInventory(items: ItemData[], planet?: string): ItemData[] {
    if (!planet) return items
    return items.filter(item => {
        const root = inventoryLocation(item, items)[0] ?? ''
        return /^CARRIED$/i.test(root) || root === `STORAGE (${planet})` || root === `STORAGE (Planet ${planet})`
    })
}
export function markupTotal(name: string, quantity: number, tt: number, items: ItemsMap): number {
    const markup = items[name]?.markup
    const value = validNumber(markup?.value)
    if (value === undefined) return tt
    return markup?.unit === '+' ? tt + quantity * value : markup?.unit === '/k' ? quantity * value / 1000 : tt * value / 100
}
export interface CraftMaterialRow {
    name: string; quantity: number; type: string; value?: number; available?: number; clicks?: number
    ttCost?: number; muCost?: number; markup: ItemState['markup']
}
export function recipeRows(bp: BlueprintData | undefined, items: ItemsMap, inventory: ItemData[] | undefined): CraftMaterialRow[] {
    const rows = bp?.user?.materials ?? bp?.web?.blueprint?.data?.value.materials ?? []
    const grouped = new Map<string, number>()
    for (const row of rows) grouped.set(row.name, (grouped.get(row.name) ?? 0) + Number(row.quantity))
    return [...grouped].map(([name, quantity]) => {
        const web = bp?.web?.blueprint?.data?.value.materials.find(row => row.name === name)
        const item = items[name]
        const data = item?.user ?? item?.web?.item?.data?.value ?? web
        const value = validNumber(data?.value)
        const available = inventory?.filter(row => row.n === name).reduce((sum, row) => sum + (validNumber(row.q) ?? 0), 0)
        const ttCost = value === undefined ? quantity === 0 ? 0 : undefined : quantity * value
        return { name, quantity, type: data?.type || web?.type || '', value, available,
            clicks: available === undefined || quantity <= 0 ? undefined : Math.floor((available + 1e-10) / quantity),
            ttCost, muCost: ttCost === undefined ? undefined : markupTotal(name, quantity, ttCost, items), markup: item?.markup ?? {} }
    })
}
export function recipeSummary(rows: CraftMaterialRow[], owned: boolean | undefined, bpName: string, remainingUses?: number) {
    const required = rows.filter(row => row.quantity > 0)
    const materialClicks = required.length > 0 && required.every(row => row.clicks !== undefined) ? Math.min(...required.map(row => row.clicks!)) : undefined
    const limited = bpName.endsWith('Blueprint (L)')
    // Imported stack quantity does not prove remaining uses. Limited uses must be supplied explicitly.
    const clicks = owned === undefined || materialClicks === undefined ? undefined : !owned ? 0 : limited ? remainingUses === undefined ? undefined : Math.min(materialClicks, Math.floor(remainingUses)) : materialClicks
    return { materialClicks, clicks, limiting: materialClicks === undefined ? [] : required.filter(row => row.clicks === materialClicks).map(row => row.name),
        tt: required.length > 0 && required.every(row => row.ttCost !== undefined) ? required.reduce((sum, row) => sum + row.ttCost!, 0) : undefined,
        mu: required.length > 0 && required.every(row => row.muCost !== undefined) ? required.reduce((sum, row) => sum + row.muCost!, 0) : undefined }
}
export function validateRecipe(materials: { name: string; quantity: string }[]): string | undefined {
    if (!materials.length) return 'Add at least one material.'
    if (materials.some(row => !row.name.trim() || validNumber(row.quantity) === undefined)) return 'Every material needs a name and a non-negative quantity.'
    if (new Set(materials.map(row => row.name.trim())).size !== materials.length) return 'Combine duplicate materials into one row.'
    if (!materials.some(row => Number(row.quantity) > 0)) return 'At least one material must have a positive quantity.'
}
export function residueTopUp(target: string, crafted: string, unit: string) {
    const targetValue = validNumber(target), craftedValue = validNumber(crafted), unitValue = validNumber(unit)
    if (targetValue === undefined || craftedValue === undefined) return { ped: undefined, units: undefined }
    const ped = Math.max(0, targetValue - craftedValue)
    return { ped, units: unitValue && unitValue > 0 ? Math.max(0, Math.ceil((ped - 1e-10) / unitValue)) : undefined }
}
export interface CraftSessionDiff { name: string; quantity: number; tt: number; mu: number }
export function sessionDifference(before: ItemData[], after: ItemData[], prices: ItemsMap): CraftSessionDiff[] {
    const totals = (items: ItemData[]) => {
        const map = new Map<string, { q: number; v: number }>()
        for (const row of items) {
            const old = map.get(row.n) ?? { q: 0, v: 0 }
            map.set(row.n, { q: old.q + (Number(row.q) || 0), v: old.v + (Number(row.v) || 0) })
        }
        return map
    }
    const start = totals(before), end = totals(after)
    return [...new Set([...start.keys(), ...end.keys()])].map(name => {
        const a = start.get(name) ?? { q: 0, v: 0 }, b = end.get(name) ?? { q: 0, v: 0 }
        const quantity = b.q - a.q, tt = b.v - a.v
        return { name, quantity, tt, mu: markupTotal(name, quantity, tt, prices) }
    }).filter(row => Math.abs(row.quantity) > 1e-10 || Math.abs(row.tt) > 1e-10).sort((a, b) => a.name.localeCompare(b.name))
}
