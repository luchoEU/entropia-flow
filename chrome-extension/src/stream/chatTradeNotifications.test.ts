import { updateChatTradeNotifications } from './chatTradeNotifications'

describe('chat trade notifications', () => {
  it('preserves the legacy notification state when adding and removing filters', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const initial = { lastMessageCheckSerial: 8, notifications: [{ time: 'old', filter: 'ore' }] }
    // ============================================================================
    // ACT
    // ============================================================================
    const added = updateChatTradeNotifications(initial, { type: 'add', value: 'oil' }, 'new')
    const removed = updateChatTradeNotifications(added, { type: 'remove', value: 'old' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(removed).toEqual({ lastMessageCheckSerial: 8, notifications: [{ time: 'new', filter: 'oil' }] })
    expect(initial.notifications).toHaveLength(1)
  })
})
