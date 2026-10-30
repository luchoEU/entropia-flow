import { createStore } from 'jotai'
import { advanceCrafterSessionsAtom, crafterBudgetAtom, crafterSessionsAtom, requestCrafterSessionAtom, saveCrafterRecipeAtom, setCrafterMaterialOverrideAtom } from './crafterDetail'
import { activeSessionAtom, blueprintsAtom } from './craft'
import { inventoryListAtom } from './history'
import { itemsMapAtom } from './items'
import { featuresAtom, sheetAccessAtom } from './settings'
import { Feature } from '../state/settings'
import messages from '../../services/api/messages'
import sheets from '../../services/api/sheets/sheets'

jest.mock('../../services/api/messages', () => ({ __esModule: true, default: { requestRefresh: jest.fn(() => true) } }))
jest.mock('../../services/api/sheets/sheets', () => ({ __esModule: true, default: { loadBudgetSheet: jest.fn() } }))
const snapshot = (date: number, q = '5') => [{ itemlist: [{ id: '1', n: 'Iron', q, v: String(Number(q) * .01), c: 'CARRIED' }], meta: { date } }]
beforeEach(() => { localStorage.clear(); jest.clearAllMocks(); jest.mocked(messages.requestRefresh).mockReturnValue(true) })

it('waits for genuinely newer inventory before start and end, freezes final snapshot, and clears only the craft session', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(inventoryListAtom, snapshot(100))
    store.set(itemsMapAtom, { Iron: { markup: { value: '150' } } })
    // ============================================================================
    // ACT
    // ============================================================================
    store.set(requestCrafterSessionAtom, 'Test Blueprint', 'start')
    store.set(advanceCrafterSessionsAtom)
    const pending = store.get(crafterSessionsAtom)['Test Blueprint']
    store.set(inventoryListAtom, snapshot(101))
    store.set(advanceCrafterSessionsAtom)
    store.set(itemsMapAtom, { Iron: { markup: { value: '200' } } })
    store.set(requestCrafterSessionAtom, 'Test Blueprint', 'end')
    store.set(inventoryListAtom, snapshot(102, '3'))
    store.set(advanceCrafterSessionsAtom)
    const completed = store.get(crafterSessionsAtom)['Test Blueprint']
    store.set(requestCrafterSessionAtom, 'Test Blueprint', 'clear')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pending.phase).toBe('refreshing-start')
    expect(completed.phase).toBe('complete')
    expect(completed.baseline?.[0].q).toBe('5')
    expect(completed.final?.[0].q).toBe('3')
    expect(completed.prices.Iron.markup.value).toBe('150')
    expect(store.get(activeSessionAtom)).toBeUndefined()
    expect(store.get(inventoryListAtom)[0].meta.date).toBe(102)
    expect(store.get(crafterSessionsAtom)['Test Blueprint']).toBeUndefined()
    expect(messages.requestRefresh).toHaveBeenCalledWith(true)
})

it('makes timeout/delivery failure retryable and prevents concurrent sessions', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(inventoryListAtom, snapshot(100))
    jest.mocked(messages.requestRefresh).mockReturnValue(false)
    // ============================================================================
    // ACT
    // ============================================================================
    store.set(requestCrafterSessionAtom, 'A Blueprint', 'start')
    const failed = store.get(crafterSessionsAtom)['A Blueprint']
    jest.mocked(messages.requestRefresh).mockReturnValue(true)
    store.set(requestCrafterSessionAtom, 'A Blueprint', 'retry')
    store.set(crafterSessionsAtom, { ...store.get(crafterSessionsAtom), 'A Blueprint': { ...store.get(crafterSessionsAtom)['A Blueprint'], requestedAt: Date.now() - 31000 } })
    store.set(inventoryListAtom, snapshot(101))
    store.set(advanceCrafterSessionsAtom)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(failed.phase).toBe('error')
    expect(store.get(crafterSessionsAtom)['A Blueprint'].error).toMatch(/timed out/)
    expect(() => store.set(requestCrafterSessionAtom, 'B Blueprint', 'start')).toThrow(/active session/)
})

it('keeps invalid recipe drafts out of saved data, persists overrides, and resets only the recipe', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(blueprintsAtom, { Test: { chain: 'Iron' } })
    // ============================================================================
    // ACT
    // ============================================================================
    expect(() => store.set(saveCrafterRecipeAtom, 'Test', [{ name: '', quantity: '-1' }])).toThrow()
    store.set(saveCrafterRecipeAtom, 'Test', [{ name: 'Iron', quantity: '2.5' }])
    store.set(setCrafterMaterialOverrideAtom, 'Iron', { type: 'Metal', value: .000001 })
    store.set(saveCrafterRecipeAtom, 'Test', undefined)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(blueprintsAtom).Test.user).toBeUndefined()
    expect(store.get(blueprintsAtom).Test.chain).toBe('Iron')
    expect(store.get(itemsMapAtom).Iron.user?.value).toBe(.000001)
    expect(JSON.parse(localStorage.getItem('craft-blueprints')!).Test.chain).toBe('Iron')
})

it('creates a budget with real values and reads actual totals, retaining cache after failures', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(featuresAtom, [Feature.budget])
    store.set(sheetAccessAtom, { budgetDocumentId: 'doc', googleServiceAccountEmail: 'service', googlePrivateKey: 'key' } as any)
    store.set(blueprintsAtom, { Test: { user: { materials: [{ name: 'Iron', quantity: '2' }] } } })
    store.set(itemsMapAtom, { Iron: { markup: { value: '150' }, user: { name: 'Iron', type: 'Metal', value: .01, valueOnEdit: '' } } })
    const sheet = { getInfo: jest.fn().mockResolvedValue({ total: 42, peds: 12, materials: { Iron: { unitValue: .01, markup: 1.5, current: 30 } } }), getUrl: () => 'https://example.com/sheet' }
    jest.mocked(sheets.loadBudgetSheet).mockResolvedValue(sheet as any)
    // ============================================================================
    // ACT
    // ============================================================================
    await store.set(crafterBudgetAtom, 'Test', 'create')
    const success = store.get(blueprintsAtom).Test.budget!
    jest.mocked(sheets.loadBudgetSheet).mockRejectedValue(new Error('Offline'))
    await store.set(crafterBudgetAtom, 'Test', 'refresh')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(sheets.loadBudgetSheet).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ materials: [{ name: 'Iron', unitValue: .01, markup: 1.5 }] }), true)
    expect(success.sheet?.total).toBe(42)
    expect(success.sheet?.clickMUCost).toBe(.03)
    expect(store.get(blueprintsAtom).Test.budget?.sheet?.total).toBe(42)
    expect(store.get(blueprintsAtom).Test.budget?.errorText).toBe('Offline')
})

it('records signed buy/sell quantities and actual sale fees using the same retry identity', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(featuresAtom, [Feature.budget])
    store.set(sheetAccessAtom, { budgetDocumentId: 'doc', googleServiceAccountEmail: 'service', googlePrivateKey: 'key' } as any)
    store.set(blueprintsAtom, { Test: {} })
    const addLineOnce = jest.fn().mockResolvedValue(undefined)
    jest.mocked(sheets.loadBudgetSheet).mockResolvedValue({ addLineOnce, save: async () => {}, getInfo: async () => ({ total: 0, peds: 0, materials: {} }), getUrl: () => '' } as any)
    // ============================================================================
    // ACT
    // ============================================================================
    await store.set(crafterBudgetAtom, 'Test', 'transaction', { id: 'same-id', material: 'Iron', quantity: 4, ped: 10, fee: 1, kind: 'sell' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(addLineOnce).toHaveBeenCalledWith('same-id', expect.objectContaining({ ped: 9, materials: [{ name: 'Iron', quantity: -4 }] }), expect.any(Array))
})
