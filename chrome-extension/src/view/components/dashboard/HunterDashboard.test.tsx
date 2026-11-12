import React from 'react'
import { render, screen } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import HunterDashboard, { dashboardGlobalsExpandedAtom } from './HunterDashboard'
import { streamRenderDataAtom } from '../../application/atoms/stream'
import { evaluateSharedModules } from '../../../background/client/sharedFormulaModules'
import { initialSharedModules } from '../../../stream/defaultFormulaModules'

jest.mock('../client/ClientConnectionRetry', () => () => null)

describe('Hunter stream data', () => {
    it('shows a clear error when the required module is unavailable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(streamRenderDataAtom, { commonData: { sharedModuleErrors: { hunterItems: 'module failed' } }, layoutData: {}, layouts: {} })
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

    it('reads game-log and inventory presentation from their modules', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(dashboardGlobalsExpandedAtom, true)
        store.set(streamRenderDataAtom, { commonData: {
            hunterItems: { selectedOutput: { available: true, incomplete: false, huntingDiff: [], auctionChanges: [], huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0 }, selectedError: '' },
            inventorySettings: { markupSettings: {} }, inventorySessionSettings: {},
            currentInventory: { snapshotAvatar: 'Alice' },
            gameLogStats: { statsSourceAvailable: true, statistics: { killsStats: { count: 7 } } },
            gameLogEvents: { sourceAvailable: true, globalEvents: [{ player: 'Alice', name: 'Atrox', value: 42, time: 1, type: 'Loot' }, { player: 'Bob', name: 'Other', value: 50, time: 2, type: 'Loot' }] },
        } as any, layoutData: {}, layouts: {} })
        // ============================================================================
        // ACT
        // ============================================================================
        render(<Provider store={store}><HunterDashboard /></Provider>)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByText('7')).toBeTruthy()
        expect(screen.getByText('Atrox')).toBeTruthy()
        expect(screen.queryByText('Other')).toBeNull()
        expect(screen.queryByRole('alert')).toBeNull()
    })

    it('reports unavailable game-log modules instead of presenting an invented kill count', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(streamRenderDataAtom, { commonData: {
            hunterItems: { selectedOutput: { available: true, incomplete: false, huntingDiff: [], auctionChanges: [], huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0 }, selectedError: '' },
            inventorySettings: { markupSettings: {} }, inventorySessionSettings: {}, sharedModuleErrors: { gameLogStats: 'Statistics module failed' }
        } as any, layoutData: {}, layouts: {} })
        // ============================================================================
        // ACT
        // ============================================================================
        render(<Provider store={store}><HunterDashboard /></Provider>)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(screen.getByRole('alert').textContent).toContain('Statistics module failed')
        expect(screen.getByText('—')).toBeTruthy()
    })

    it('shows separated auction activity and the remaining hunting delta', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c = 'CARRIED') => ({ id: n, n, q, v, c })
        const history = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '2.00', 'AUCTION'), item('PED Card', '1', '10.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', '15.00'), item('Loot', '1', '3.00')] }
        ]
        const inventoryChanges = evaluateSharedModules(initialSharedModules(), { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} }).outputs.inventoryChanges
        const store = createStore()
        store.set(streamRenderDataAtom, { commonData: { hunterInventoryModuleId: 'myInventory', myInventory: inventoryChanges, hunterItems: { selectedOutput: inventoryChanges, selectedError: '' }, inventorySettings: { markupSettings: {} }, gameLogStats: { statsSourceAvailable: true, statistics: { killsStats: { count: 0 } } }, gameLogEvents: { sourceAvailable: true, globalEvents: [] }, inventorySessionSettings: {} } as any, layoutData: {}, layouts: {} })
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
