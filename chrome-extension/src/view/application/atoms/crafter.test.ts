import { createStore } from 'jotai'
import { blueprintsAtom, craftWebDataAtom, loadCraftBlueprintAtom, setBlueprintStaredAtom } from './craft'
import { crafterCatalogStatusAtom, receiveCrafterCatalogAtom, requestCrafterCatalogAtom } from './crafter'
import messages from '../../services/api/messages'
import { loadFromWebMultiple } from '../../../web/loader'

jest.mock('../../services/api/messages', () => ({ __esModule: true, default: { requestBlueprintList: jest.fn(() => true) } }))
jest.mock('../../../web/loader', () => ({ loadFromWebMultiple: jest.fn() }))

it('retains catalog cache on errors and actually requests again on retry', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(craftWebDataAtom, { simpleBlueprintList: ['Basic Blueprint'] })
    // ============================================================================
    // ACT
    // ============================================================================
    store.set(receiveCrafterCatalogAtom, { error: 'Offline' })
    store.set(requestCrafterCatalogAtom)
    store.set(receiveCrafterCatalogAtom, { blueprints: [] })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(craftWebDataAtom)?.simpleBlueprintList).toEqual(['Basic Blueprint'])
    expect(messages.requestBlueprintList).toHaveBeenCalled()
    expect(store.get(crafterCatalogStatusAtom).error).toBeDefined()
})

it('preserves a cached recipe while refresh fails and deduplicates concurrent loads', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    const cached = { value: { name: 'Basic Blueprint', materials: [] }, link: { text: 'Cache', href: 'https://example.com' } } as any
    store.set(blueprintsAtom, { 'Basic Blueprint': { web: { blueprint: { data: cached } } } })
    let release!: () => void
    const wait = new Promise<void>(resolve => { release = resolve })
    jest.mocked(loadFromWebMultiple).mockImplementation((async function* () {
        yield { loading: { source: 'Test' } }
        await wait
        yield { errors: [{ message: 'Offline', href: '' }] }
    }) as any)
    // ============================================================================
    // ACT
    // ============================================================================
    const first = store.set(loadCraftBlueprintAtom, 'Basic Blueprint')
    const second = store.set(loadCraftBlueprintAtom, 'Basic Blueprint')
    release()
    await Promise.all([first, second])
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loadFromWebMultiple).toHaveBeenCalledTimes(1)
    const result = store.get(blueprintsAtom)['Basic Blueprint'].web!.blueprint
    expect(result.data).toEqual(cached)
    expect(result.loading).toBeUndefined()
    expect(result.errors?.[0].message).toBe('Offline')
})

it('keeps a catalog-only favorite visible to the legacy favorites list without a recipe', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(blueprintsAtom, {})
    // ============================================================================
    // ACT
    // ============================================================================
    store.set(setBlueprintStaredAtom, 'Catalog Blueprint', true)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(blueprintsAtom)['Catalog Blueprint']).toBeDefined()
})
