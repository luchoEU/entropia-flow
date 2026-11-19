import { describe, expect, it, jest, beforeEach } from '@jest/globals'
import { createStore } from 'jotai'
import { processGameLogAtom, currentGameLogDataAtom, _resetNotifiedMessagesForTest } from './gameLog'
import { tradeAtom, setTradeStateAtom } from './trade'
import { isFeatureEnabledAtom } from './settings'
import { emptyGameLogData, GameLogTrade } from '../../../background/client/gameLogData'
import { Feature } from '../state/settings'
import { createListNotification } from '../../../common/notifications'

// Mock createListNotification
const mockCreateListNotification = jest.fn()
jest.mock('../../../common/notifications', () => ({
    __esModule: true,
    createListNotification: (...args: any[]) => mockCreateListNotification(...args)
}))

// Mock isFeatureEnabledAtom to return true for client feature
jest.mock('./settings', () => ({
    __esModule: true,
    isFeatureEnabledAtom: () => require('jotai').atom(true)
}))

describe('Trade Notification Deduplication Tests', () => {
    beforeEach(() => {
        jest.clearAllMocks()
        _resetNotifiedMessagesForTest()
    })

    it('asserts that a notification is triggered for a new matching trade message', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()

        // Set up notification filter "wts"
        store.set(tradeAtom, {
            lastMessageCheckSerial: 0,
            notifications: [{ time: '1', filter: 'wts' }]
        })

        const gameLogData = {
            ...emptyGameLogData(),
            trade: [
                { serial: 1, time: 1000, channel: 'trade', player: 'John', message: 'WTS Chrono' }
            ]
        }

        // ============================================================================
        // ACT
        // ============================================================================
        await store.set(processGameLogAtom, gameLogData)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(mockCreateListNotification).toHaveBeenCalledTimes(1)
        expect(mockCreateListNotification.mock.calls[0][1]).toBe('New Trade Matches: wts')
    })

    it('reproduces the bug / asserts the fix: repeated trade messages from the same player with the same message do NOT trigger multiple notifications', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()

        // Set up notification filter "wts"
        store.set(tradeAtom, {
            lastMessageCheckSerial: 0,
            notifications: [{ time: '1', filter: 'wts' }]
        })

        // Message 1 (first occurrence)
        const gameLogData1 = {
            ...emptyGameLogData(),
            trade: [
                { serial: 1, time: 1000, channel: 'trade', player: 'John', message: 'WTS Chrono' }
            ]
        }

        // ============================================================================
        // ACT - Step 1: Process first message (should notify)
        // ============================================================================
        await store.set(processGameLogAtom, gameLogData1)
        expect(mockCreateListNotification).toHaveBeenCalledTimes(1)
        mockCreateListNotification.mockClear()

        // Message 2 (repeated occurrence with new serial, representing John reposting)
        // Note: the background client filters out the old message, so only the new serial is in the list
        const gameLogData2 = {
            ...emptyGameLogData(),
            trade: [
                { serial: 2, time: 1005, channel: 'trade', player: 'John', message: 'WTS Chrono' }
            ]
        }

        // ============================================================================
        // ACT - Step 2: Process repeated message
        // ============================================================================
        await store.set(processGameLogAtom, gameLogData2)

        // ============================================================================
        // ASSERT
        // ============================================================================
        // The fix asserts that mockCreateListNotification should NOT be called again
        // (Without the fix/under the bug, it would be called, so this test asserts the correct behavior)
        expect(mockCreateListNotification).not.toHaveBeenCalled()
    })
    it('notifies for selling and buying alternatives', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const store = createStore()
        store.set(tradeAtom, { lastMessageCheckSerial: 0, notifications: [
            { time: '1', filter: 'WTS oil' }, { time: '2', filter: 'wtb ore' }
        ] })
        const gameLogData = { ...emptyGameLogData(), trade: [
            { serial: 1, time: 1000, channel: 'trade', player: 'John', message: 'Selling oil' },
            { serial: 2, time: 1001, channel: 'trade', player: 'Jane', message: 'Buying ore' }
        ] }
        // ============================================================================
        // ACT
        // ============================================================================
        await store.set(processGameLogAtom, gameLogData)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(mockCreateListNotification.mock.calls.map(call => call[1])).toEqual([
            'New Trade Matches: WTS oil', 'New Trade Matches: wtb ore'
        ])
    })
})
