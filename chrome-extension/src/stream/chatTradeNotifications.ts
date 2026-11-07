import type { TradeState } from '../view/application/state/trade'

/** Update the same persisted notification list used by the legacy Trade card. */
export function updateChatTradeNotifications(state: TradeState | undefined, action: { type: 'add' | 'remove'; value: string }, now = new Date().toString()): TradeState {
    const current = state ?? { lastMessageCheckSerial: 0, notifications: [] }
    if (action.type === 'add') {
        if (!action.value.trim()) throw new Error('Enter a search filter before creating a notification.')
        return { ...current, notifications: [...current.notifications, { time: now, filter: action.value }] }
    }
    return { ...current, notifications: current.notifications.filter(notification => notification.time !== action.value) }
}
