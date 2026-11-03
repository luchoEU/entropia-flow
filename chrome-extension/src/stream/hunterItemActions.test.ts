import { updateHunterInclusion, updateHunterMarkup } from './hunterItemActions'

it('updates inclusion without mutating existing session settings and respects permanent exclusions', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { blacklist: ['Ore'], permanentBlacklist: ['Locked'], peds: [2] }
    // ============================================================================
    // ACT
    // ============================================================================
    const excluded = updateHunterInclusion(state, 'Loot', false)
    const included = updateHunterInclusion(excluded, 'Ore', true)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(included.blacklist).toEqual(['Loot'])
    expect(state.blacklist).toEqual(['Ore'])
    expect(included.peds).toEqual([2])
    expect(() => updateHunterInclusion(state, 'Locked', true)).toThrow('permanently excluded')
})

it('updates a markup and rejects invalid requests without changing other items', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state: { map: Record<string, { markup: { value: string, unit: '%' | '+' | '/k' } }> } = { map: { Ore: { markup: { value: '120', unit: '%' } } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const updated = updateHunterMarkup(state, 'Loot', '2', '/k')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(updated.map['Loot'].markup).toMatchObject({ value: '2', unit: '/k' })
    expect(updated.map.Ore).toEqual(state.map.Ore)
    expect(() => updateHunterMarkup(state, 'Loot', 'bad', '%')).toThrow('number')
    expect(() => updateHunterMarkup(state, 'Loot', '2', 'bad')).toThrow('unit')
})
