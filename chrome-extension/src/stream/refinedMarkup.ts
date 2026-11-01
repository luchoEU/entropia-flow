type MarkupUnit = '%' | '+' | '/k'
type ItemsState = { map: Record<string, { markup: { value?: string; unit?: MarkupUnit; modified?: string }; [key: string]: unknown }>; [key: string]: unknown }

const defaultInputs: Record<string, [string, MarkupUnit, number]> = {
    'Force Nexus': ['101', '%', 10], 'Vibrant Sweat': ['1.6', '/k', .01],
    'Diluted Sweat': ['101', '%', 10], Sweetstuff: ['110', '%', 10], Fruit: ['6', '/k', .01],
    'Mind Essence': ['120', '%', .1], 'Light Mind Essence': ['110', '%', .1], 'Nutrio Bar': ['150', '%', 10],
}

export function defaultRefinedItems(): ItemsState {
    return { map: Object.fromEntries(Object.entries(defaultInputs).map(([name, [value, unit, kValue]]) => [name, { markup: { value, unit }, refined: { kValue } }])) }
}

const names = new Set(['Force Nexus', 'Vibrant Sweat', 'Diluted Sweat', 'Sweetstuff', 'Fruit', 'Mind Essence', 'Light Mind Essence', 'Nutrio Bar'])

/** Apply a validated calculator edit to a fresh backend item snapshot. */
export function updateRefinedMarkup(state: ItemsState | undefined, name: string, value: string, unit: string): ItemsState {
    if (!names.has(name) || !['%', '/k', '+'].includes(unit)) throw new Error('Invalid material or markup unit')
    if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Number(value))) throw new Error('Enter a valid markup')
    const item = state?.map?.[name]
    if (!item?.markup || typeof item.markup.value !== 'string' || item.markup.unit !== unit) throw new Error('Backend markup is unavailable or has changed; refresh and retry')
    return { ...state!, map: { ...state!.map, [name]: { ...item, markup: { ...item.markup, value, unit: unit as MarkupUnit, modified: new Date().toString() } } } }
}
