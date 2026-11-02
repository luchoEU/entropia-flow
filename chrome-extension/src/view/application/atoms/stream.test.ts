import { describe, expect, test } from '@jest/globals'
import { createStore } from 'jotai'
import { importStreamLayoutFromFileAtom, mergeBuiltinLayoutWithStoredData, normalizeStreamView, setStreamStaredAtom, setStreamVariablesAtom, streamInAtom, streamVariablesAtom, pushStreamHistoryAtom, undoStreamLayoutAtom, redoStreamLayoutAtom, setStreamLayoutAuthorAtom, setStreamRolesAtom, setStreamLayoutDependenciesAtom, setStreamResizeModeAtom } from './stream'
import { favoritesAtom } from './role'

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
