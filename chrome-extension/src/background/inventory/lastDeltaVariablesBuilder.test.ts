import { LastDeltaVariablesBuilder } from './lastDeltaVariablesBuilder'
import InventoryManager from './inventory'
import ViewSettings from '../settings/viewSettings'

it('keeps the existing scalar deltas without exposing the removed deltaItems variable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const inventory = { meta: { date: 1 }, itemlist: [] }
    const manager = { getList: async () => [inventory], subscribeOnChanged: () => {} } as unknown as InventoryManager
    const settings = { getLast: async () => 1 } as unknown as ViewSettings
    const builder = new LastDeltaVariablesBuilder(settings, manager)
    // ============================================================================
    // ACT
    // ============================================================================
    const variables = await builder.getVariables({})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(variables.find(variable => variable.name === 'deltaItems')).toBeUndefined()
    expect(variables.find(variable => variable.name === 'delta')?.value).toBe('0.00')
})
