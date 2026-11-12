import { describe, expect, it } from '@jest/globals'
import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import layout from '../view/application/helpers/layout/chat-trade.entropiaflow.layout.json'

describe('Chat Trade layout', () => {
  it('filters messages and sorts by the selected column', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const calculate = new Function('gameLogEvents', 'chatTradeFilter', 'chatTradeSort', 'chatTradeAscending', layout.formulaJavaScript)
    const messages = [
      { time: 10, channel: 'Trade', player: 'Zed', message: 'Selling oil' },
      { time: 20, channel: 'Trade', player: 'Amy', message: 'Buying oil' },
      { time: 30, channel: 'Trade', player: 'Bob', message: 'Selling ore' },
    ]
    // ============================================================================
    // ACT
    // ============================================================================
    const result = calculate({ tradeEvents: messages }, 'oil', 'player', 'true')
    const sandboxed = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript, { gameLogEvents: { tradeEvents: messages }, chatTradeFilter: 'oil', chatTradeSort: 'player', chatTradeAscending: 'true' }).map(value => [value.name, value.value]))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.chatTradeView.rows.map((row: {player: string}) => row.player)).toEqual(['Amy', 'Zed'])
    expect(result.chatTradeView.playerNext).toBe('false')
    expect((sandboxed.chatTradeView as any).rows.map((row: { player: string }) => row.player)).toEqual(['Amy', 'Zed'])
  })
})
