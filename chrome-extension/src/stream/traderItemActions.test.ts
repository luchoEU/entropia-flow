import { updateTraderItem, updateTraderPreference } from './traderItemActions'

it('updates settings and hidden names without discarding other criteria', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const options = { reserve: false, auction: true, aggregateRefined: false }
    const hidden = { show: false, name: ['Ore'], container: ['STORAGE'], value: 1 }
    // ============================================================================
    // ACT
    // ============================================================================
    const changed = updateTraderPreference({ type: 'trader-option', name: 'reserve', value: 'true' }, options, hidden)
    const names = updateTraderPreference({ type: 'trader-hide-name', name: 'Oil', value: 'true' }, options, hidden)
    const cleared = updateTraderPreference({ type: 'trader-unhide-all' }, options, hidden)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(changed.value).toEqual({ ...options, reserve: true })
    expect(names.value).toEqual({ ...hidden, name: ['Ore', 'Oil'] })
    expect(cleared.value).toEqual({ show: false, name: [], container: [], value: -1 })
    expect(hidden.name).toEqual(['Ore'])
    expect(() => updateTraderPreference({ type: 'trader-option', name: 'bad', value: 'true' }, options, hidden)).toThrow()
})

it('updates item fields and rejects invalid reserve values', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { map: { Ore: { notes: 'keep', markup: { value: '110' } } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const updated = updateTraderItem(state, { type: 'trader-reserve', name: 'Ore', value: '2.5' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(updated.map.Ore).toEqual({ ...state.map.Ore, reserveAmount: '2.5' })
    expect(() => updateTraderItem(state, { type: 'trader-reserve', name: 'Ore', value: '-1' })).toThrow()
})
