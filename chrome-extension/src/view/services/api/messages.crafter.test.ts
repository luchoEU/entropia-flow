import messages from './messages'
import { MSG_NAME_REQUEST_BLUEPRINT_LIST } from '../../../common/const'

const mockSend = jest.fn()
jest.mock('../../../chrome/chromeMessages', () => ({ ChromeMessagesClient: jest.fn().mockImplementation(() => ({ send: mockSend })) }))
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
