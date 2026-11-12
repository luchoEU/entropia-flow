import { describe, expect, it, jest, beforeEach } from '@jest/globals'
import { createStore } from 'jotai'
import { rawInventoryItemsAtom } from './inventory'
import { craftWebDataAtom } from './craft'
import { initializeAppAtom } from './app'
import { itemsMapAtom } from './items'
import { roleAtom } from './role'
import { Role } from '../state/role'
import messagesApi from '../../services/api/messages'

jest.mock('../../services/awaitDefinitionReset', () => ({ awaitDefinitionReset: async () => {} }))

// Mock messagesApi.initMessageClient
const mockInitMessageClient = jest.fn()
jest.mock('../../services/api/messages', () => ({
    __esModule: true,
    default: {
        initMessageClient: (refresh: any, dispatch: any, notification: any, blueprints: any) => 
            mockInitMessageClient(refresh, dispatch, notification, blueprints)
    }
}))

// Mock other initializers to avoid storage/network dependencies
jest.mock('./craft', () => ({
    initializeCraftStateAtom: require('jotai').atom(null, () => {}),
    craftWebDataAtom: require('jotai').atom(undefined)
}))
jest.mock('./last', () => ({
    initializeLastAtom: require('jotai').atom(null, () => {}),
    lastTimestampAtom: require('jotai').atom(0)
}))
jest.mock('./items', () => ({
    initializeItemsAtom: require('jotai').atom(null, () => {}),
    itemsMapAtom: require('jotai').atom({})
}))
jest.mock('./refined', () => ({
    initializeRefinedAtom: require('jotai').atom(null, () => {})
}))
jest.mock('./stream', () => ({
    initializeStreamAtom: require('jotai').atom(null, () => {}),
    setStreamVariablesAtom: require('jotai').atom(null, () => {}),
    setStreamDataAtom: require('jotai').atom(null, () => {}),
    setStreamLayoutsAtom: require('jotai').atom(null, () => {})
}))

describe('Trade Notification Click Handler Tests', () => {
    let originalHash: string

    beforeEach(() => {
        jest.clearAllMocks()
        originalHash = window.location.hash
        window.location.hash = ''
    })

    afterEach(() => {
        window.location.hash = originalHash
    })

    it('verifies that non-trade notifications do NOT change role or hash', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(roleAtom, Role.HUNTER)

        // Initialize the app, which registers the message client handlers
        await store.set(initializeAppAtom)

        // Extract the notification handler passed to initMessageClient
        const notificationHandler = mockInitMessageClient.mock.calls[0][2] as (m: any) => Promise<void>
        expect(notificationHandler).toBeDefined()

        // ============================================================================
        // ACT
        // ============================================================================
        // Simulate a non-trade notification click
        await notificationHandler({ notificationId: 'someOtherNotification-filter' })
        await new Promise(resolve => setTimeout(resolve, 150))

        // ============================================================================
        // ASSERT
        // ============================================================================
        // Role remains HUNTER, and window.location.hash is empty
        expect(store.get(roleAtom)).toBe(Role.HUNTER)
        expect(window.location.hash).toBe('')
    })

    it('asserts the correct behavior: click on notification switches role to ADVANCED and navigates to trade (fails before fix)', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(roleAtom, Role.HUNTER)

        await store.set(initializeAppAtom)

        const notificationHandler = mockInitMessageClient.mock.calls[0][2] as (m: any) => Promise<void>
        expect(notificationHandler).toBeDefined()

        // ============================================================================
        // ACT
        // ============================================================================
        // Simulate a trade notification click
        await notificationHandler({ notificationId: 'entropiaFlowTrading-somefilter' })
        await new Promise(resolve => setTimeout(resolve, 150))

        // ============================================================================
        // ASSERT
        // ============================================================================
        // Correct behavior: role is ADVANCED and path is /trade
        expect(store.get(roleAtom)).toBe(Role.ADVANCED)
        expect(window.location.hash).toBe('#/trade')
    })
})

it('receives catalog messages into shared crafting state', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    const store = createStore()
    await store.set(initializeAppAtom)
    const receive = mockInitMessageClient.mock.calls[0][3] as (m: any) => Promise<void>
    // ============================================================================
    // ACT
    // ============================================================================
    await receive({ blueprints: ['Basic Blueprint'], refreshedAt: 123 })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(craftWebDataAtom)).toEqual({ simpleBlueprintList: ['Basic Blueprint'], refreshedAt: 123 })
})

it('clears previous owned rows when the latest inventory is empty', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    const store = createStore()
    store.set(rawInventoryItemsAtom, [{ data: { n: 'Old Blueprint', q: '1' } }] as any)
    await store.set(initializeAppAtom)
    const receive = mockInitMessageClient.mock.calls[0][0] as (m: any) => Promise<void>
    // ============================================================================
    // ACT
    // ============================================================================
    await receive({ list: [{ itemlist: [], meta: { date: 123 } }] })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(rawInventoryItemsAtom)).toEqual([])
})


it('applies overlay Crafter markup and item overrides to the role data', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    const store = createStore()
    store.set(itemsMapAtom, { Ore: { markup: { value: '100', unit: '%' } } } as any)
    await store.set(initializeAppAtom)
    const dispatch = mockInitMessageClient.mock.calls[0][1] as (m: any) => Promise<void>
    // ============================================================================
    // ACT
    // ============================================================================
    await dispatch({ action: 'hunter-item-action:' + JSON.stringify({ type: 'crafter-markup', name: 'Ore', value: '125', unit: '%' }) })
    await dispatch({ action: 'hunter-item-action:' + JSON.stringify({ type: 'crafter-item-override', name: 'Ore', value: '0.25', unit: 'Ore' }) })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(itemsMapAtom).Ore).toMatchObject({ markup: { value: '125', unit: '%' }, user: { type: 'Ore', value: 0.25 } })
})
