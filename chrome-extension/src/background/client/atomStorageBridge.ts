import { migrateInventoryChangeStream, migrateInventoryChangeFavorites, migrateInventoryChangeId } from '../../stream/inventoryChangeMigration'
import { markItemActionTiming } from '../../stream/itemActionTiming'
import { SYNC_STORAGE, LOCAL_STORAGE } from '../../chrome/chromeStorageArea'
import { IApiStorage } from './streamDataBuilder'
import { LastRequiredState } from '../../view/application/state/last'
import { ItemsState } from '../../view/application/state/items'
import { StreamStateIn } from '../../view/application/state/stream'
import { RoleFavorites } from '../../view/application/state/role'
import {
  STORAGE_VIEW_LAST,
  STORAGE_VIEW_ITEMS,
  STORAGE_VIEW_STREAM
} from '../../common/const'
import pako from 'pako'
import { refinedInitialMap } from '../../view/application/helpers/items'
import { updateRefinedMarkup } from '../../stream/refinedMarkup'
import { updateHunterInclusion, updateHunterMarkup } from '../../stream/hunterItemActions'
import { compress } from '../../view/application/atoms/compressionUtils'
import { mergeDeep } from '../../common/merge'
import { removeLegacyLayoutSpecifications } from '../../stream/data.convert'
import { createInitialStreamState, upgradeNavigationChooser, removeRetiredBuiltinLayouts } from '../../stream/defaultLayouts'
import { initializeAccountStatusModule, initializeCrafterStatusModule, initializeCurrentInventoryModule, initializeGameLogEventsModule, initializeGameLogStatsModule, initializeGameLogSummaryModule, initializeHunterItemsModule, initializeInventorySettingsModule, initializeLayoutNavigationModule, initializeLayoutVersionsModule, initializeOverlayAppearanceModule, initializeTraderModule, initializeVariablesCatalogModule } from '../../stream/defaultFormulaModules'
import { updateChatTradeNotifications } from '../../stream/chatTradeNotifications'
import { TraderItemAction, updateTraderPreference, updateTraderItem } from '../../stream/traderItemActions'
import { loadCrafterState, saveCrafterAction, updateCrafterItem, loadCrafterMaterial, refreshCrafterRecipeItems, CrafterAction, CrafterRecipeQueue, fetchCrafterRecipe, storeCrafterRecipe, parseCrafterQueueAction, selectMissingCrafterRecipes, withCrafterBlueprintLock } from '../../stream/crafterStorage'
import { TRADER_FAVORITES_KEY, TRADER_OPTIONS_KEY, TRADER_HIDDEN_KEY, defaultTraderOptions, defaultTraderHidden, changeTraderFavorite } from '../../stream/traderFavorites'

/**
 * Atom Storage Bridge
 *
 * Provides IApiStorage interface for background services while state is managed by Jotai atoms.
 * This bridge reads from the same chrome.storage keys that atoms use, ensuring consistency.
 *
 * NOTE: View layer should NEVER import this - use Jotai atoms directly.
 * This is ONLY for background worker communication.
 *
 * Architecture:
 * - Atoms persist to chrome.storage using storage keys (e.g., STORAGE_VIEW_LAST)
 * - Bridge reads from the same keys that atoms write to
 * - No duplication - atoms are the source of truth
 * - Background worker gets read-only access to atom-managed state
 */
class AtomStorageBridge implements IApiStorage {
  readonly traderSourceMode = 'extension' as const
  private markupWrites: Promise<void> = Promise.resolve()
  async loadMiningSession(): Promise<import('../../stream/miningSession').MiningSession | undefined> { return LOCAL_STORAGE.get('mining-session') }
  async saveMiningSession(state: import('../../stream/miningSession').MiningSession): Promise<void> { await LOCAL_STORAGE.set('mining-session', state) }
  async loadCraftingSession(): Promise<import('../../stream/craftingSession').CraftingSessionState | undefined> { return LOCAL_STORAGE.get('crafting-session') }
  async saveCraftingSession(state: import('../../stream/craftingSession').CraftingSessionState): Promise<void> { await LOCAL_STORAGE.set('crafting-session', state) }
  private readonly recipes = new CrafterRecipeQueue(async (name, isManual) => {
    if (!isManual()) {
      const blueprints = await withCrafterBlueprintLock(() => LOCAL_STORAGE.get('craft-blueprints')) ?? {}
      if (!isManual() && !selectMissingCrafterRecipes(blueprints, [name]).length) return
    }
    const result = await fetchCrafterRecipe(name)
    const write = this.markupWrites.then(() => withCrafterBlueprintLock(() => storeCrafterRecipe(LOCAL_STORAGE, name, result)))
    this.markupWrites = write.catch(() => {})
    await write
  })

  async loadTradeNotifications() { return (await LOCAL_STORAGE.get('jotai-v1-trade'))?.notifications ?? [] }

  async loadCrafterMaterial(name: string, kind: 'item' | 'rawMaterials' | 'usage'): Promise<void> {
    const result = await loadCrafterMaterial(await this.loadItems(), name, kind)
    const write = this.markupWrites.then(async () => {
      const cache = await LOCAL_STORAGE.get(STORAGE_VIEW_ITEMS)
      const item = cache?.map?.[name] ?? {}
      const fetched = result.state.map[name].web?.[kind]
      const value = result.failed && item.web?.[kind]?.data ? { ...fetched, data: item.web[kind].data } : fetched
      await LOCAL_STORAGE.set(STORAGE_VIEW_ITEMS, { ...cache, map: { ...cache?.map, [name]: { ...item, web: { ...item.web, [kind]: value } } } })
      if (result.failed) throw new Error('Material data unavailable. Retry.')
    })
    this.markupWrites = write.catch(() => {})
    return write
  }

  async saveCrafterItemAction(action: CrafterAction & { unit?: string }): Promise<void> {
    const write = this.markupWrites.then(async () => {
      const previous = await SYNC_STORAGE.get(STORAGE_VIEW_ITEMS)
      const current = this._uncompress(previous) ?? { map: JSON.parse(JSON.stringify(refinedInitialMap)) }
      const next = updateCrafterItem(current, action)
      const cached = await LOCAL_STORAGE.get(STORAGE_VIEW_ITEMS)
      await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, compress(next))
      try { await LOCAL_STORAGE.set(STORAGE_VIEW_ITEMS, { ...cached, map: { ...cached?.map, [action.name]: { ...cached?.map?.[action.name], ...next.map[action.name], web: cached?.map?.[action.name]?.web } } }) }
      catch (error) { await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, previous); throw error }
    })
    this.markupWrites = write.catch(() => {})
    return write
  }

  async saveCrafterAction(action: CrafterAction): Promise<void> {
    if (action.type === 'crafter-queue-set') {
      const { owner, names } = parseCrafterQueueAction(action)
      const write = this.markupWrites.then(async () => {
        const blueprints = await LOCAL_STORAGE.get('craft-blueprints')
        if (blueprints === undefined && names.length) throw new Error('Open the extension to make your Crafter data available, then retry.')
        this.recipes.reconcile(blueprints ?? {})
        this.recipes.replace(owner, selectMissingCrafterRecipes(blueprints ?? {}, names))
      })
      this.markupWrites = write.catch(() => {})
      return write
    }
    if (action.type === 'crafter-recipe-load' || action.type === 'crafter-recipe-ensure') {
      const name = typeof action.name === 'string' ? action.name.trim() : ''
      if (!name) throw new Error('Blueprint name is required.')
      const blueprints = await LOCAL_STORAGE.get('craft-blueprints')
      if (blueprints === undefined) throw new Error('Open the extension to make your Crafter data available, then retry.')
      const existing = blueprints[name]?.web?.blueprint
      if (action.type === 'crafter-recipe-ensure' && (existing?.data || existing?.errors || existing?.loading)) return
      await this.recipes.load(name)
      if (action.type === 'crafter-recipe-load') {
        const refreshed = await LOCAL_STORAGE.get('craft-blueprints')
        await refreshCrafterRecipeItems(refreshed?.[name], item => this.loadCrafterMaterial(item, 'item'))
      }
      return
    }
    const write = this.markupWrites.then(() => {
      const operation = async () => {
      if (action.type !== 'crafter-catalog-refresh') {
        const blueprints = await LOCAL_STORAGE.get('craft-blueprints')
        const favorites = action.type === 'crafter-favorite' || action.type === 'crafter-unfavorite' ? await LOCAL_STORAGE.get('craft-stared') : true
        if (blueprints === undefined || favorites === undefined) throw new Error('Open the extension to make your Crafter data available, then retry.')
      }
      await saveCrafterAction(LOCAL_STORAGE, action)
      }
      return action.type === 'crafter-catalog-refresh' ? operation() : withCrafterBlueprintLock(operation)
    })
    this.markupWrites = write.catch(() => {})
    return write
  }

  async loadCrafterState(): Promise<(NonNullable<Awaited<ReturnType<typeof loadCrafterState>>> & { recipeLoads?: Record<string, 'queued' | 'loading' | 'failed'> }) | undefined> {
    const state = await loadCrafterState(LOCAL_STORAGE)
    if (state) this.recipes.reconcile(state.blueprints)
    const recipeLoads = this.recipes.snapshot()
    return Object.keys(recipeLoads).length ? { ...(state ?? { catalog: [], refreshedAt: undefined, catalogError: undefined, blueprints: {}, favorites: [] }), recipeLoads } : state
  }
  setCrafterQueueChanged(callback: () => void): void { this.recipes.onChange(callback) }

  async loadTraderState() {
    const [favorites, options, hidden] = await Promise.all([LOCAL_STORAGE.get(TRADER_FAVORITES_KEY), LOCAL_STORAGE.get(TRADER_OPTIONS_KEY), LOCAL_STORAGE.get(TRADER_HIDDEN_KEY)])
    if (!favorites || !Array.isArray(favorites.name)) return undefined
    return { favorites: favorites.name, options: options ?? defaultTraderOptions, hidden: hidden ?? defaultTraderHidden }
  }

  async saveTraderFavorite(name: string, favorite: boolean): Promise<void> {
    const write = this.markupWrites.then(async () => {
      const current = await LOCAL_STORAGE.get(TRADER_FAVORITES_KEY)
      if (!current) throw new Error('Open the Trader dashboard to make favorites available')
      await LOCAL_STORAGE.set(TRADER_FAVORITES_KEY, changeTraderFavorite(current, name, favorite))
    })
    this.markupWrites = write.catch(() => {})
    return write
  }

  async saveTraderAction(action: TraderItemAction): Promise<void> {
    const write = this.markupWrites.then(async () => {
      if (action.type === 'trader-chat-add' || action.type === 'trader-chat-remove') {
        const current = await LOCAL_STORAGE.get('jotai-v1-trade')
        await LOCAL_STORAGE.set('jotai-v1-trade', updateChatTradeNotifications(current, { type: action.type === 'trader-chat-add' ? 'add' : 'remove', value: action.value ?? '' }))
        return
      }
      if (action.type === 'trader-refresh') return
      markItemActionTiming(action.timing, 'save-start')
      if (action.type === 'trader-reserve' || action.type === 'trader-notes') {
        const previous = await SYNC_STORAGE.get(STORAGE_VIEW_ITEMS)
        const current = this._uncompress(previous) ?? { map: JSON.parse(JSON.stringify(refinedInitialMap)) }
        const next = updateTraderItem(current, action)
        const cached = await LOCAL_STORAGE.get(STORAGE_VIEW_ITEMS)
        const name = action.name!
        await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, compress(next))
        try {
          await LOCAL_STORAGE.set(STORAGE_VIEW_ITEMS, { ...cached, map: { ...cached?.map, [name]: { ...cached?.map?.[name], ...next.map[name], web: cached?.map?.[name]?.web } } })
        } catch (error) { await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, previous); throw error }
      } else {
        const options = await LOCAL_STORAGE.get(TRADER_OPTIONS_KEY)
        const hidden = await LOCAL_STORAGE.get(TRADER_HIDDEN_KEY)
        const next = updateTraderPreference(action, options, hidden)
        await LOCAL_STORAGE.set(next.key === 'options' ? TRADER_OPTIONS_KEY : TRADER_HIDDEN_KEY, next.value)
      }
      markItemActionTiming(action.timing, 'save-end')
    })
    this.markupWrites = write.catch(() => {})
    return write
  }

  async saveRefinedMarkup(name: string, value: string, unit: string): Promise<void> {
    const write = this.markupWrites.then(async () => {
      const previous = await SYNC_STORAGE.get(STORAGE_VIEW_ITEMS)
      const next = updateRefinedMarkup(this._uncompress(previous) ?? { map: JSON.parse(JSON.stringify(refinedInitialMap)) }, name, value, unit)
      const cached = await LOCAL_STORAGE.get(STORAGE_VIEW_ITEMS)
      const item = next.map[name]
      await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, compress(next))
      try {
        await LOCAL_STORAGE.set(STORAGE_VIEW_ITEMS, { ...cached, map: { ...cached?.map, [name]: { ...cached?.map?.[name], ...item, web: cached?.map?.[name]?.web } } })
      } catch (error) {
        await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, previous)
        throw error
      }
    })
    this.markupWrites = write.catch(() => {})
    return write
  }
  async saveHunterSessionLast(last: LastRequiredState): Promise<void> {
    const { c: _computed, ...persisted } = last
    await SYNC_STORAGE.set(STORAGE_VIEW_LAST, persisted)
  }

  async saveHunterInclusion(name: string, included: boolean): Promise<void> {
    const write = this.markupWrites.then(async () => {
      const current = await SYNC_STORAGE.get(STORAGE_VIEW_LAST) ?? {}
      await SYNC_STORAGE.set(STORAGE_VIEW_LAST, updateHunterInclusion(current, name, included))
    })
    this.markupWrites = write.catch(() => {})
    return write
  }

  async saveHunterMarkup(name: string, value: string, unit: string): Promise<void> {
    const write = this.markupWrites.then(async () => {
      const previous = await SYNC_STORAGE.get(STORAGE_VIEW_ITEMS)
      const current = this._uncompress(previous) ?? { map: JSON.parse(JSON.stringify(refinedInitialMap)) }
      const next = updateHunterMarkup(current, name, value, unit)
      const cached = await LOCAL_STORAGE.get(STORAGE_VIEW_ITEMS)
      await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, compress(next))
      try {
        await LOCAL_STORAGE.set(STORAGE_VIEW_ITEMS, { ...cached, map: { ...cached?.map, [name]: { ...cached?.map?.[name], ...next.map[name], web: cached?.map?.[name]?.web } } })
      } catch (error) {
        await SYNC_STORAGE.set(STORAGE_VIEW_ITEMS, previous)
        throw error
      }
    })
    this.markupWrites = write.catch(() => {})
    return write
  }
  async loadLast(): Promise<LastRequiredState> {
    const persisted = await SYNC_STORAGE.get(STORAGE_VIEW_LAST)

    // Return the persisted state with a default computed state
    // This handles the case where no data has been saved yet
    return {
      expanded: persisted?.expanded ?? false,
      sortType: persisted?.sortType ?? 0,
      showMarkup: persisted?.showMarkup ?? false,
      showActions: persisted?.showActions ?? false,
      blacklist: persisted?.blacklist ?? [],
      permanentBlacklist: persisted?.permanentBlacklist ?? [],
      peds: persisted?.peds ?? [],
      notificationsDone: persisted?.notificationsDone ?? [],
      c: {
        anyInventory: false,
        date: 0
      }
    } as LastRequiredState
  }

  async loadItems(): Promise<ItemsState> {
    const [compressedState, cache] = await Promise.all([SYNC_STORAGE.get(STORAGE_VIEW_ITEMS), LOCAL_STORAGE.get(STORAGE_VIEW_ITEMS)])
    const main = this._uncompress(compressedState)
    const webCache = Object.fromEntries(Object.entries(cache?.map ?? {}).map(([name, item]: [string, any]) => [name, { web: item?.web }]))
    return { ...main, map: mergeDeep(refinedInitialMap, webCache, main?.map ?? {}) }
  }

  async loadStream(): Promise<StreamStateIn> {
    const stream = await LOCAL_STORAGE.get(STORAGE_VIEW_STREAM)
    if (stream) {
      let changed = removeLegacyLayoutSpecifications(stream)
      changed = migrateInventoryChangeStream(stream) || changed
      changed = upgradeNavigationChooser(stream.layouts?.['entropiaflow.chooser']) || changed
      changed = initializeTraderModule(stream) || changed
      changed = initializeAccountStatusModule(stream) || changed
      changed = initializeCurrentInventoryModule(stream) || changed
      changed = initializeInventorySettingsModule(stream) || changed
      changed = initializeGameLogEventsModule(stream) || changed
      changed = initializeGameLogStatsModule(stream) || changed
      changed = initializeGameLogSummaryModule(stream) || changed
      changed = initializeLayoutNavigationModule(stream) || changed
      changed = initializeOverlayAppearanceModule(stream) || changed
      changed = initializeLayoutVersionsModule(stream) || changed
      changed = initializeHunterItemsModule(stream) || changed
      changed = initializeVariablesCatalogModule(stream) || changed
      changed = initializeCrafterStatusModule(stream) || changed
      changed = removeRetiredBuiltinLayouts(stream) || changed
      for (const [id, builtin] of Object.entries(createInitialStreamState().layouts)) {
        const saved = stream.layouts?.[id]
        if (saved?.readonly) stream.layouts[id] = { ...saved, name: builtin.name, author: builtin.author }
      }
      for (const id of ['entropiaflow.loot', 'entropiaflow.skills', 'entropiaflow.globals', 'entropiaflow.inventory', 'entropiaflow.variables', 'entropiaflow.crafter', 'entropiaflow.default', 'entropiaflow.backgrounds', 'entropiaflow.hunt', 'entropiaflow.mining', 'entropiaflow.inventory-change', 'entropiaflow.trader-auction', 'entropiaflow.trader-owned-items', 'entropiaflow.chat-trade', 'entropiaflow.received-damage']) {
      if (!stream.layouts?.[id] && !stream.trashLayouts?.[id]) {
        stream.layouts = { ...stream.layouts, [id]: createInitialStreamState().layouts[id] }
        changed = true
      }
      if (stream.layouts?.[id]?.readonly) {
        const builtin = createInitialStreamState().layouts[id]
        stream.layouts[id] = { ...stream.layouts[id], name: builtin.name, author: builtin.author, htmlTemplate: builtin.htmlTemplate, cssTemplate: builtin.cssTemplate, formulaJavaScript: builtin.formulaJavaScript, dependencies: builtin.dependencies, builtinDataSources: builtin.builtinDataSources, resizeMode: builtin.resizeMode, ...(['entropiaflow.mining', 'entropiaflow.inventory-change'].includes(id) ? { roles: builtin.roles, description: builtin.description, images: builtin.images, layoutSpecification: builtin.layoutSpecification } : {}) }
      }
      }
      if (changed) await LOCAL_STORAGE.set(STORAGE_VIEW_STREAM, stream)
    }
    return stream
  }

  private static FAVORITES_KEY = 'jotai-v1-favorites'

  async loadFavorites(): Promise<RoleFavorites> {
    return migrateInventoryChangeFavorites(await LOCAL_STORAGE.get(AtomStorageBridge.FAVORITES_KEY) ?? {})
  }

  async saveFavorites(favorites: RoleFavorites): Promise<void> {
    await LOCAL_STORAGE.set(AtomStorageBridge.FAVORITES_KEY, favorites)
  }

  async saveOverlay(id: string, overlay: import('../../stream/data').OverlayInstance): Promise<void> {
    const stream = await LOCAL_STORAGE.get(STORAGE_VIEW_STREAM)
    if (!stream?.layouts?.[overlay.definitionId]) throw new Error('Overlay definition is unavailable')
    await LOCAL_STORAGE.set(`overlay-instance:${id}`, overlay)
  }

  async loadOverlay(id: string): Promise<import('../../stream/data').OverlayInstance | undefined> {
    const overlay = await LOCAL_STORAGE.get(`overlay-instance:${id}`)
    return overlay ? { ...overlay, definitionId: migrateInventoryChangeId(overlay.definitionId) } : overlay
  }

  /**
   * Decompresses items data that was compressed with pako deflate
   * This mirrors the compression logic in itemsStorage.ts
   */
  private _uncompress(compressed: any): any {
    if (!compressed) return compressed
    const compressedData = Buffer.from(compressed, 'base64')
    const uncompressed = pako.inflate(compressedData, { to: 'string' })
    return JSON.parse(uncompressed)
  }
}

export default new AtomStorageBridge()
