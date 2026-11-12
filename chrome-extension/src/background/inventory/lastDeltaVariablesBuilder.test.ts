import { LastDeltaVariablesBuilder } from './lastDeltaVariablesBuilder'
import InventoryManager from './inventory'
import ViewSettings from '../settings/viewSettings'

it('signals source changes without exposing calculated inventory deltas', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let inventoryChanged!: () => Promise<void>
    const manager = { subscribeOnChanged: (callback: () => Promise<void>) => { inventoryChanged = callback } } as unknown as InventoryManager
    const settings = {} as ViewSettings
    const builder = new LastDeltaVariablesBuilder(settings, manager)
    builder.onChanged = jest.fn().mockResolvedValue(undefined)
    // ============================================================================
    // ACT
    // ============================================================================
    const variables = await builder.getVariables({})
    await inventoryChanged()
    await settings.onChanged?.()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(variables).toEqual([])
    expect(builder.onChanged).toHaveBeenCalledTimes(2)
})
