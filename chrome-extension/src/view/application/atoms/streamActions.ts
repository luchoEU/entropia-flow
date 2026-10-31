import { atom } from 'jotai'
import { STORAGE_VIEW_ITEMS, STORAGE_VIEW_LAST } from '../../../common/const'
import { LOCAL_STORAGE, SYNC_STORAGE } from '../../../chrome/chromeStorageArea'
import { cleanForSaveCache, cleanForSaveMain } from '../helpers/items'
import { ItemsMap, MarkupUnit } from '../state/items'
import { compress } from './compressionUtils'
import { itemsMapAtom } from './items'
import { lastPersistedAtom, HunterSessionSnapshot } from './last'
import { currentGameLogDataAtom } from './gameLog'
import { streamRenderDataAtom } from './stream'
import messages from '../../services/api/messages'
import { Inventory } from '../../../common/state'

export type StreamAction =
    | { type: 'include', name: string }
    | { type: 'exclude', name: string }
    | { type: 'markup', name: string, value: string, unit: MarkupUnit }
    | { type: 'reset' }
    | { type: 'undo', snapshot: HunterSessionSnapshot }
export type StreamActionResult = { ok: true, snapshot?: HunterSessionSnapshot } | { ok: false, error: string }

async function persistItemsMap(next: ItemsMap, previous: ItemsMap): Promise<void> {
    await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, compress(cleanForSaveMain({ map: next })))
    try {
        await LOCAL_STORAGE.set(STORAGE_VIEW_ITEMS, cleanForSaveCache({ map: next }))
    } catch (error) {
        await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, compress(cleanForSaveMain({ map: previous })))
        throw error
    }
}

/** Persist domain changes before publishing them to the view. */
export const streamActionAtom = atom(null, async (get, set, action: StreamAction): Promise<StreamActionResult> => {
    try {
        if (action.type === 'reset' || action.type === 'undo') {
            const common = get(streamRenderDataAtom).commonData
            const history = common.inventoryHistory as unknown as Inventory[]
            const baseline = common.inventorySessionBoundary
            const latest = Array.isArray(history) ? [...history].reverse().find(entry => entry.log === undefined && Array.isArray(entry.itemlist)) : undefined
            if (!latest || typeof baseline !== 'number') throw new Error('Inventory session data is unavailable')
            const previousItems = get(itemsMapAtom)
            const before: HunterSessionSnapshot = { persisted: get(lastPersistedAtom), gameLog: get(currentGameLogDataAtom), lastTimestamp: baseline,
                markups: Object.fromEntries(Object.entries(previousItems).map(([name, item]) => [name, { ...item.markup }])) }
            const target = action.type === 'undo' ? action.snapshot : undefined
            let changedMarkups = false
            try {
                await messages.requestSetLastConfirmed(action.type === 'reset', target?.lastTimestamp ?? latest.meta.date)
                if (target) await messages.restoreGameLogConfirmed(target.gameLog)
                if (target?.markups) {
                    const names = new Set([...Object.keys(previousItems), ...Object.keys(target.markups)])
                    const restored: ItemsMap = Object.fromEntries(Array.from(names, name => [name, {
                        ...(previousItems[name] ?? {}), markup: { ...(target.markups![name] ?? {}) }
                    }]))
                    await persistItemsMap(restored, previousItems)
                    await set(itemsMapAtom, restored)
                    changedMarkups = true
                }
                const next = target?.persisted ?? { ...before.persisted, expanded: false, peds: [], notificationsDone: [] }
                await SYNC_STORAGE.set(STORAGE_VIEW_LAST, next)
                await set(lastPersistedAtom, next)
            } catch (error) {
                // A failed sequence may already have changed the background; restore
                // the prior boundary and log before reporting failure when possible.
                try {
                    if (changedMarkups) {
                        await persistItemsMap(previousItems, get(itemsMapAtom))
                        await set(itemsMapAtom, previousItems)
                    }
                    await messages.requestSetLastConfirmed(false, before.lastTimestamp)
                    await messages.restoreGameLogConfirmed(before.gameLog)
                } catch (rollbackError) {
                    throw new Error(`${error instanceof Error ? error.message : String(error)}; could not restore the previous session: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`)
                }
                throw error
            }
            return { ok: true, ...(action.type === 'reset' ? { snapshot: before } : {}) }
        }
        if (!action.name.trim()) throw new Error('An item name is required')
        if (action.type === 'include' || action.type === 'exclude') {
            const current = get(lastPersistedAtom)
            if (action.type === 'include' && current.permanentBlacklist?.includes(action.name)) throw new Error('This item is permanently excluded; remove its permanent exclusion first')
            const blacklist = current.blacklist.filter(name => name !== action.name)
            if (action.type === 'exclude') blacklist.push(action.name)
            const next = { ...current, blacklist }
            await SYNC_STORAGE.set(STORAGE_VIEW_LAST, next)
            await set(lastPersistedAtom, next)
        } else {
            if (!['%', '+', '/k'].includes(action.unit)) throw new Error('Invalid markup unit')
            if (action.value !== '' && !Number.isFinite(Number(action.value))) throw new Error('Markup must be a number')
            const previous = get(itemsMapAtom)
            const item = previous[action.name] ?? { markup: {} }
            const next = { ...previous, [action.name]: { ...item, markup: { ...item.markup,
                value: action.value || undefined, unit: action.unit, modified: new Date().toString() } } }
            await persistItemsMap(next, previous)
            await set(itemsMapAtom, next)
        }
        return { ok: true }
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
})
