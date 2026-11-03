import { sortTraderAuctionRows, traderAuctionRows } from './traderAuctionData'
import type { ItemData } from '../common/state'

it('combines auction rows and absent favorites, then filters and sorts them', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const auction = [{ n: 'Ore', q: '1', v: '2', c: 'AUCTION' }, { n: 'Ore', q: '2', v: '4', c: 'AUCTION' }] as ItemData[]
    const owned = [{ n: 'Oil', q: '4', v: '8', c: 'CARRIED' }] as ItemData[]

    // ============================================================================
    // ACT
    // ============================================================================
    const rows = traderAuctionRows(auction, owned, ['Ore', 'Oil', 'Other'], true, 'o')
    const sorted = sortTraderAuctionRows(rows, 'value', false)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(sorted.map(row => row.n)).toEqual(['Oil', 'Ore', 'Ore', 'Other'])
    expect(sorted[3]).toMatchObject({ q: '0', v: '0.00', c: 'NOT OWNED' })
    expect(traderAuctionRows(auction, owned, ['Oil'], false, 'oil')).toEqual([])
})
