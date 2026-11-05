import type { ItemActionTiming } from './itemActionTiming'
import { defaultTraderHidden, defaultTraderOptions } from './traderFavorites'

export type TraderItemAction = { type: string, name?: string, value?: string, timing?: ItemActionTiming }

/** Validate and apply a single shared Trader preference mutation. */
export function updateTraderPreference(action: TraderItemAction, options: any, hidden: any): { key: 'options' | 'hidden', value: any } {
    const currentOptions = { ...defaultTraderOptions, ...options }
    const currentHidden = { ...defaultTraderHidden, ...hidden }
    const boolean = () => {
        if (action.value !== 'true' && action.value !== 'false') throw new Error('Invalid Trader option value')
        return action.value === 'true'
    }
    switch (action.type) {
        case 'trader-option':
            if (!['reserve', 'auction', 'aggregateRefined'].includes(action.name ?? '')) throw new Error('Invalid Trader option')
            return { key: 'options', value: { ...currentOptions, [action.name!]: boolean() } }
        case 'trader-hide-name': {
            if (typeof action.name !== 'string' || !action.name.trim() || !Array.isArray(currentHidden.name)) throw new Error('Invalid item name')
            const names = currentHidden.name.filter((name: string) => name !== action.name)
            if (boolean()) names.push(action.name)
            return { key: 'hidden', value: { ...currentHidden, name: names } }
        }
        case 'trader-show-hidden': return { key: 'hidden', value: { ...currentHidden, show: boolean() } }
        case 'trader-unhide-all': return { key: 'hidden', value: { ...defaultTraderHidden, name: [], container: [] } }
        default: throw new Error('Invalid Trader preference action')
    }
}

/** Update the persisted item without discarding its other metadata. */
export function updateTraderItem<T extends { map: Record<string, any> }>(state: T, action: TraderItemAction): T {
    if (typeof action.name !== 'string' || !action.name.trim() || typeof action.value !== 'string') throw new Error('Invalid item change')
    if (action.type !== 'trader-reserve' && action.type !== 'trader-notes') throw new Error('Invalid Trader item action')
    if (action.type === 'trader-reserve' && action.value !== '' && (!Number.isFinite(Number(action.value)) || Number(action.value) < 0)) throw new Error('Reserve must be a non-negative number')
    const name = action.name
    const field = action.type === 'trader-reserve' ? 'reserveAmount' : 'notes'
    return { ...state, map: { ...state.map, [name]: { ...state.map[name], [field]: action.value } } }
}
