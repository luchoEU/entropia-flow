import { describe, expect, test } from '@jest/globals'
import { createStore } from 'jotai'
import { mergeBuiltinLayoutWithStoredData, setStreamVariablesAtom, streamVariablesAtom } from './stream'

describe('stream startup layout merge', () => {
  test('preserves a stored background selection for builtin layouts', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builtin = { name: 'Default', backgroundType: 2 } as any
    const stored = { name: 'Old Default', backgroundType: 5, stared: true } as any

    // ============================================================================
    // ACT
    // ============================================================================
    const merged = mergeBuiltinLayoutWithStoredData(builtin, stored)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(merged.backgroundType).toBe(5)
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
