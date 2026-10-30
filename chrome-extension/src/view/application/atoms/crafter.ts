import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { ViewBlueprintList } from '../../../common/state'
import { buildCrafterRows, CrafterFilters } from '../helpers/crafter'
import { inventoryListAtom } from './history'
import { rawInventoryItemsAtom } from './inventory'
import { craftWebDataAtom, staredAtom } from './craft'
import messages from '../../services/api/messages'

export const crafterPreferencesAtom = atomWithStorage<Pick<CrafterFilters, 'scope' | 'sort' | 'ascending'>>('crafter-preferences', { scope: 'mine', sort: 'name', ascending: true })
export const crafterQueryAtom = atom('')
export const crafterFavoritesOnlyAtom = atom(false)
export const crafterScrollAtom = atom(0)
export const crafterCatalogStatusAtom = atom<{ loading: boolean; error?: string; attempted: boolean }>({ loading: false, attempted: false })
export const crafterInventoryKnownAtom = atom(get => get(inventoryListAtom).some(inv => inv.itemlist !== undefined))
export const crafterRowsAtom = atom(get => buildCrafterRows(
    get(craftWebDataAtom)?.simpleBlueprintList ?? [],
    get(rawInventoryItemsAtom).map(item => item.data),
    get(crafterInventoryKnownAtom),
    get(staredAtom).list,
    { ...get(crafterPreferencesAtom), query: get(crafterQueryAtom), favoritesOnly: get(crafterFavoritesOnlyAtom) }
))

export const receiveCrafterCatalogAtom = atom(null, (get, set, response: ViewBlueprintList) => {
    if (response.loading) {
        set(crafterCatalogStatusAtom, { loading: true, attempted: true })
        return
    }
    const validList = response.blueprints?.filter(name => typeof name === 'string' && name.trim())
    if (validList?.length) {
        set(craftWebDataAtom, { simpleBlueprintList: [...new Set(validList)], refreshedAt: response.refreshedAt ?? Date.now() })
        set(crafterCatalogStatusAtom, { loading: false, attempted: true })
    } else {
        set(crafterCatalogStatusAtom, { loading: false, attempted: true, error: response.error ?? 'Blueprint catalog unavailable. Please retry.' })
    }
})

export const requestCrafterCatalogAtom = atom(null, async (get, set) => {
    if (get(crafterCatalogStatusAtom).loading) return
    set(crafterCatalogStatusAtom, { loading: true, attempted: true })
    if (!await messages.requestBlueprintList() && get(crafterCatalogStatusAtom).loading) {
        set(crafterCatalogStatusAtom, { loading: false, attempted: true, error: 'Background connection unavailable. Please retry.' })
    }
})
