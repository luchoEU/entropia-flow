import React from 'react'
import { render, screen } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import HunterDashboard from './HunterDashboard'
import { streamRenderDataAtom } from '../../application/atoms/stream'
import { calculateInventorySessionChanges } from '../../application/helpers/inventorySessionChanges'

jest.mock('../client/ClientConnectionRetry', () => () => null)

describe('Hunter stream data', () => {
    it('shows a clear error when the required module is unavailable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(streamRenderDataAtom, { commonData: { sharedModuleErrors: { inventoryChanges: 'module failed' } }, layoutData: {}, layouts: {} })
        // ============================================================================
        // ACT
        // ============================================================================
        render(<Provider store={store}><HunterDashboard /></Provider>)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByRole('alert').textContent).toContain('module failed')
        expect(screen.queryByText('Delta')).toBeNull()
    })

    it('shows separated auction activity and the remaining hunting delta', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c = 'CARRIED') => ({ id: n, n, q, v, c })
        const inventoryChanges = calculateInventorySessionChanges([
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '2.00', 'AUCTION'), item('PED Card', '1', '10.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', '15.00'), item('Loot', '1', '3.00')] }
        ], 1, {}, {})
        const store = createStore()
        store.set(streamRenderDataAtom, { commonData: { inventoryChanges, inventoryMarkups: {}, inventorySessionSettings: {} } as any, layoutData: {}, layouts: {} })
        // ============================================================================
        // ACT
        // ============================================================================
        render(<Provider store={store}><HunterDashboard /></Provider>)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByText('3.00 PED')).toBeTruthy()
        expect(screen.getByText('Ore (-1)')).toBeTruthy()
        expect(screen.getByText('5.00')).toBeTruthy()
    })
})
