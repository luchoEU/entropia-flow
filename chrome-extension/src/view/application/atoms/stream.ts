import { migrateInventoryChangeStream } from '../../../stream/inventoryChangeMigration'
import { atom } from 'jotai'
import { atomWithStorage } from 'jotai/utils'
import { StreamStateIn, StreamStateOut } from '../state/stream'
import messages from '../../services/api/messages'
import { StreamRenderData, StreamSavedLayoutSet, StreamStateVariablesSet, StreamExportLayout, StreamSavedLayout, StreamUserImageVariable, usesCommonVariables } from '../../../stream/data'
import { definitionOnly, exportToSavedLayout, removeLegacyLayoutSpecifications } from '../../../stream/data.convert'
import { STORAGE_VIEW_STREAM } from '../../../common/const'
import { LOCAL_STORAGE } from '../../../chrome/chromeStorageArea'
import { initialSharedModules, initializeAccountStatusModule, initializeCrafterStatusModule, initializeCurrentInventoryModule, initializeGameLogEventsModule, initializeGameLogStatsModule, initializeGameLogSummaryModule, initializeHunterItemsModule, initializeInventorySettingsModule, initializeLayoutNavigationModule, initializeLayoutVersionsModule, initializeOverlayAppearanceModule, initializeTraderModule, initializeVariablesCatalogModule } from '../../../stream/defaultFormulaModules'
import { createInitialStreamState, inheritBuiltinLayoutSpecifications, upgradeNavigationChooser, removeRetiredBuiltinLayouts } from '../../../stream/defaultLayouts'
import { favoritesAtom } from './role'
import defaultLayout from '../helpers/layout/default.entropiaflow.layout.json'

// Initial state
const initialStateIn: StreamStateIn = createInitialStreamState()

const emptyRenderData: StreamRenderData = {
    layoutData: {},
    commonData: {},
    layouts: {},
}

// UI state type
interface StreamUiState {
  showingLayoutId?: string
  showingModuleId?: string
}

// Cached storage data - initialized to initial state
let cachedStreamData = initialStateIn

let saveTimeout: NodeJS.Timeout | null = null
const debouncedSaveStreamIn = (value: StreamStateIn) => {
  if (saveTimeout) {
    clearTimeout(saveTimeout)
  }
  saveTimeout = setTimeout(async () => {
    try {
      await LOCAL_STORAGE.set(STORAGE_VIEW_STREAM, value)
    } catch (error) {
      console.error('Failed to save stream state to storage:', error)
    }
  }, 500)
}

function mergeBuiltinLayoutWithStoredData(builtin: StreamSavedLayout, stored: StreamSavedLayout): StreamSavedLayout {
  if (stored.readonly === false) {
    if (stored.layoutSpecification === undefined && builtin.layoutSpecification !== undefined && stored.formulaJavaScript === builtin.formulaJavaScript && stored.htmlTemplate === builtin.htmlTemplate && stored.cssTemplate === builtin.cssTemplate) return { ...stored, layoutSpecification: builtin.layoutSpecification }
    return stored
  }
  return {
    ...builtin,
    stared: stored.stared,
  }
}

// Older saved states included the default layout even when it was not starred.
export function normalizeStreamView(view: string[], layouts: StreamSavedLayoutSet): string[] {
  return [...new Set(view)].filter(id => layouts[id]?.stared)
}

// Persisted base atoms
export const streamInAtom = atomWithStorage<StreamStateIn>(
  STORAGE_VIEW_STREAM,
  initialStateIn,
  {
    getItem: (_key: string): StreamStateIn => cachedStreamData,
    setItem: async (_key: string, value: StreamStateIn): Promise<void> => {
      cachedStreamData = { ...value,
        layouts: Object.fromEntries(Object.entries(value.layouts).map(([id, layout]) => [id, definitionOnly(layout)])),
        trashLayouts: Object.fromEntries(Object.entries(value.trashLayouts).map(([id, layout]) => [id, definitionOnly(layout)])),
      }
      debouncedSaveStreamIn(cachedStreamData)
    },
    removeItem: (_key: string): void => {
      // Not used
    }
  }
)
// Live variables come from the background and can include a large inventory history.
export const streamVariablesAtom = atom<StreamStateVariablesSet>({ single: {}, temporal: {} })
export const streamUiAtom = atomWithStorage<StreamUiState>('jotai-v1-stream-ui', {})

// Atom to store the render data from background
export const streamRenderDataAtom = atom<StreamRenderData>(emptyRenderData)

export const setStreamLayoutsAtom = atom(
  null,
  (get, set, layouts: StreamSavedLayoutSet) => {
    set(streamInAtom, {
      ...get(streamInAtom),
      layouts,
    })
  }
)

/**
 * Initialize stream state from Chrome storage
 * Called on app startup to load persisted data
 */
export async function initializeStreamFromStorage(): Promise<void> {
  try {
    try {
      const historyKey = 'jotai-v1-stream-layout-history'
      const historyText = localStorage.getItem(historyKey)
      if (historyText) {
        const histories = JSON.parse(historyText)
        if (removeLegacyLayoutSpecifications({ layoutEditing: histories })) localStorage.setItem(historyKey, JSON.stringify(histories))
      }
    } catch { console.error('Failed to remove legacy layout history content.') }
    const storedState = await LOCAL_STORAGE.get(STORAGE_VIEW_STREAM)
    if (storedState) {
      let changed = removeLegacyLayoutSpecifications(storedState)
      changed = migrateInventoryChangeStream(storedState) || changed
      changed = upgradeNavigationChooser(storedState.layouts?.['entropiaflow.chooser']) || changed
      for (const [id, builtin] of Object.entries(initialStateIn.layouts)) {
        const saved = storedState.layouts?.[id]
        if (saved?.readonly === false) {
          const merged = mergeBuiltinLayoutWithStoredData(builtin, saved)
          if (merged !== saved) { storedState.layouts[id] = merged; changed = true }
        }
      }
      changed = inheritBuiltinLayoutSpecifications(storedState.layouts ?? {}, initialStateIn.layouts) || changed
      changed = inheritBuiltinLayoutSpecifications(storedState.trashLayouts ?? {}, initialStateIn.layouts) || changed
      const installed = initializeTraderModule(storedState)
      const accountInstalled = initializeAccountStatusModule(storedState)
      const inventoryInstalled = initializeCurrentInventoryModule(storedState)
      const settingsInstalled = initializeInventorySettingsModule(storedState)
      const eventsInstalled = initializeGameLogEventsModule(storedState)
      const statsInstalled = initializeGameLogStatsModule(storedState)
      const summaryInstalled = initializeGameLogSummaryModule(storedState)
      const navigationInstalled = initializeLayoutNavigationModule(storedState)
      const appearanceInstalled = initializeOverlayAppearanceModule(storedState)
      const versionsInstalled = initializeLayoutVersionsModule(storedState)
      const hunterInstalled = initializeHunterItemsModule(storedState)
      const catalogInstalled = initializeVariablesCatalogModule(storedState)
      const crafterStatusInstalled = initializeCrafterStatusModule(storedState)
      let inferred = false
      for (const [id, layout] of Object.entries(storedState.layouts ?? {}) as [string, StreamSavedLayout][]) {
        if (id !== 'entropiaflow.variables' && !layout.builtinDataSources && usesCommonVariables(id, layout, initialStateIn.layouts['entropiaflow.variables'])) {
          layout.builtinDataSources = ['commonVariables']
          inferred = true
        }
      }
      if (changed || installed || accountInstalled || inventoryInstalled || settingsInstalled || eventsInstalled || statsInstalled || summaryInstalled || navigationInstalled || appearanceInstalled || versionsInstalled || hunterInstalled || catalogInstalled || crafterStatusInstalled || inferred) await LOCAL_STORAGE.set(STORAGE_VIEW_STREAM, storedState)
      // Re-apply current builtin layout definitions so changes to bundled JSONs
      // (e.g. new description/roles fields) take effect without clearing storage.
      // User data (background, stared flag, and state) is preserved.
      const layouts = { ...storedState.layouts }
      removeRetiredBuiltinLayouts({ layouts, trashLayouts: storedState.trashLayouts })
      for (const [id, builtin] of Object.entries(initialStateIn.layouts)) {
        if (layouts[id]) {
          layouts[id] = mergeBuiltinLayoutWithStoredData(builtin, layouts[id])
        }
      }
      for (const id of ['entropiaflow.chooser', 'entropiaflow.inventory', 'entropiaflow.variables', 'entropiaflow.crafter', 'entropiaflow.crafting', 'entropiaflow.mining', 'entropiaflow.angler', 'entropiaflow.fish-catalog', 'entropiaflow.clock', 'entropiaflow.history', 'entropiaflow.inventory-change', 'entropiaflow.trader-auction', 'entropiaflow.received-damage']) {
        if (!layouts[id] && !storedState.trashLayouts?.[id]) layouts[id] = initialStateIn.layouts[id]
      }
      cachedStreamData = { ...storedState, layouts, view: normalizeStreamView(storedState.view ?? [], layouts), modules: initialSharedModules(storedState.modules) }
    }
  } catch (error) {
    console.error('Failed to initialize stream state from storage:', error)
  }
}

/**
 * Initialize stream atom - loads from storage
 * Call once on app startup via: await store.set(initializeStreamAtom)
 */
export const initializeStreamAtom = atom(
  null,
  async (get, set) => {
    await initializeStreamFromStorage()
    set(streamInAtom, cachedStreamData)
    const ui = get(streamUiAtom)
    if (ui.showingModuleId) {
        messages.setShowingModuleId(ui.showingModuleId)
    } else if (ui.showingLayoutId) {
        messages.setShowingLayoutId(ui.showingLayoutId)
    }
  }
)

export { mergeBuiltinLayoutWithStoredData }

// Helper functions
const _nextId = (layout: StreamSavedLayout): number =>
    Math.max(...(layout.images?.map(v => v.id) ?? []), 0) + 1

const _changeLayoutInState = (stateIn: StreamStateIn, layoutId: string, partial: Partial<StreamSavedLayout>): StreamStateIn => ({
    ...stateIn,
    layouts: {
        ...stateIn.layouts,
        [layoutId]: {
            ...stateIn.layouts[layoutId],
            ...partial,
            lastModified: Date.now()
        }
    }
})

// Write atoms - State management
export const setStreamStateAtom = atom(
  null,
  (_get, set, newStateIn: StreamStateIn) => {
    const layouts = {
        ...Object.fromEntries(Object.entries(newStateIn.layouts).map(([k, v]) => [k, { ...v, readonly: false }])),
        ...Object.fromEntries(Object.entries(initialStateIn.layouts).map(([k, v]) => [k, { ...v, stared: newStateIn.layouts[k].stared ?? v.stared }])),
    }
    set(streamInAtom, { ...newStateIn, layouts, view: normalizeStreamView(newStateIn.view ?? [], layouts) })
    set(streamVariablesAtom, { single: {}, temporal: {} })
    set(streamUiAtom, {})
  }
)

// Write atoms - Advanced mode
export const setStreamAdvancedAtom = atom(
  null,
  (get, set, advanced: boolean) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, {
        ...stateIn,
        advanced
    })
  }
)

export const setStreamAuthorAtom = atom(
  null,
  (get, set, layoutId: string, author: string) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, {
        ...stateIn,
        defaultAuthor: author,
        layouts: {
            ...stateIn.layouts,
            [layoutId]: {
                ...stateIn.layouts[layoutId],
                author,
                lastModified: Date.now()
            }
        }
    })
  }
)

// Write atoms - Variables
export const setStreamVariablesAtom = atom(
  null,
  (_get, set, variables: StreamStateVariablesSet) => {
    set(streamVariablesAtom, variables)
  }
)

// Write atoms - Layouts
export const addStreamLayoutAtom = atom(
  null,
  (get, set, layoutId: string, name: string) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, {
        ...stateIn,
        layouts: {
            ...stateIn.layouts,
            [layoutId]: {
                name,
                lastModified: Date.now(),
                author: stateIn.defaultAuthor,
                htmlTemplate: defaultLayout.htmlTemplate,
                cssTemplate: defaultLayout.cssTemplate,
            }
        }
    })
  }
)

export const removeStreamLayoutAtom = atom(
  null,
  (get, set, layoutId: string) => {
    const stateIn = get(streamInAtom)
    if (stateIn.layouts[layoutId]?.readonly) {
        return
    }
    set(streamInAtom, {
        ...stateIn,
        layouts: Object.fromEntries(Object.entries(stateIn.layouts).filter(([k]) => k !== layoutId)),
        view: stateIn.view.filter(w => w !== layoutId),
        trashLayouts: {
            ...stateIn.trashLayouts,
            [layoutId]: {
                ...stateIn.layouts[layoutId],
                stared: false
            }
        }
    })
  }
)

export const cloneStreamLayoutAtom = atom(
  null,
  (get, set, layoutId: string, newLayoutId: string, newName: string) => {
    const stateIn = get(streamInAtom)
    const layout = stateIn.layouts[layoutId]
    if (!layout) {
        return
    }
    set(streamInAtom, {
        ...stateIn,
        layouts: {
            ...stateIn.layouts,
            [newLayoutId]: {
                ...layout,
                clonedFrom: layout.clonedFrom || layoutId,
                ...(usesCommonVariables(layoutId, layout, stateIn.layouts['entropiaflow.variables'])
                    ? { builtinDataSources: ['commonVariables' as const] } : {}),
                name: newName,
                lastModified: Date.now(),
                author: stateIn.defaultAuthor,
                readonly: false,
                stared: false
            }
        }
    })
  }
)

export const restoreStreamLayoutAtom = atom(
  null,
  (get, set, layoutId: string) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, {
        ...stateIn,
        layouts: {
            ...stateIn.layouts,
            [layoutId]: stateIn.trashLayouts[layoutId]
        },
        trashLayouts: Object.fromEntries(Object.entries(stateIn.trashLayouts).filter(([k]) => k !== layoutId))
    })
  }
)

export const importStreamLayoutFromFileAtom = atom(
  null,
  (get, set, layoutId: string, layout: StreamExportLayout) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, {
        ...stateIn,
        view: layout.stared ? [...new Set([...stateIn.view, layoutId])] : stateIn.view,
        layouts: {
            ...stateIn.layouts,
            [layoutId]: exportToSavedLayout(layout)
        }
    })
    if (layout.favoriteRoles?.length) {
        const favorites = { ...get(favoritesAtom) }
        for (const role of layout.favoriteRoles) {
            const previous = Object.prototype.hasOwnProperty.call(favorites, role) ? favorites[role] : []
            Object.defineProperty(favorites, role, { value: [...new Set([...previous, layoutId])], enumerable: true, writable: true, configurable: true })
        }
        set(favoritesAtom, favorites)
    }
  }
)

export const emptyTrashLayoutsAtom = atom(
  null,
  (get, set) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, {
        ...stateIn,
        trashLayouts: {}
    })
  }
)

// Write atoms - Editor
export const setStreamHtmlTemplateAtom = atom(
  null,
  (get, set, layoutId: string, htmlTemplate: string) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { htmlTemplate }))
  }
)

export const setStreamCssTemplateAtom = atom(
  null,
  (get, set, layoutId: string, cssTemplate: string) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { cssTemplate }))
  }
)

export const setStreamFormulaJavaScriptAtom = atom(
  null,
  (get, set, layoutId: string, code: string) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { formulaJavaScript: code }))
  }
)

export const setStreamLayoutDependenciesAtom = atom(
  null,
  (get, set, layoutId: string, dependencies: string[]) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { dependencies }))
  }
)

export const setStreamDescriptionAtom = atom(
  null,
  (get, set, layoutId: string, description: string) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { description: description || undefined }))
  }
)

export const setStreamLayoutSpecificationAtom = atom(
  null,
  (get, set, layoutId: string, layoutSpecification: string) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { layoutSpecification }))
  }
)

export const setStreamResizeModeAtom = atom(
  null,
  (get, set, layoutId: string, resizeMode: 'scale' | 'reflow') => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { resizeMode }))
  }
)

export const setStreamLayoutAuthorAtom = atom(
  null,
  (get, set, layoutId: string, author: string) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { author }))
  }
)

export const setStreamRolesAtom = atom(
  null,
  (get, set, layoutId: string, roles: string[]) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { roles: roles.length ? roles : undefined }))
  }
)

// Write atoms - Metadata
export const setStreamNameAtom = atom(
  null,
  (get, set, layoutId: string, newLayoutId: string, name: string) => {
    const stateIn = get(streamInAtom)
    const layouts = { ...stateIn.layouts }
    if (layoutId !== newLayoutId) {
        delete layouts[layoutId]
    }
    layouts[newLayoutId] = { ...stateIn.layouts[layoutId], name, lastModified: Date.now() }
    set(streamInAtom, {
        ...stateIn,
        layouts,
        layoutAlias: { urlLayoutId: stateIn.layoutAlias?.urlLayoutId ?? layoutId, realLayoutId: newLayoutId }
    })
  }
)

export const setStreamStaredAtom = atom(
  null,
  (get, set, layoutId: string, stared: boolean) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, {
        ...stateIn,
        layouts: Object.fromEntries(Object.entries(stateIn.layouts).map(([id, layout]) => [id, id === layoutId ? { ...layout, stared } : layout])),
        view: stared ? [...new Set([...stateIn.view, layoutId])] : stateIn.view.filter(w => w !== layoutId)
    })
  }
)

// Write atoms - UI
// Tell the background which module is open, as with a selected layout.
export const setStreamShowingModuleIdAtom = atom(
  null,
  (get, set, moduleId: string) => {
    set(streamUiAtom, { ...get(streamUiAtom), showingLayoutId: undefined, showingModuleId: moduleId })
    messages.setShowingModuleId(moduleId)
  }
)

export const setStreamShowingLayoutIdAtom = atom(
  null,
  (get, set, layoutId: string) => {
    const ui = get(streamUiAtom)
    set(streamUiAtom, {
        ...ui,
        showingLayoutId: layoutId,
        showingModuleId: undefined
    })
    messages.setShowingLayoutId(layoutId)
  }
)

export const setStreamDataAtom = atom(
  null,
  (_get, set, data: StreamRenderData) => {
    set(streamRenderDataAtom, data)
  }
)

export const clearStreamLayoutAliasAtom = atom(
  null,
  (get, set) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, {
        ...stateIn,
        layoutAlias: undefined
    })
  }
)

// Write atoms - User content
export const addStreamUserImageAtom = atom(
  null,
  (get, set, layoutId: string) => {
    const stateIn = get(streamInAtom)
    const layout = stateIn.layouts[layoutId]
    if (!layout) {
        return
    }
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, {
        images: [ ...layout.images ?? [], {
            id: _nextId(layout),
            name: '',
            value: '',
            description: ''
        } ]
    }))
  }
)

export const removeStreamUserAtom = atom(
  null,
  (get, set, layoutId: string, id: number) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, {
        images: stateIn.layouts[layoutId].images?.filter(v => v.id !== id)
    }))
  }
)

export const setStreamUserPartialAtom = atom(
  null,
  (get, set, layoutId: string, id: number, partial: Partial<StreamUserImageVariable>) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, {
        images: stateIn.layouts[layoutId].images?.map(v => v.id === id ? { ...v, ...partial } : v)
    }))
  }
)

export const setStreamUserImagesAtom = atom(
  null,
  (get, set, layoutId: string, images: StreamUserImageVariable[]) => {
    const stateIn = get(streamInAtom)
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, { images }))
  }
)

// Stub for navigating to trash layouts
export const goToTrashAtom = atom(
  null,
  (get, set) => {
    console.log('TODO: Navigate to trash layouts');
  }
)

// ─────────────────────────────────────────────────────────────────────────────
// Undo / Redo history for agent-applied changes
// ─────────────────────────────────────────────────────────────────────────────

export interface StreamLayoutSnapshot {
  formulaJavaScript?: string
  htmlTemplate?: string
  cssTemplate?: string
  images?: StreamUserImageVariable[]
  description?: string
  layoutSpecification?: string
  author?: string
  roles?: string[]
  dependencies?: string[]
  resizeMode?: 'scale' | 'reflow'
}

interface StreamLayoutHistoryState {
  /** past[0] is the oldest snapshot, past[last] is right before the current state */
  past: StreamLayoutSnapshot[]
  /** future[0] is the next redo state */
  future: StreamLayoutSnapshot[]
}

type StreamHistoryMap = Record<string, StreamLayoutHistoryState>

/** Persisted in localStorage */
export const streamLayoutHistoryAtom = atomWithStorage<StreamHistoryMap>('jotai-v1-stream-layout-history', {})

/** Push a snapshot of the layout before a change. Called by the agent chat before applying. */
export const pushStreamHistoryAtom = atom(
  null,
  (get, set, layoutId: string, snapshot: StreamLayoutSnapshot) => {
    const historyMap = get(streamLayoutHistoryAtom)
    const entry = historyMap[layoutId] ?? { past: [], future: [] }
    set(streamLayoutHistoryAtom, {
      ...historyMap,
      [layoutId]: {
        past: [...entry.past.slice(-49), snapshot], // keep max 50
        future: [],
      }
    })
  }
)

/** Undo the last agent change for a layoutId */
export const undoStreamLayoutAtom = atom(
  null,
  (get, set, layoutId: string) => {
    const historyMap = get(streamLayoutHistoryAtom)
    const entry = historyMap[layoutId]
    if (!entry || entry.past.length === 0) return

    const stateIn = get(streamInAtom)
    const layout = stateIn.layouts[layoutId]
    if (!layout) return

    const currentSnapshot: StreamLayoutSnapshot = {
      formulaJavaScript: layout.formulaJavaScript,
      htmlTemplate: layout.htmlTemplate,
      cssTemplate: layout.cssTemplate,
      images: layout.images ? [...layout.images] : undefined,
      description: layout.description,
      layoutSpecification: layout.layoutSpecification,
      author: layout.author,
      roles: layout.roles,
      dependencies: layout.dependencies,
      resizeMode: layout.resizeMode,
    }

    const previousSnapshot = entry.past[entry.past.length - 1]

    // Restore previous snapshot into layout
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, {
      formulaJavaScript: previousSnapshot.formulaJavaScript,
      htmlTemplate: previousSnapshot.htmlTemplate,
      cssTemplate: previousSnapshot.cssTemplate,
      images: previousSnapshot.images ? [...previousSnapshot.images] : undefined,
      description: previousSnapshot.description,
      ...(Object.prototype.hasOwnProperty.call(previousSnapshot, 'layoutSpecification') ? { layoutSpecification: previousSnapshot.layoutSpecification } : {}),
      ...(Object.prototype.hasOwnProperty.call(previousSnapshot, 'author') ? { author: previousSnapshot.author } : {}),
      ...(Object.prototype.hasOwnProperty.call(previousSnapshot, 'roles') ? { roles: previousSnapshot.roles } : {}),
      ...(Object.prototype.hasOwnProperty.call(previousSnapshot, 'dependencies') ? { dependencies: previousSnapshot.dependencies } : {}),
      ...(Object.prototype.hasOwnProperty.call(previousSnapshot, 'resizeMode') ? { resizeMode: previousSnapshot.resizeMode } : {}),
    }))

    // Update history stacks
    set(streamLayoutHistoryAtom, {
      ...historyMap,
      [layoutId]: {
        past: entry.past.slice(0, -1),
        future: [currentSnapshot, ...entry.future],
      }
    })
  }
)

/** Redo the last undone change for a layoutId */
export const redoStreamLayoutAtom = atom(
  null,
  (get, set, layoutId: string) => {
    const historyMap = get(streamLayoutHistoryAtom)
    const entry = historyMap[layoutId]
    if (!entry || entry.future.length === 0) return

    const stateIn = get(streamInAtom)
    const layout = stateIn.layouts[layoutId]
    if (!layout) return

    const currentSnapshot: StreamLayoutSnapshot = {
      formulaJavaScript: layout.formulaJavaScript,
      htmlTemplate: layout.htmlTemplate,
      cssTemplate: layout.cssTemplate,
      images: layout.images ? [...layout.images] : undefined,
      description: layout.description,
      layoutSpecification: layout.layoutSpecification,
      author: layout.author,
      roles: layout.roles,
      dependencies: layout.dependencies,
      resizeMode: layout.resizeMode,
    }

    const nextSnapshot = entry.future[0]

    // Restore next snapshot into layout
    set(streamInAtom, _changeLayoutInState(stateIn, layoutId, {
      formulaJavaScript: nextSnapshot.formulaJavaScript,
      htmlTemplate: nextSnapshot.htmlTemplate,
      cssTemplate: nextSnapshot.cssTemplate,
      images: nextSnapshot.images ? [...nextSnapshot.images] : undefined,
      description: nextSnapshot.description,
      ...(Object.prototype.hasOwnProperty.call(nextSnapshot, 'layoutSpecification') ? { layoutSpecification: nextSnapshot.layoutSpecification } : {}),
      ...(Object.prototype.hasOwnProperty.call(nextSnapshot, 'author') ? { author: nextSnapshot.author } : {}),
      ...(Object.prototype.hasOwnProperty.call(nextSnapshot, 'roles') ? { roles: nextSnapshot.roles } : {}),
      ...(Object.prototype.hasOwnProperty.call(nextSnapshot, 'dependencies') ? { dependencies: nextSnapshot.dependencies } : {}),
      ...(Object.prototype.hasOwnProperty.call(nextSnapshot, 'resizeMode') ? { resizeMode: nextSnapshot.resizeMode } : {}),
    }))

    // Update history stacks
    set(streamLayoutHistoryAtom, {
      ...historyMap,
      [layoutId]: {
        past: [...entry.past, currentSnapshot],
        future: entry.future.slice(1),
      }
    })
  }
)
