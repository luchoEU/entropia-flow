export const TRADER_FAVORITES_KEY = 'jotai-v1-inventory-availableCriteria'
export const TRADER_OPTIONS_KEY = 'jotai-v1-inventory-filterOptions'
export const TRADER_HIDDEN_KEY = 'jotai-v1-inventory-hideCriteria'

export function changeTraderFavorite(current: { name: string[] }, name: string, favorite: boolean): { name: string[] } {
    if (typeof name !== 'string' || !name.trim() || !Array.isArray(current?.name) || current.name.some(value => typeof value !== 'string')) throw new Error('Invalid item favorite')
    return { ...current, name: favorite ? [...new Set([...current.name, name])] : current.name.filter(value => value !== name) }
}

export const defaultTraderOptions = { reserve: false, auction: false, aggregateRefined: false }
export const defaultTraderHidden = { show: false, name: [] as string[], container: [] as string[], value: -1 }

/** Neutralino storage keys are limited to 50 characters. */
export function itemActionResultKey(requestId: string): string { return `item-action-${requestId}` }

/** Extract native and ordinary error messages without displaying object representations. */
export function itemActionError(error: unknown): string {
    if (typeof error === 'string' && error.trim()) return error
    if (error && typeof error === 'object') {
        const value = error as { message?: unknown; code?: unknown }
        if (typeof value.message === 'string' && value.message.trim()) return value.message
        if (typeof value.code === 'string' && value.code.trim()) return value.code
    }
    return 'The item change could not be completed.'
}
