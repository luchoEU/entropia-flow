interface CountdownState { status: string; monitoring: boolean; avatar?: string; nextRefreshAt?: number }

interface StandaloneAccountStatus extends CountdownState { message?: string }

/** Format only a real scheduled refresh; no countdown exists in unscheduled states. */
function accountRefreshCountdown(account: CountdownState | undefined, now: number): string {
    if (!account?.avatar || !account.monitoring || !['waiting', 'connected', 'error'].includes(account.status) ||
        typeof account.nextRefreshAt !== 'number' || !Number.isFinite(account.nextRefreshAt)) return ''
    const seconds = Math.max(0, Math.ceil((account.nextRefreshAt - now) / 1000))
    if (seconds === 0) return 'Next refresh: due now'
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor(seconds % 3600 / 60)
    const remainder = seconds % 60
    const time = hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}` : `${minutes}:${String(remainder).padStart(2, '0')}`
    return `Next refresh in ${time}`
}

function standaloneStatusMessage(account: StandaloneAccountStatus, now: number): string {
    const countdown = accountRefreshCountdown(account, now)
    switch (account.status) {
        case 'signed-out': return account.message || 'Sign in to refresh inventory.'
        case 'signing-in': return 'Signing in…'
        case 'sign-in-required': return account.message || 'Sign in required.'
        case 'refreshing': return 'Refreshing inventory…'
        case 'error': return [account.message || 'Inventory refresh failed.', countdown].filter(Boolean).join(' — ')
        case 'paused': return 'Monitoring paused.'
        case 'waiting': return account.monitoring ? countdown || 'Waiting for next refresh.' : 'Monitoring paused.'
        case 'connected': return account.monitoring ? countdown || 'Connected.' : 'Monitoring paused.'
        default: return account.message || 'Account status unavailable.'
    }
}

export { accountRefreshCountdown, standaloneStatusMessage }
export type { CountdownState, StandaloneAccountStatus }
