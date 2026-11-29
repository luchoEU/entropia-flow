import type { StreamStateIn } from '../view/application/state/stream'
import type { RoleFavorites } from '../view/application/state/role'

export const OLD_INVENTORY_CHANGE_ID = 'entropiaflow.hunter-items'
export const INVENTORY_CHANGE_ID = 'entropiaflow.inventory-change'
export const migrateInventoryChangeId = (id: string): string => id === OLD_INVENTORY_CHANGE_ID ? INVENTORY_CHANGE_ID : id

export function migrateInventoryChangeStream(stream: StreamStateIn): boolean {
    let changed = false
    for (const collection of [stream.layouts, stream.trashLayouts]) {
        if (collection?.[OLD_INVENTORY_CHANGE_ID] && !collection[INVENTORY_CHANGE_ID]) {
            collection[INVENTORY_CHANGE_ID] = collection[OLD_INVENTORY_CHANGE_ID]
            delete collection[OLD_INVENTORY_CHANGE_ID]
            changed = true
        }
    }
    if (stream.view?.includes(OLD_INVENTORY_CHANGE_ID)) {
        stream.view = [...new Set(stream.view.map(migrateInventoryChangeId))]
        changed = true
    }
    return changed
}

export function migrateInventoryChangeFavorites(favorites: RoleFavorites): RoleFavorites {
    return Object.fromEntries(Object.entries(favorites).map(([role, ids]) => [role, [...new Set(ids.map(migrateInventoryChangeId))]]))
}
