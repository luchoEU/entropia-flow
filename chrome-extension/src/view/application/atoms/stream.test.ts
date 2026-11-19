import { describe, expect, test } from '@jest/globals'
import { createStore } from 'jotai'
import { importStreamLayoutFromFileAtom, mergeBuiltinLayoutWithStoredData, normalizeStreamView, setStreamStaredAtom, setStreamVariablesAtom, streamInAtom, streamUiAtom, streamVariablesAtom, pushStreamHistoryAtom, undoStreamLayoutAtom, redoStreamLayoutAtom, setStreamLayoutAuthorAtom, setStreamLayoutSpecificationAtom, setStreamRolesAtom, setStreamLayoutDependenciesAtom, setStreamResizeModeAtom, cloneStreamLayoutAtom } from './stream'
import { streamVariablesItemsAtom } from './streamTables'
import { LEGACY_VARIABLES_TEMPLATE } from '../../../stream/data'
import { savedToExportLayout, exportToSavedLayout } from '../../../stream/data.convert'
import { favoritesAtom } from './role'

test('shows only declared module variables in a layout editor', () => {
  // ============================================================================
  // ARRANGE
  // ============================================================================
  const store = createStore()
  const state = store.get(streamInAtom)
  store.set(streamInAtom, { ...state, layouts: { ...state.layouts, example: { name: 'Example', author: '', lastModified: 0, dependencies: ['allowed'] } } })
  store.set(streamUiAtom, { showingLayoutId: 'example' })
  store.set(streamVariablesAtom, { single: { formula: [{ name: 'allowed.value', value: 1, moduleId: 'allowed' }, { name: 'hidden.value', value: 2, moduleId: 'hidden' }, { name: 'local', value: 3 }] }, temporal: {} })
  // ============================================================================
  // ACT
  // ============================================================================
  const names = store.get(streamVariablesItemsAtom).map(variable => variable.name)
  // ============================================================================
  // ASSERT
  // ============================================================================
  expect(names).toEqual(expect.arrayContaining(['allowed.value', 'local']))
  expect(names).not.toContain('hidden.value')
})

describe('layout information history', () => {
  test('restores model changes to author, roles, dependencies and resize mode', () => {
    // ARRANGE
    const store = createStore()
    const state = store.get(streamInAtom)
    const layout = { name: 'Editable', author: 'Before', lastModified: 0, roles: ['hunter'], dependencies: ['one'], resizeMode: 'scale' as const }
    store.set(streamInAtom, { ...state, layouts: { ...state.layouts, editable: layout } })
    store.set(pushStreamHistoryAtom, 'editable', { ...layout })
    // ACT
    store.set(setStreamLayoutAuthorAtom, 'editable', 'After')
    store.set(setStreamRolesAtom, 'editable', ['miner'])
    store.set(setStreamLayoutDependenciesAtom, 'editable', ['two'])
    store.set(setStreamResizeModeAtom, 'editable', 'reflow')
    store.set(undoStreamLayoutAtom, 'editable')
    const undone = store.get(streamInAtom).layouts.editable
    store.set(redoStreamLayoutAtom, 'editable')
    const redone = store.get(streamInAtom).layouts.editable
    // ASSERT
    expect(undone).toMatchObject({ author: 'Before', roles: ['hunter'], dependencies: ['one'], resizeMode: 'scale' })
    expect(redone).toMatchObject({ author: 'After', roles: ['miner'], dependencies: ['two'], resizeMode: 'reflow' })
    expect(store.get(streamInAtom).defaultAuthor).toBe(state.defaultAuthor)
  })
})

describe('stream startup layout merge', () => {
  test('records root ancestry across clone generations and excludes it from exports', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    // ============================================================================
    // ACT
    // ============================================================================
    store.set(cloneStreamLayoutAtom, 'entropiaflow.inventory', 'first', 'First')
    store.set(cloneStreamLayoutAtom, 'first', 'second', 'Second')
    const layouts = store.get(streamInAtom).layouts
    const exported = savedToExportLayout(layouts.second)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(layouts.first.clonedFrom).toBe('entropiaflow.inventory')
    expect(layouts.second.clonedFrom).toBe('entropiaflow.inventory')
    expect(exported).not.toHaveProperty('clonedFrom')
  })
  test.each(['entropiaflow.inventory', 'entropiaflow.variables'])('clones and exports the editable %s definition', id => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    const state = store.get(streamInAtom)
    const original = state.layouts[id]
    // ============================================================================
    // ACT
    // ============================================================================
    store.set(cloneStreamLayoutAtom, id, 'copy', 'Copy')
    const copy = store.get(streamInAtom).layouts.copy
    const imported = exportToSavedLayout(savedToExportLayout(copy))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(copy.readonly).toBe(false)
    expect(imported.formulaJavaScript).toBe(original.formulaJavaScript)
    expect(imported.htmlTemplate).toBe(original.htmlTemplate)
    expect(imported.cssTemplate).toBe(original.cssTemplate)
    expect(imported.dependencies).toEqual(original.dependencies)
    if (id === 'entropiaflow.variables') expect(imported.builtinDataSources).toEqual(['commonVariables'])
  })
  test('preserves an explicitly editable definition at a built-in identifier', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builtin = { name: 'Built in', htmlTemplate: 'default', readonly: true } as any
    const edited = { name: 'Mine', htmlTemplate: 'custom', readonly: false } as any
    // ============================================================================
    // ACT
    // ============================================================================
    const result = mergeBuiltinLayoutWithStoredData(builtin, edited)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual(edited)
  })
  test('clones a legacy Variables definition with its live data dependency', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    const state = store.get(streamInAtom)
    const old = { ...state.layouts['entropiaflow.variables'], readonly: false, htmlTemplate: LEGACY_VARIABLES_TEMPLATE, formulaJavaScript: undefined }
    store.set(streamInAtom, { ...state, layouts: { ...state.layouts, old } })
    // ============================================================================
    // ACT
    // ============================================================================
    store.set(cloneStreamLayoutAtom, 'old', 'copy', 'Copy')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(streamInAtom).layouts.copy.builtinDataSources).toEqual(['commonVariables'])
  })
  test('preserves the star while using the current builtin definition', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builtin = { name: 'Default' } as any
    const stored = { name: 'Old Default', backgroundType: 5, stared: true } as any

    // ============================================================================
    // ACT
    // ============================================================================
    const merged = mergeBuiltinLayoutWithStoredData(builtin, stored)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(merged.backgroundType).toBeUndefined()
    expect(merged.name).toBe('Default')
    expect(merged.stared).toBe(true)
  })
})

describe('stream variables', () => {
  test('accepts live variables larger than the browser storage quota', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    const variables = { single: { inventory: [{ name: 'inventoryHistory', value: 'x'.repeat(6 * 1024 * 1024) }],
      formula: [{ name: 'loot', value: 42 }] }, temporal: {} }

    // ============================================================================
    // ACT
    // ============================================================================
    store.set(setStreamVariablesAtom, variables)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(streamVariablesAtom).single.formula).toEqual([{ name: 'loot', value: 42 }])
  })
})

describe('favorite stream layouts', () => {
  test('imports starred and role favorite flags with the definition', () => {
    // ARRANGE
    const store = createStore()
    store.set(favoritesAtom, { hunter: ['existing'] })
    // ACT
    store.set(importStreamLayoutFromFileAtom, 'imported', { schema: 2, name: 'Imported', author: 'Author', lastModified: 1, stared: true, readonly: true, favoriteRoles: ['hunter', 'crafter'] })
    // ASSERT
    expect(store.get(streamInAtom).layouts.imported.readonly).toBe(true)
    expect(store.get(streamInAtom).view).toContain('imported')
    expect(store.get(favoritesAtom)).toEqual({ hunter: ['existing', 'imported'], crafter: ['imported'] })
  })
  test('removes an unstarred default and duplicate favorites from stored views', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layouts = { default: { stared: false }, hunting: { stared: true } } as any
    const view = ['default', 'hunting', 'hunting', 'missing']

    // ============================================================================
    // ACT
    // ============================================================================
    const normalized = normalizeStreamView(view, layouts)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(normalized).toEqual(['hunting'])
  })

  test('starring a layout already in the view never adds it twice', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    const state = store.get(streamInAtom)
    const id = 'entropiaflow.default'
    store.set(streamInAtom, { ...state, view: [id], layouts: { ...state.layouts, [id]: { ...state.layouts[id], stared: false } } })

    // ============================================================================
    // ACT
    // ============================================================================
    store.set(setStreamStaredAtom, id, true)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(streamInAtom).view).toEqual([id])
    expect(store.get(streamInAtom).layouts[id].stared).toBe(true)
  })
})


test('restores authored layout specifications through undo and redo', () => {
  // ============================================================================
  // ARRANGE
  // ============================================================================
  const store = createStore()
  const state = store.get(streamInAtom)
  const layout = { name: 'Editable', author: '', lastModified: 0, layoutSpecification: 'Before' }
  store.set(streamInAtom, { ...state, layouts: { ...state.layouts, specHistory: layout } })
  store.set(pushStreamHistoryAtom, 'specHistory', layout)
  // ============================================================================
  // ACT
  // ============================================================================
  store.set(setStreamLayoutSpecificationAtom, 'specHistory', 'After')
  store.set(undoStreamLayoutAtom, 'specHistory')
  const before = store.get(streamInAtom).layouts.specHistory.layoutSpecification
  store.set(redoStreamLayoutAtom, 'specHistory')
  // ============================================================================
  // ASSERT
  // ============================================================================
  expect(before).toBe('Before')
  expect(store.get(streamInAtom).layouts.specHistory.layoutSpecification).toBe('After')
})

test('fills a missing specification only for an unchanged editable bundled layout', () => {
  // ============================================================================
  // ARRANGE
  // ============================================================================
  const builtin = { name: 'Chooser', author: '', lastModified: 0, readonly: false, formulaJavaScript: 'formula', htmlTemplate: 'html', cssTemplate: 'css', layoutSpecification: 'Bundled requirements' }
  const { layoutSpecification: _specification, ...saved } = builtin
  // ============================================================================
  // ACT
  // ============================================================================
  const unchanged = mergeBuiltinLayoutWithStoredData(builtin, saved)
  const customized = mergeBuiltinLayoutWithStoredData(builtin, { ...saved, cssTemplate: 'custom css' })
  const authored = mergeBuiltinLayoutWithStoredData(builtin, { ...saved, layoutSpecification: 'My requirements' })
  // ============================================================================
  // ASSERT
  // ============================================================================
  expect(unchanged.layoutSpecification).toBe('Bundled requirements')
  expect(customized.layoutSpecification).toBeUndefined()
  expect(authored.layoutSpecification).toBe('My requirements')
})
