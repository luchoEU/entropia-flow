import type { StreamBuilderState, StreamVariablesBuilder } from '../background/client/streamVariablesBuilder'
import type { StreamStateVariable } from './data'
import { accountRefreshCountdown, type CountdownState } from './accountRefreshCountdown'

interface StandaloneAccountStatus extends CountdownState { message?: string }

/** Standalone-only source; the extension retains its existing status builder. */
class StandaloneStatusVariablesBuilder implements StreamVariablesBuilder {
    public onChanged?: () => Promise<void>
    private account: StandaloneAccountStatus = { status: 'signed-out', monitoring: true }

    constructor(private readonly now: () => number = Date.now) {}

    getName(): string { return 'status' }

    setAccount(account: StandaloneAccountStatus): void {
        this.account = { ...account }
        void this.onChanged?.()
    }

    async getVariables(_state: StreamBuilderState): Promise<StreamStateVariable[]> {
        const account = this.account
        const avatar = ['signed-out', 'signing-in', 'sign-in-required'].includes(account.status) ? '' : account.avatar ?? ''
        const countdown = accountRefreshCountdown(account, this.now())
        let message: string
        switch (account.status) {
            case 'signed-out': message = account.message || 'Sign in to refresh inventory.'; break
            case 'signing-in': message = 'Signing in…'; break
            case 'sign-in-required': message = account.message || 'Sign in required.'; break
            case 'refreshing': message = 'Refreshing inventory…'; break
            case 'error': message = [account.message || 'Inventory refresh failed.', countdown].filter(Boolean).join(' — '); break
            case 'paused': message = 'Monitoring paused.'; break
            case 'waiting': message = account.monitoring ? countdown || 'Waiting for next refresh.' : 'Monitoring paused.'; break
            case 'connected': message = account.monitoring ? countdown || 'Connected.' : 'Monitoring paused.'; break
            default: message = account.message || 'Account status unavailable.'
        }
        return [
            { name: 'message', value: message, description: 'status message' },
            { name: 'avatar', value: avatar, description: 'avatar name' },
        ]
    }
}

export { StandaloneStatusVariablesBuilder }
export type { StandaloneAccountStatus }
