import { Inventory, ItemData } from '../../../common/state'
import { compareInventoryUpdates } from './inventoryAuction'

const item = (n: string, q: string, v: string, c = 'CARRIED'): ItemData => ({ id: n, n, q, v, c })
const snapshot = (date: number, itemlist: ItemData[]): Inventory => ({ meta: { date }, itemlist })

describe('inventory update auction attribution', () => {
    it('assigns one full PED Card change to multiple sales in a mixed update', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history = [snapshot(1, [item('Ore', '2', '2.00', 'AUCTION'), item('Oil', '1', '1.00', 'AUCTION'), item('PED Card', '1', '10.00')]),
            snapshot(2, [item('PED Card', '1', '15.00'), item('Loot', '1', '3.00')])]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = compareInventoryUpdates(history, 1)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.auctionChanges).toHaveLength(1)
        expect(result.auctionChanges[0].items.map(row => row.n)).toEqual(['Oil', 'Ore'])
        expect(result.auctionChanges[0].pedChange).toBe(5)
        expect(result.updates[0].huntingChanges.map(row => row.n)).toEqual(['Loot'])
    })

    it.each([['10.00', 0], ['8.00', -2]])('records a PED change of %s correctly', (newPed, expected) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history = [snapshot(1, [item('Ore', '1', '1.00', 'AUCTION'), item('PED Card', '1', '10.00')]), snapshot(2, [item('PED Card', '1', newPed)])]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = compareInventoryUpdates(history, 1)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.auctionChanges[0].pedChange).toBe(expected)
    })

    it('does not treat transfers or unrelated PED changes as sales', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history = [snapshot(1, [item('Ore', '1', '1.00', 'AUCTION'), item('PED Card', '1', '10.00')]),
            snapshot(2, [item('Ore', '1', '1.00'), item('PED Card', '1', '12.00')]),
            snapshot(3, [item('Ore', '1', '1.00'), item('PED Card', '1', '13.00')])]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = compareInventoryUpdates(history, 1)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.auctionChanges).toEqual([])
        expect(result.updates.map(update => update.huntingChanges.find(row => row.n === 'PED Card')?.v)).toEqual(['2.00', '1.00'])
    })

    it('retains duplicate timestamps and reports gaps instead of attributing across invalid snapshots', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history: Inventory[] = [snapshot(1, []), snapshot(2, [item('Ore', '1', '1.00', 'AUCTION')]),
            { meta: { date: 2 }, itemlist: undefined }, snapshot(2, []), snapshot(3, [])]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = compareInventoryUpdates(history, 1)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.incomplete).toBe(true)
        expect(result.auctionChanges).toEqual([])
        expect(result.updates.map(update => update.historyIndex)).toEqual([1, 4])
    })
})
