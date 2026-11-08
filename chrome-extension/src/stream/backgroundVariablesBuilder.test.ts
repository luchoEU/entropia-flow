import { BackgroundVariablesBuilder } from './backgroundVariablesBuilder'

it('publishes client paths and clears them when the client disconnects', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new BackgroundVariablesBuilder(() => 'logo')
    const paths = { storage: 'C:\\Documents\\Entropia Flow\\storage', diagnostics: 'C:\\Documents\\Entropia Flow\\diagnostics' }
    let changes = 0
    builder.onChanged = async () => { changes++ }
    // ============================================================================
    // ACT
    // ============================================================================
    builder.setDesktopPaths(paths)
    const available = await builder.getVariables({})
    builder.setDesktopPaths(null)
    const unavailable = await builder.getVariables({})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(available.find(v => v.name === 'desktopPaths')?.value).toEqual(paths)
    expect(unavailable.find(v => v.name === 'desktopPaths')?.value).toBeNull()
    expect(changes).toBe(2)
})
