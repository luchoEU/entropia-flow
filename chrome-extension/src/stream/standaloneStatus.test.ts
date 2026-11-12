import { StandaloneStatusVariablesBuilder } from './standaloneStatus'
import { DEFAULT_ACCOUNT_STATUS_MODULE } from './defaultFormulaModules'
import { evaluateSharedModules } from '../background/client/sharedFormulaModules'

describe('standalone status variables', () => {
    const values = async (source: StandaloneStatusVariablesBuilder): Promise<Record<string, any>> => {
        const raw: Record<string, any> = Object.fromEntries((await source.getVariables({})).map(entry => [entry.name, entry.value]))
        const account: any = evaluateSharedModules([DEFAULT_ACCOUNT_STATUS_MODULE], raw).outputs.accountStatus
        return { ...raw, message: account.statusMessage, avatar: account.accountAvatar }
    }

    it('publishes the verified avatar and a live countdown from the real deadline', async () => {
        // ARRANGE
        let now = 5000
        const source = new StandaloneStatusVariablesBuilder(() => now)
        source.setAccount({ status: 'waiting', monitoring: true, avatar: 'Full Avatar', nextRefreshAt: 125000 })
        // ACT / ASSERT
        expect(await values(source)).toMatchObject({ message: 'Next refresh in 2:00', avatar: 'Full Avatar' })
        now = 64500
        expect((await values(source)).message).toBe('Next refresh in 1:01')
        now = 125000
        expect((await values(source)).message).toBe('Next refresh: due now')
    })

    it('exposes the raw account state and observation time', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = new StandaloneStatusVariablesBuilder(() => 5000)
        source.setAccount({ status: 'waiting', monitoring: true, avatar: 'Avatar', nextRefreshAt: 65000 })
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await values(source)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.accountStatusSource).toEqual({ status: 'waiting', monitoring: true, avatar: 'Avatar', nextRefreshAt: 65000, message: '' })
        expect(result.currentTime).toBe(5000)
        expect((await source.getVariables({})).map(entry => entry.name)).not.toEqual(expect.arrayContaining(['message', 'avatar']))
    })

    it('describes unscheduled states and retains errors with scheduled retries', async () => {
        // ARRANGE
        const source = new StandaloneStatusVariablesBuilder(() => 5000)
        const account = { monitoring: true, avatar: 'Full Avatar' }
        // ACT / ASSERT
        for (const [status, expected] of [
            ['signing-in', 'Signing in'], ['signed-out', 'Sign in'], ['paused', 'paused'],
            ['refreshing', 'Refreshing'], ['waiting', 'Waiting'], ['connected', 'Connected'],
            ['sign-in-required', 'Sign in'],
        ]) {
            source.setAccount({ ...account, status })
            expect((await values(source)).message).toContain(expected)
        }
        source.setAccount({ ...account, status: 'error', message: 'Refresh failed.', nextRefreshAt: 65000 })
        expect((await values(source)).message).toBe('Refresh failed. — Next refresh in 1:00')
        source.setAccount({ ...account, status: 'waiting', monitoring: false, nextRefreshAt: 65000 })
        expect((await values(source)).message).toContain('paused')
    })

    it('retains the saved avatar without a refresh countdown when signed out', async () => {
        // ARRANGE
        const source = new StandaloneStatusVariablesBuilder(() => 0)
        // ACT / ASSERT
        for (const status of ['signed-out', 'signing-in', 'sign-in-required']) {
            source.setAccount({ status, avatar: 'Old Avatar', monitoring: true, nextRefreshAt: 10000 })
            const value = await values(source)
            expect(value.avatar).toBe('Old Avatar')
            expect(value.message).not.toContain('Next refresh')
        }
    })
})

it('exposes resolved desktop paths and handles unavailable desktop APIs', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const host = globalThis as any
    const previous = { os: host.NL_OS, path: host.NL_PATH, native: host.Neutralino }
    const source = new StandaloneStatusVariablesBuilder()
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        host.NL_OS = 'Darwin'; host.NL_PATH = '/Applications/Client Folder'
        const mac = Object.fromEntries((await source.getVariables({})).map(item => [item.name, item.value]))
        host.NL_OS = 'Windows'; host.NL_PATH = 'C:\\Client'
        host.Neutralino = { os: { getPath: async () => 'C:\\Users\\Me\\Documents' } }
        const windows = Object.fromEntries((await source.getVariables({})).map(item => [item.name, item.value]))
        host.Neutralino.os.getPath = async () => { throw new Error('unavailable') }
        const unavailable = Object.fromEntries((await source.getVariables({})).map(item => [item.name, item.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(mac.desktopPaths).toEqual({ storage: '/Applications/Client Folder/storage', diagnostics: '/Applications/Client Folder/diagnostics' })
        expect(windows.desktopPaths).toEqual({ storage: 'C:\\Users\\Me\\Documents\\Entropia Flow\\storage', diagnostics: 'C:\\Users\\Me\\Documents\\Entropia Flow\\diagnostics' })
        expect(unavailable.desktopPaths).toBeNull()
    } finally { host.NL_OS = previous.os; host.NL_PATH = previous.path; host.Neutralino = previous.native }
})
