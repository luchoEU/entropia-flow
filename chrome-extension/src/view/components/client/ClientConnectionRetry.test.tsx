import React from 'react'
import { fireEvent, render, screen, cleanup, act } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import { connectionAtom } from '../../application/atoms/connection'
import messages from '../../services/api/messages'
import ClientConnectionRetry from './ClientConnectionRetry'

jest.mock('../../services/api/messages', () => ({ __esModule: true, default: { retryWebSocket: jest.fn(), setWebSocketUrl: jest.fn() } }))
afterEach(cleanup)

it.each([
    [true, 'retrying connection...'],
    [false, 'Retry request failed. Reload the extension and try again.']
])('shows feedback when retry delivery is %s', (delivered, expected) => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(connectionAtom, { client: { webSocket: 'ws://localhost:6522', status: 'not connected' } })
    jest.mocked(messages.retryWebSocket).mockReturnValue(delivered)
    render(<Provider store={store}><ClientConnectionRetry /></Provider>)
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'retry' }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(screen.getByRole('status').textContent).toBe(expected)
    expect(messages.retryWebSocket).toHaveBeenCalledWith('ws://localhost:6522')
    expect(screen.getByText('Address: ws://localhost:6522')).toBeTruthy()
})


it('reproduces the previous offline UI hiding retry feedback', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const status = 'retrying...'
    // ============================================================================
    // ACT
    // ============================================================================
    render(<div>{status.startsWith('connected') ? <span>connected</span> : <span>retry</span>}</div>)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(screen.queryByText(status)).toBeNull()
})

it('shows background progress and failure after retry', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(connectionAtom, { client: { webSocket: 'ws://localhost:6522', status: 'not connected' } })
    jest.mocked(messages.retryWebSocket).mockReturnValue(true)
    render(<Provider store={store}><ClientConnectionRetry /></Provider>)
    fireEvent.click(screen.getByRole('button', { name: 'retry' }))
    // ============================================================================
    // ACT
    // ============================================================================
    act(() => store.set(connectionAtom, { client: { webSocket: 'ws://localhost:6522', status: 'Failed to connect. Make sure the client is running.' } }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(screen.getByRole('status').textContent).toContain('Make sure the client is running.')
    expect(screen.getByText('Address: ws://localhost:6522')).toBeTruthy()
})


it('keeps the retry result visible after success until dismissed', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(connectionAtom, { client: { webSocket: '  ws://10.211.55.4:6522 ', status: 'invalid url' } })
    jest.mocked(messages.retryWebSocket).mockReturnValue(true)
    render(<Provider store={store}><ClientConnectionRetry /></Provider>)
    fireEvent.click(screen.getByRole('button', { name: 'retry' }))
    // ============================================================================
    // ACT
    // ============================================================================
    act(() => store.set(connectionAtom, { client: { webSocket: 'ws://10.211.55.4:6522', status: 'connected to ws://10.211.55.4:6522' } }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(messages.retryWebSocket).toHaveBeenCalledWith('ws://10.211.55.4:6522')
    expect(screen.getByText('Address: ws://10.211.55.4:6522')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('connected to')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Address: ws://10.211.55.4:6522')).toBeNull()
})
