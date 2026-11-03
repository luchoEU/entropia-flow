export const TRADER_FAVORITES_KEY = 'jotai-v1-inventory-availableCriteria'
export const TRADER_OPTIONS_KEY = 'jotai-v1-inventory-filterOptions'
export const TRADER_HIDDEN_KEY = 'jotai-v1-inventory-hideCriteria'

export function changeTraderFavorite(current: { name: string[] }, name: string, favorite: boolean): { name: string[] } {
    if (typeof name !== 'string' || !name.trim() || !Array.isArray(current?.name) || current.name.some(value => typeof value !== 'string')) throw new Error('Invalid item favorite')
    return { ...current, name: favorite ? [...new Set([...current.name, name])] : current.name.filter(value => value !== name) }
}

export const defaultTraderOptions = { reserve: false, auction: false, aggregateRefined: false }
export const defaultTraderHidden = { show: false, name: [] as string[], container: [] as string[], value: -1 }
