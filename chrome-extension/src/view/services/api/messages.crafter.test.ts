import messages from './messages'
import { MSG_NAME_REQUEST_BLUEPRINT_LIST, MSG_NAME_STREAM_ACTION_RESULT, MSG_NAME_TRADER_ACTION } from '../../../common/const'

const mockSend = jest.fn()
const mockSendConnected = jest.fn()
let mockHandlers: Record<string, (message: any) => Promise<void>>
jest.mock('../../../chrome/chromeMessages', () => ({ ChromeMessagesClient: jest.fn().mockImplementation((_register, _port, handlers) => { mockHandlers = handlers; return { send: mockSend, sendConnected: mockSendConnected } }) }))
afterEach(() => { jest.useRealTimers(); jest.clearAllMocks() })

it('delivers the catalog request after startup messages leave the pending slot', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.useFakeTimers()
    mockSend.mockReturnValueOnce(false).mockReturnValueOnce(true)
    const receive = async () => {}
    messages.initMessageClient(receive, receive, receive, receive)
    // ============================================================================
    // ACT
    // ============================================================================
    const delivered = messages.requestBlueprintList()
    await jest.advanceTimersByTimeAsync(250)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(await delivered).toBe(true)
    expect(mockSend).toHaveBeenCalledTimes(2)
    expect(mockSend).toHaveBeenLastCalledWith(MSG_NAME_REQUEST_BLUEPRINT_LIST)
})

it('bounds retries when the background connection remains unavailable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.useFakeTimers()
    mockSend.mockReturnValue(false)
    const receive = async () => {}
    messages.initMessageClient(receive, receive, receive, receive)
    // ============================================================================
    // ACT
    // ============================================================================
    const delivered = messages.requestBlueprintList()
    await jest.advanceTimersByTimeAsync(1000)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(await delivered).toBe(false)
    expect(mockSend).toHaveBeenCalledTimes(5)
})

it('returns the recipe confirmed for the matching request', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    mockSendConnected.mockReturnValue(true)
    const receive = async () => {}
    messages.initMessageClient(receive, receive, receive, receive)
    const recipe = { data: { value: { materials: [{ name: 'Ore', quantity: 1 }] } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const result = messages.saveTraderActionConfirmed({ type: 'crafter-recipe-load', name: 'Widget Blueprint' })
    const [messageName, request] = mockSendConnected.mock.calls[0]
    await mockHandlers[MSG_NAME_STREAM_ACTION_RESULT]({ requestId: request.requestId, recipe })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(messageName).toBe(MSG_NAME_TRADER_ACTION)
    expect(await result).toEqual({ recipe })
})
