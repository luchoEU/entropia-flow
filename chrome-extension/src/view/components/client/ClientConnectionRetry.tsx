import React, { useState } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { connectionAtom, setConnectionStatusAtom } from '../../application/atoms/connection'
import messages from '../../services/api/messages'

export default function ClientConnectionRetry() {
    const { client } = useAtomValue(connectionAtom)
    const [attempt, setAttempt] = useState<{ url: string, time: string }>()
    const setStatus = useSetAtom(setConnectionStatusAtom)
    const connected = client.status.startsWith('connected')
    return <div className='dashboard-client-retry-feedback'>
        {!connected && <button type='button' className='dashboard-connection-link dashboard-connection-retry'
            onClick={() => {
                const url = client.webSocket.trim()
                setAttempt({ url, time: new Date().toLocaleTimeString() })
                setStatus('retrying connection...')
                if (!messages.retryWebSocket(url)) {
                    setStatus('Retry request failed. Reload the extension and try again.')
                }
            }}>retry</button>}
        {attempt
            ? <div className='dashboard-client-retry-notice'>
                <strong>Connection retry requested at {attempt.time}</strong>
                <span>Address: {attempt.url || '(empty URL)'}</span>
                <span role='status'>{client.status}</span>
                <span>This message stays visible until you dismiss it or leave this dashboard.</span>
                <button type='button' className='dashboard-connection-link dashboard-connection-retry'
                    onClick={() => setAttempt(undefined)}>Dismiss</button>
            </div>
            : !connected && <span className='dashboard-connection-status' role='status'>{client.status}</span>}
    </div>
}
