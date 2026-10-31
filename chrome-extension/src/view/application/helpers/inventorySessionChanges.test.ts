import { calculateInventorySessionChanges } from './inventorySessionChanges'
import { Inventory } from '../../../common/state'

const item = (n: string, q: string, v: string, c = 'CARRIED') => ({ id: n, n, q, v, c })

describe('shared inventory session changes', () => {
    it('uses legacy differences and applies exclusions and markup', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history: Inventory[] = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '1.00'), item('Oil', '1', '1.00')] },
            { meta: { date: 2 }, itemlist: [item('Ore', '2', '2.00'), item('Oil', '2', '2.00')] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = calculateInventorySessionChanges(history, 1, { blacklist: ['Oil'], permanentBlacklist: [], peds: [], showMarkup: true }, { Ore: { value: '200', unit: '%' } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.available).toBe(true)
        if (!result.available) throw new Error(result.error)
        expect(result.deltaItems).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'Oil', excluded: true }),
            expect.objectContaining({ name: 'Ore', excluded: false })
        ]))
        expect(result.deltaNoMarkup).toBe(1)
        expect(result.deltaWithMarkup).toBe(2)
    })

    it('reports unavailable when the session baseline is missing', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history: Inventory[] = [{ meta: { date: 2 }, itemlist: [] }]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = calculateInventorySessionChanges(history, 1, {}, {})
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.available).toBe(false)
        expect(result.error).toContain('baseline')
    })
    it('separates sales and their full PED change while retaining other hunting changes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history: Inventory[] = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '2.00', 'AUCTION'), item('PED Card', '1', '10.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', '15.00'), item('Loot', '1', '3.00')] },
            { meta: { date: 3 }, itemlist: [item('PED Card', '1', '14.00'), item('Loot', '1', '3.00')] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = calculateInventorySessionChanges(history, 1, {}, {})
        // ============================================================================
        // ASSERT
        // ============================================================================
        if (!result.available) throw new Error(result.error)
        expect(result.auctionChanges[0].pedChange).toBe(5)
        expect(result.huntingDiff.map(row => row.n)).toEqual(['Loot', 'PED Card'])
        expect(result.huntingDeltaNoMarkup).toBe(2)
    })

    it('reconciles hunting rows across consecutive updates', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history: Inventory[] = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '1.00')] },
            { meta: { date: 2 }, itemlist: [item('Ore', '4', '4.00')] },
            { meta: { date: 3 }, itemlist: [item('Ore', '2', '2.00')] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = calculateInventorySessionChanges(history, 1, {}, {})
        // ============================================================================
        // ASSERT
        // ============================================================================
        if (!result.available) throw new Error(result.error)
        expect(result.huntingDiff).toHaveLength(1)
        expect(result.huntingDiff[0]).toMatchObject({ n: 'Ore', q: '1', v: '1.00' })
        expect(result.huntingDeltaNoMarkup).toBe(1)
    })

})
