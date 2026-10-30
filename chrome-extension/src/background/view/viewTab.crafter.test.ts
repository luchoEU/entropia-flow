import ViewTabManager from './viewTab'
import { loadBlueprintList } from '../../web/nexus.background'
import { MSG_NAME_BLUEPRINT_LIST } from '../../common/const'

jest.mock('../../web/nexus.background', () => ({ loadBlueprintList: jest.fn() }))

it('serves requested catalog loads even when startup loading is disabled', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const manager = new ViewTabManager({} as any, {} as any, {} as any, false)
    const sender = { send: jest.fn() }
    jest.mocked(loadBlueprintList).mockResolvedValue(['Basic Blueprint'])
    // ============================================================================
    // ACT
    // ============================================================================
    await manager.refreshBlueprintList(sender)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(sender.send).toHaveBeenNthCalledWith(1, MSG_NAME_BLUEPRINT_LIST, { loading: true })
    expect(sender.send).toHaveBeenLastCalledWith(MSG_NAME_BLUEPRINT_LIST, { blueprints: ['Basic Blueprint'], refreshedAt: expect.any(Number) })
})

it('reports empty extraction as an error instead of replacing the catalog', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const manager = new ViewTabManager({} as any, {} as any, {} as any, false)
    const sender = { send: jest.fn() }
    jest.mocked(loadBlueprintList).mockResolvedValue([])
    // ============================================================================
    // ACT
    // ============================================================================
    await manager.refreshBlueprintList(sender)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(sender.send).toHaveBeenLastCalledWith(MSG_NAME_BLUEPRINT_LIST, { error: expect.stringContaining('unavailable') })
})
