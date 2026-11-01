import { defaultRefinedItems, updateRefinedMarkup } from './refinedMarkup'
import { refinedInitialMap } from '../view/application/helpers/items'

it('updates only the requested material and rejects invalid or stale edits', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = { map: JSON.parse(JSON.stringify(refinedInitialMap)) }
    // ============================================================================
    // ACT
    // ============================================================================
    const next = updateRefinedMarkup(original, 'Force Nexus', '123', '%')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(next.map['Force Nexus'].markup.value).toBe('123')
    expect(original.map['Force Nexus'].markup.value).toBe('101')
    expect(next.map['Vibrant Sweat']).toEqual(original.map['Vibrant Sweat'])
    expect(() => updateRefinedMarkup(original, 'Force Nexus', '123', '/k')).toThrow('changed')
    expect(() => updateRefinedMarkup(original, 'Force Nexus', 'bad', '%')).toThrow('valid')
    expect(() => updateRefinedMarkup(original, 'unrelated', '123', '%')).toThrow('Invalid')
})


it('uses backend defaults consistent with the legacy material data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const legacy = refinedInitialMap
    // ============================================================================
    // ACT
    // ============================================================================
    const defaults = defaultRefinedItems()
    // ============================================================================
    // ASSERT
    // ============================================================================
    for (const [name, item] of Object.entries(defaults.map)) {
        expect(item.markup).toEqual(legacy[name].markup)
        expect((item.refined as { kValue: number }).kValue).toBe(legacy[name].refined!.kValue)
    }
})
