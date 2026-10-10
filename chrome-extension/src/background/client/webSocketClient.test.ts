import WebSocketClient from './webSocketClient'
import { WebSocketStateCode } from './webSocketInterface'

jest.mock('../../view/components/about/AboutPage', () => ({ VERSION: 'test' }))

it('reproduces the old validator rejecting pasted whitespace', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const url = '  ws://10.211.55.4:6522 '
    // ============================================================================
    // ACT
    // ============================================================================
    const accepted = url.startsWith('ws:')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(accepted).toBe(false)
})

it('connects using a pasted URL after trimming surrounding whitespace', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = global.WebSocket
    const constructor = jest.fn().mockImplementation(() => ({}))
    global.WebSocket = constructor as any
    const client = new WebSocketClient()
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await client.start('  ws://10.211.55.4:6522 ')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(constructor).toHaveBeenCalledWith('ws://10.211.55.4:6522')
        expect(client.getState().code).toBe(WebSocketStateCode.connecting)
    } finally {
        global.WebSocket = original
    }
})
