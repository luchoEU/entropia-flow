import { fetchJson } from './fetch'
import { EntropiaNexus } from './nexus'
import { refreshCrafterRecipeItems } from '../stream/crafterStorage'

jest.mock('./fetch', () => ({ fetchJson: jest.fn() }))
jest.mock('./loader', () => ({ mapResponse: async (response: Promise<any>, mapper: (value: any) => Promise<any>) => {
    const fetched = await response
    return fetched.ok ? mapper(fetched.result) : { ok: false }
} }))

it('resolves a generic blueprint material type using the material API', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const fetchMock = jest.mocked(fetchJson)
    fetchMock.mockReset()
    fetchMock.mockResolvedValueOnce({ ok: true, result: { Properties: { Type: 'Refined Enmatter' } } })
    const blueprintMaterial = { name: 'Chalmon', type: 'Material', quantity: 1, value: 0.94, url: 'https://api.entropianexus.com/items/materials/Chalmon' }

    // ============================================================================
    // ACT
    // ============================================================================
    const result = await new EntropiaNexus().loadItem('Chalmon', blueprintMaterial)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(fetchMock).toHaveBeenCalledWith('https://api.entropianexus.com/materials/Chalmon')
    expect(result.data?.type).toBe('Refined Enmatter')
})

it('preserves the generic type when material lookup fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const fetchMock = jest.mocked(fetchJson)
    fetchMock.mockReset()
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404 })
    const blueprintMaterial = { name: 'Chalmon', type: 'Material', quantity: 1, value: 0.94, url: 'https://api.entropianexus.com/materials/434' }

    // ============================================================================
    // ACT
    // ============================================================================
    const result = await new EntropiaNexus().loadItem('Chalmon', blueprintMaterial)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.data?.type).toBe('Material')
})

it('refreshes effective recipe items and reports partial failures after other items finish', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const blueprint = { user: { materials: [{ name: 'Ore' }, { name: 'Ore' }, { name: 'Powder' }] }, web: { blueprint: { data: { value: { item: { name: 'Product' }, materials: [{ name: 'Old' }] } } } } }
    const load = jest.fn(async (name: string) => { if (name === 'Ore') throw new Error('offline') })

    // ============================================================================
    // ACT
    // ============================================================================
    const refresh = refreshCrafterRecipeItems(blueprint, load)

    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(refresh).rejects.toThrow('Could not refresh item data: Ore')
    expect(load.mock.calls.map(([name]) => name)).toEqual(['Ore', 'Powder', 'Product'])
})

it('loads usage when a blueprint has no product metadata', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const fetchMock = jest.mocked(fetchJson)
    fetchMock.mockReset()
    const ingredient = { Name: 'Ore', Properties: { Type: 'Material', Economy: { MaxTT: 1 } }, Links: { $Url: 'items/Ore' } }
    const blueprint = { Name: 'Example Blueprint', Properties: { Type: 'Blueprint', Level: 1 }, Profession: { Name: 'Engineer' }, Product: null, Materials: [{ Item: ingredient, Amount: 3 }] }
    fetchMock.mockResolvedValueOnce({ ok: true, result: { Blueprints: [blueprint], RefiningRecipes: [] } })

    // ============================================================================
    // ACT
    // ============================================================================
    const result = await new EntropiaNexus().loadUsage('Ore')

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.ok).toBe(true)
    expect(result.data?.blueprints).toEqual([expect.objectContaining({ name: 'Example Blueprint', item: undefined, materials: [expect.objectContaining({ name: 'Ore', quantity: 3 })] })])
    expect(result.data?.refinings).toEqual([])
})
