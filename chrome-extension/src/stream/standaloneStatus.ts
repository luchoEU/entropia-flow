import type { StreamBuilderState, StreamVariablesBuilder } from '../background/client/streamVariablesBuilder'
import type { StreamStateVariable } from './data'
import { standaloneStatusMessage, type StandaloneAccountStatus } from './accountRefreshCountdown'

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
        const message = standaloneStatusMessage(account, this.now())
        return [
            { name: 'message', value: message, description: 'status message' },
            { name: 'avatar', value: avatar, description: 'avatar name' },
        ]
    }
}

export { StandaloneStatusVariablesBuilder }
export type { StandaloneAccountStatus }
