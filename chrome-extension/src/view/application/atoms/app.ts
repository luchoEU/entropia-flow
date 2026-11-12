import { updateCrafterItem } from '../../../stream/crafterStorage'
import { LOCAL_STORAGE } from '../../../chrome/chromeStorageArea'
import { STORAGE_VIEW_ITEMS } from '../../../common/const'
import { updateTraderItem } from '../../../stream/traderItemActions'
import { atom } from 'jotai'
import { advanceCrafterSessionsAtom } from './crafterDetail'
import { receiveCrafterCatalogAtom } from './crafter'
import { initializeCraftStateAtom } from './craft'
import { statusAtom } from './status'
import { inventoryListAtom } from './history'
import { lastTimestampAtom, initializeLastAtom, lastPersistedAtom } from './last'
import { updateHunterInclusion, updateHunterMarkup } from '../../../stream/hunterItemActions'
import { rawInventoryItemsAtom } from './inventory'
import { initializeItemsAtom, itemsMapAtom } from './items'
import messagesApi from '../../services/api/messages'
import { ViewState, ViewDispatch, ViewNotification, ItemData } from '../../../common/state'
import { ItemOwned } from '../state/inventory'
import { setConnectionStatusAtom, restoreConnectionWebSocketAtom } from './connection'
import { processGameLogAtom } from './gameLog'
import { setStreamVariablesAtom, setStreamDataAtom, setStreamLayoutsAtom, initializeStreamAtom } from './stream'
import { createNewSessionAtom } from './activity'
import { initializeRefinedAtom } from './refined'
import { setRoleAtom } from './role'
import { Role } from '../state/role'
import { awaitDefinitionReset } from '../../services/awaitDefinitionReset'

export const appLoadingAtom = atom(false)
export const appInitializedAtom = atom(false)
export const appInitializationErrorAtom = atom<string>('')

/**
 * Initialize all application state atoms.
 * This replaces the Redux initialization that was previously in App.tsx
 */
export const initializeAppAtom = atom(
  null,
  async (get, set) => {
    set(appLoadingAtom, true)

    try {
      await awaitDefinitionReset()
      // Initialize message client to connect to background worker
      // This establishes the connection and starts receiving ViewState updates
      let resolveInit: () => void
      const initPromise = new Promise<void>(resolve => {
        resolveInit = resolve
      })

      messagesApi.initMessageClient(
        // Refresh view handler - receives ViewState from background worker
        async (m: ViewState) => {
          // Update status
          if (m.status) {
            set(statusAtom, m.status as any)
          }
          // Update inventory history list and extract current items
          if (m.list) {
            m.list.reverse() // newer first
            set(inventoryListAtom, m.list)

            // Extract current inventory items from the latest inventory
            // The first item in the list is the most recent (after reverse)
            const currentInventory = m.list.find(inventory => inventory.itemlist !== undefined)
            if (currentInventory?.itemlist) {
              // Convert ItemData[] to ItemOwned[] format for rawInventoryItemsAtom
              const itemsOwned: ItemOwned[] = currentInventory.itemlist.map((item: ItemData) => ({
                data: item,
                c: {
                  hidden: {
                    name: false,
                    container: false,
                    value: false,
                    any: false
                  }
                }
              }))
              set(rawInventoryItemsAtom, itemsOwned)
            }
          }
          set(advanceCrafterSessionsAtom)
          // Update last inventory timestamp
          if (m.last !== undefined) {
            set(lastTimestampAtom, m.last)
          }
          // Update client connection status from background worker
          if (m.clientState) {
            set(setConnectionStatusAtom, m.clientState.message)
          }
          // Restore WebSocket URL from background (survives extension reload)
          if (m.webSocketUrl) {
            set(restoreConnectionWebSocketAtom, m.webSocketUrl)
          }
          // Update game log data from background worker
          if (m.gameLog) {
            await set(processGameLogAtom, m.gameLog)
          }
          // Update stream variables from background worker
          if (m.streamVariables) {
            set(setStreamVariablesAtom, m.streamVariables)
          }
          // Update stream render data from background worker
          if (m.streamData) {
            set(setStreamDataAtom, m.streamData)
          }
          if (m.streamLayouts) {
            set(setStreamLayoutsAtom, m.streamLayouts)
          }
          // Signal initialization complete
          resolveInit()
        },
        // Action view handler
        async (m: ViewDispatch) => {
          if (m.action?.startsWith('hunter-item-action:')) {
            const action = JSON.parse(m.action.slice('hunter-item-action:'.length))
            if (action.type === 'markup' || action.type === 'crafter-markup') {
              const items = get(itemsMapAtom)
              set(itemsMapAtom, updateHunterMarkup({ map: items }, action.name, action.value, action.unit).map as typeof items)
            } else if (action.type === 'crafter-item-override' || action.type === 'crafter-item-reset') {
              const items = get(itemsMapAtom)
              set(itemsMapAtom, updateCrafterItem({ map: items }, action).map as typeof items)
            } else if (action.type === 'crafter-material-load') {
              const cache = await LOCAL_STORAGE.get(STORAGE_VIEW_ITEMS)
              const web = cache?.map?.[action.name]?.web
              if (web) { const items = get(itemsMapAtom); set(itemsMapAtom, { ...items, [action.name]: { ...items[action.name], markup: items[action.name]?.markup ?? {}, web } }) }
            } else if (action.type === 'trader-reserve' || action.type === 'trader-notes') {
              const items = get(itemsMapAtom)
              set(itemsMapAtom, updateTraderItem({ map: items }, action).map as typeof items)
            } else if (action.type === 'include' || action.type === 'exclude') {
              set(lastPersistedAtom, updateHunterInclusion(get(lastPersistedAtom), action.name, action.type === 'include'))
            }
          }
          if (m.action?.startsWith('refined-markup:')) {
            const { name, value, unit } = JSON.parse(m.action.slice('refined-markup:'.length))
            const items = get(itemsMapAtom)
            if (items[name]) set(itemsMapAtom, { ...items, [name]: { ...items[name], markup: { ...items[name].markup, value, unit } } })
          }
          if (m.action === 'flowSetLast') {
            await set(createNewSessionAtom)
          }
        },
        // Notification handler
        async (m: ViewNotification) => {
          if (m.notificationId && m.notificationId.startsWith('entropiaFlowTrading')) {
            set(setRoleAtom, Role.ADVANCED)
            setTimeout(() => {
              window.location.hash = '#/trade'
            }, 100)
          }
        },
        // Blueprint list handler
        async (m) => {
          set(receiveCrafterCatalogAtom, m)
        }
      )
      // Initialize craft state (blueprints, etc.)
      await set(initializeCraftStateAtom)

      // Initialize last state from storage
      await set(initializeLastAtom)

      // Initialize items from storage and sync atom value
      await set(initializeItemsAtom)

      // Initialize refined state from storage
      await set(initializeRefinedAtom)

      // Initialize stream state from storage
      await set(initializeStreamAtom)

      set(appInitializedAtom, true)
    } catch (error) {
      console.error('Failed to initialize app atoms:', error)
      set(appInitializationErrorAtom, error instanceof Error ? error.message : String(error))
    } finally {
      set(appLoadingAtom, false)
    }
  }
)
