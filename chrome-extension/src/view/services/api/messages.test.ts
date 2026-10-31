import messages from './messages'
import { PORT_NAME_BACK_VIEW } from '../../../common/const'

describe('confirmed stream action messages', () => {
    it('waits for the matching background acknowledgement', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let onConnect: (port: any) => void = () => {}
        let onMessage: (message: any, port: any) => void = () => {}
        const postMessage = jest.fn()
        const port = { name: PORT_NAME_BACK_VIEW, onMessage: { addListener: (listener: typeof onMessage) => { onMessage = listener } }, postMessage }
        ;(chrome as any).runtime = {
            onConnect: { addListener: (listener: typeof onConnect) => { onConnect = listener } },
            sendMessage: jest.fn((_message, callback) => callback({}))
        }
        const noop = async () => undefined
        messages.initMessageClient(noop, noop, noop, noop)
        // The connection name is part of the application protocol.
        onConnect(port)
        // ============================================================================
        // ACT
        // ============================================================================
        let settled = false
        const pending = messages.requestSetLastConfirmed(true, 42).then(() => { settled = true })
        await Promise.resolve()
        const beforeAck = settled
        const sent = postMessage.mock.calls.find(([message]) => message.name === 'RequestSetLast')?.[0]
        onMessage({ name: 'StreamActionResult', requestId: sent.requestId }, port)
        await pending
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeAck).toBe(false)
        expect(sent.last).toBe(42)
        expect(settled).toBe(true)

        const failed = messages.requestSetLastConfirmed(false, 1)
        const sentRequests = postMessage.mock.calls.filter(([message]) => message.name === 'RequestSetLast')
        const second = sentRequests[sentRequests.length - 1][0]
        onMessage({ name: 'StreamActionResult', requestId: second.requestId, error: 'save failed' }, port)
        await expect(failed).rejects.toThrow('save failed')
    })
})
