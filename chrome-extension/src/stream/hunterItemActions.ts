/** Validated domain changes shared by the client and extension runtimes. */
export function updateHunterInclusion<T extends { blacklist?: string[], permanentBlacklist?: string[] }>(state: T, name: string, included: boolean): T {
    if (typeof name !== 'string' || !name.trim()) throw new Error('An item name is required')
    if (included && state.permanentBlacklist?.includes(name)) throw new Error('This item is permanently excluded; remove its permanent exclusion first')
    const blacklist = (state.blacklist ?? []).filter(item => item !== name)
    if (!included) blacklist.push(name)
    return { ...state, blacklist }
}

type MarkupUnit = '%' | '+' | '/k'
type ItemMap = Record<string, { markup?: { value?: string, unit?: MarkupUnit, modified?: string } }>
export function updateHunterMarkup<T extends { map: ItemMap }>(state: T, name: string, value: string, unit: string): T {
    if (typeof name !== 'string' || !name.trim()) throw new Error('An item name is required')
    if (!['%', '+', '/k'].includes(unit)) throw new Error('Invalid markup unit')
    if (typeof value !== 'string' || (value !== '' && !Number.isFinite(Number(value)))) throw new Error('Markup must be a number')
    const item = state.map[name] ?? {}
    return { ...state, map: { ...state.map, [name]: { ...item, markup: { ...item.markup, value: value || undefined, unit: unit as MarkupUnit, modified: new Date().toString() } } } }
}
