import { InventoryVariablesBuilder } from './inventoryVariablesBuilder'
import InventoryManager from './inventory'
import ViewSettings from '../settings/viewSettings'

it('exposes recorded inventory history and the selected session boundary', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const list = [
        { meta: { date: 100 }, itemlist: [{ id: '1', n: 'Ore', q: '1', v: '0.10', c: 'AUCTION' }] },
        { meta: { date: 100 }, log: { class: 'info', message: 'update' } },
        { meta: { date: 100 }, itemlist: [{ id: '1', n: 'Ore', q: '2', v: '0.20', c: 'CARRIED' }] },
        { meta: { date: 101 }, itemlist: null },
    ]
    const manager = { getList: async () => list } as unknown as InventoryManager
    const settings = { getLast: async () => 100 } as unknown as ViewSettings
    const builder = new InventoryVariablesBuilder(manager, settings)

    // ============================================================================
    // ACT
    // ============================================================================
    const variables = await builder.getVariables({ last: { blacklist: ['Ore'], permanentBlacklist: [], peds: [], showMarkup: true } as any, items: { map: { Ore: { markup: { value: '120', unit: '%' } } } } })

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(variables.find(v => v.name === 'inventoryHistory')?.value).toEqual(list)
    expect(variables.find(v => v.name === 'inventorySessionBoundary')?.value).toBe(100)
    expect(variables.find(v => v.name === 'inventorySessionSettings')?.value).toEqual({ blacklist: ['Ore'], permanentBlacklist: [], peds: [], showMarkup: true })
    expect(variables.find(v => v.name === 'inventoryMarkups')?.value).toEqual({ Ore: { value: '120', unit: '%' } })
    expect(variables.find(v => v.name === 'items')?.value).toEqual([
        { name: 'Ore', quantity: 2, value: 0.2, container: 'CARRIED' }
    ])
})
