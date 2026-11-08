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
        const avatar = account.avatar ?? ''
        const message = standaloneStatusMessage(account, this.now())
        const host = globalThis as any
        let desktopPaths: { storage: string; diagnostics: string } | null = null
        if (host.NL_OS === 'Darwin' && typeof host.NL_PATH === 'string' && host.NL_PATH) {
            const root = host.NL_PATH.replace(/\/+$/, '')
            desktopPaths = { storage: `${root}/storage`, diagnostics: `${root}/diagnostics` }
        } else if (host.NL_OS === 'Windows' && typeof host.NL_PATH === 'string' && host.NL_PATH && host.Neutralino?.os?.getPath) {
            try {
                const documents = (await host.Neutralino.os.getPath('documents')).replace(/[\\/]+$/, '')
                if (documents) desktopPaths = { storage: `${documents}\\Entropia Flow\\storage`, diagnostics: `${documents}\\Entropia Flow\\diagnostics` }
            } catch { /* The location is unavailable until the OS supplies it. */ }
        }
        return [
            { name: 'message', value: message, description: 'status message' },
            { name: 'avatar', value: avatar, description: 'avatar name' },
            { name: 'desktopPaths', value: desktopPaths, description: 'Desktop storage and diagnostics directories, or null when unavailable' },
        ]
    }
}

export { StandaloneStatusVariablesBuilder }
export type { StandaloneAccountStatus }
