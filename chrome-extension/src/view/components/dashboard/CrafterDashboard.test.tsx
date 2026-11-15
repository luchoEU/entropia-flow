import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server.node'
import LegacyCraftBlueprint from '../craft/CraftBlueprint'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import CrafterDashboard from './CrafterDashboard'
import { blueprintsAtom, craftWebDataAtom, staredAtom } from '../../application/atoms/craft'
import { crafterCatalogStatusAtom, crafterPreferencesAtom } from '../../application/atoms/crafter'
import { rawInventoryItemsAtom } from '../../application/atoms/inventory'
import { inventoryListAtom } from '../../application/atoms/history'
import { connectionAtom } from '../../application/atoms/connection'
import { advanceCrafterSessionsAtom, crafterSessionsAtom } from '../../application/atoms/crafterDetail'
import { itemsMapAtom } from '../../application/atoms/items'
import { featuresAtom, sheetAccessAtom } from '../../application/atoms/settings'
import { Feature } from '../../application/state/settings'
import messages from '../../services/api/messages'
import sheets from '../../services/api/sheets/sheets'
import { loadFromWeb, loadFromWebMultiple } from '../../../web/loader'

jest.mock('../../services/api/messages', () => ({ __esModule: true, default: { requestBlueprintList: jest.fn(() => true), requestRefresh: jest.fn(() => true), retryWebSocket: jest.fn(), saveTraderActionConfirmed: jest.fn() } }))
jest.mock('../../../web/loader', () => ({ loadFromWebMultiple: jest.fn(), loadFromWeb: jest.fn() }))
jest.mock('../../services/api/sheets/sheets', () => ({ __esModule: true, default: { loadBudgetSheet: jest.fn() } }))
beforeEach(() => {
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText: (text: string) => ({ width: text.length * 7 }) } as any)
    const values: Record<string, unknown> = {}
    ;(chrome.storage.local.get as jest.Mock).mockImplementation((key: string, callback: (value: unknown) => void) => callback({ [key]: values[key] }))
    ;(chrome.storage.local.set as jest.Mock).mockImplementation((items: Record<string, unknown>, callback: () => void) => { Object.assign(values, items); callback?.() })
    jest.mocked(messages.saveTraderActionConfirmed).mockImplementation(async action => {
        if (action.type !== 'crafter-recipe-load') return undefined
        let recipe: any
        for await (const response of loadFromWebMultiple([action.name], (() => Promise.resolve({} as any)))) if (response.data || response.errors) recipe = response
        if (recipe?.errors) throw new Error(recipe.errors[0].message)
        return { recipe }
    })
})
afterEach(async () => { await act(async () => {}); cleanup(); localStorage.clear(); jest.clearAllMocks(); jest.restoreAllMocks() })

function setup(path = '/dashboard') {
    const store = createStore()
    store.set(itemsMapAtom, {})
    store.set(crafterSessionsAtom, {})
    store.set(craftWebDataAtom, { simpleBlueprintList: ['Basic Blueprint', 'Other Blueprint'] })
    store.set(crafterCatalogStatusAtom, { loading: false, attempted: true })
    store.set(crafterPreferencesAtom, { scope: 'mine', sort: 'name', ascending: true })
    store.set(inventoryListAtom, [{ itemlist: [], meta: { date: 123 } }] as any)
    store.set(rawInventoryItemsAtom, [{ data: { n: 'Basic Blueprint', q: '2' } }] as any)
    store.set(connectionAtom, { client: { status: 'connected', webSocket: 'ws://localhost' } })
    jest.mocked(loadFromWebMultiple).mockImplementation((async function* (names: string[]) {
        yield { data: { value: { name: names[0], type: 'Component', level: 1, profession: 'Engineer', item: { name: 'Basic' }, materials: [{ name: 'Iron', quantity: 2, value: .01 }] }, link: { text: 'Test', href: 'https://example.com' } } }
    }) as any)
    jest.mocked(loadFromWeb).mockImplementation((async function* (run: any) {
        const result = await run({ loadItem: async () => ({ data: { name: 'Iron', type: 'Metal', value: .01 } }), loadRawMaterials: async () => ({ data: [{ name: 'Ore', quantity: 2 }] }) })
        yield { data: { value: result.data, link: { text: 'Test', href: 'https://example.com/material' } } }
    }) as any)
    render(<Provider store={store}><MemoryRouter initialEntries={[path]}><Routes>
        <Route path='/dashboard' element={<CrafterDashboard />} />
        <Route path='/dashboard/blueprints/:bpName' element={<CrafterDashboard />} />
    </Routes></MemoryRouter></Provider>)
    return store
}

it('searches both scopes, shares favorites, and restores filters on return from a recipe', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup()
    // ============================================================================
    // ACT
    // ============================================================================
    expect(screen.queryByRole('button', { name: 'Other Blueprint ▸' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'all' } })
    fireEvent.change(screen.getByLabelText('Search blueprints'), { target: { value: 'OTHER blue' } })
    fireEvent.click(screen.getByRole('button', { name: 'Favorite Other Blueprint' }))
    fireEvent.click(screen.getByRole('button', { name: 'Other Blueprint ▸' }))
    await screen.findByText('Recipe materials')
    fireEvent.click(screen.getByRole('button', { name: '← Back to results' }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect((screen.getByLabelText('Search blueprints') as HTMLInputElement).value).toBe('OTHER blue')
    expect(screen.getByRole('button', { name: 'Other Blueprint ▸' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Basic Blueprint ▸' })).toBeNull()
    expect(store.get(staredAtom).list).toContain('Other Blueprint')
    expect(loadFromWebMultiple).toHaveBeenCalledTimes(1)
})

it('loads encoded direct detail routes and renders unknown inventory quantities', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Other_Blueprint')
    // ============================================================================
    // ACT
    // ============================================================================
    act(() => { store.set(inventoryListAtom, []); store.set(rawInventoryItemsAtom, []) })
    await screen.findByText('Recipe materials')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(screen.getByRole('heading', { name: 'Other Blueprint' })).toBeTruthy()
    expect(screen.getByText('Ownership unknown · sync inventory to check')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Iron ▸' })).toBeTruthy()
    expect(screen.getByText('0.01')).toBeTruthy()
})

it('keeps cached details visible after errors and retries the actual loader', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Basic_Blueprint')
    await screen.findByText('Recipe materials')
    jest.mocked(loadFromWebMultiple).mockImplementation((async function* () { yield { errors: [{ message: 'Offline', href: '' }] } }) as any)
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'Refresh recipe' }))
    await screen.findByText(/Showing cached recipe/)
    fireEvent.click(screen.getByRole('button', { name: 'Retry recipe' }))
    await waitFor(() => expect(loadFromWebMultiple).toHaveBeenCalledTimes(3))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(screen.getByRole('button', { name: 'Iron ▸' })).toBeTruthy()
    expect(store.get(blueprintsAtom)['Basic Blueprint'].web?.blueprint.data).toBeDefined()
})


it('edits, validates, cancels, and resets local recipe overrides', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Basic_Blueprint')
    await screen.findByText('Recipe materials')
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'Edit recipe' }))
    fireEvent.change(screen.getByLabelText('Material 1 quantity'), { target: { value: '-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save recipe' }))
    expect(screen.getByRole('alert').textContent).toContain('non-negative')
    fireEvent.change(screen.getByLabelText('Material 1 quantity'), { target: { value: '3.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save recipe' }))
    expect(store.get(blueprintsAtom)['Basic Blueprint'].user?.materials[0].quantity).toBe('3.5')
    fireEvent.click(screen.getByRole('button', { name: 'Edit recipe' }))
    fireEvent.change(screen.getByLabelText('Material 1 quantity'), { target: { value: '9' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel editing' }))
    expect(store.get(blueprintsAtom)['Basic Blueprint'].user?.materials[0].quantity).toBe('3.5')
    fireEvent.click(screen.getByRole('button', { name: 'Edit recipe' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reset to web recipe' }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(blueprintsAtom)['Basic Blueprint'].user).toBeUndefined()
})

it('expands materials for shared notes, markup, overrides, breakdowns, and inventory locations', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Basic_Blueprint')
    await screen.findByText('Recipe materials')
    act(() => store.set(rawInventoryItemsAtom, [{ data: { id: 'iron', n: 'Iron', q: '5', v: '.05', c: 'STORAGE (Calypso)' } }] as any))
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'Iron ▸' }))
    fireEvent.change(screen.getByLabelText('Notes for Iron'), { target: { value: 'Keep for crafting' } })
    fireEvent.change(screen.getByLabelText('Markup for Iron'), { target: { value: '120' } })
    fireEvent.change(screen.getByLabelText('Override type for Iron'), { target: { value: 'Custom metal' } })
    fireEvent.change(screen.getByLabelText('Override unit TT for Iron'), { target: { value: '.000001' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save material override' }))
    fireEvent.click(screen.getByRole('button', { name: 'Load raw materials' }))
    await screen.findByText('Ore: 2')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(itemsMapAtom).Iron.notes).toBe('Keep for crafting')
    expect(store.get(itemsMapAtom).Iron.markup.value).toBe('120')
    expect(store.get(itemsMapAtom).Iron.user?.value).toBe(.000001)
    expect(screen.getByText('STORAGE (Calypso)')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Raw materials source: Test' })).toBeTruthy()
})

it('follows recipe chains and returns through breadcrumbs without losing the parent', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Basic_Blueprint')
    await screen.findByText('Recipe materials')
    act(() => store.set(craftWebDataAtom, { simpleBlueprintList: ['Basic Blueprint', 'Iron Blueprint'] }))
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'Iron ▸' }))
    fireEvent.click(screen.getByRole('button', { name: 'Iron Blueprint ▸' }))
    await screen.findByRole('heading', { name: 'Iron Blueprint' })
    fireEvent.click(screen.getByRole('button', { name: 'Basic Blueprint ›' }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(screen.getByRole('heading', { name: 'Basic Blueprint' })).toBeTruthy()
})

it('starts and ends sessions only after fresh inventory and displays the final profit', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Basic_Blueprint')
    await screen.findByText('Recipe materials')
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'Start session' }))
    expect(screen.getByText('Refreshing inventory to start…')).toBeTruthy()
    act(() => { store.set(inventoryListAtom, [{ meta: { date: 124 }, itemlist: [{ id: '1', n: 'Iron', q: '5', v: '.05', c: 'CARRIED' }] }]); store.set(advanceCrafterSessionsAtom) })
    fireEvent.click(screen.getByRole('button', { name: 'End session' }))
    act(() => { store.set(inventoryListAtom, [{ meta: { date: 125 }, itemlist: [{ id: '1', n: 'Iron', q: '3', v: '.03', c: 'CARRIED' }] }]); store.set(advanceCrafterSessionsAtom) })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(screen.getByText('Session complete')).toBeTruthy()
    expect(store.get(crafterSessionsAtom)['Basic Blueprint'].final?.[0].q).toBe('3')
    expect(messages.requestRefresh).toHaveBeenCalledWith(true)
    expect(screen.getByRole('checkbox', { name: 'Include Iron in session' })).toBeTruthy()
})

it('creates a configured sheet budget and shows actual values and the sheet link', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Basic_Blueprint')
    await screen.findByText('Recipe materials')
    jest.mocked(sheets.loadBudgetSheet).mockResolvedValue({ getInfo: async () => ({ total: 42, peds: 12, materials: { Iron: { unitValue: .01, markup: 1.2, current: 6 } } }), getUrl: () => 'https://example.com/sheet' } as any)
    act(() => { store.set(featuresAtom, [Feature.budget]); store.set(sheetAccessAtom, { budgetDocumentId: 'doc', googleServiceAccountEmail: 'account', googlePrivateKey: 'key' } as any) })
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'Create budget' }))
    await screen.findByRole('link', { name: 'Open budget sheet' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(screen.getByText(/Budget total: 42.00 PED/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Record transaction' })).toBeTruthy()
})

it('keeps a catalog-only shared favorite renderable in Legacy before budget data exists', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = createStore()
    store.set(blueprintsAtom, { 'Catalog Blueprint': {} })
    // ============================================================================
    // ACT
    // ============================================================================
    const html = renderToStaticMarkup(<Provider store={store}><MemoryRouter><LegacyCraftBlueprint bpName='Catalog Blueprint' /></MemoryRouter></Provider>)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(html).toContain('Catalog Blueprint')
})

it('edits recipe markup inline with live recalculation and Enter to save', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Basic_Blueprint')
    await screen.findByText('Recipe materials')
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'Edit markup for Iron' }))
    const input = screen.getByRole('textbox', { name: 'Inline markup for Iron' })
    expect((input as HTMLInputElement).value).toBe('100')
    fireEvent.change(input, { target: { value: '150' } })
    expect(store.get(itemsMapAtom).Iron.markup.value).toBe('150')
    expect(screen.getAllByText('0.03 PED').length).toBeGreaterThan(0)
    fireEvent.keyDown(input, { key: 'Enter' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(screen.queryByRole('textbox', { name: 'Inline markup for Iron' })).toBeNull()
    expect(screen.getByText('150%')).toBeTruthy()
})

it('restores both original markup and unit when inline editing is cancelled', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Basic_Blueprint')
    await screen.findByText('Recipe materials')
    await act(async () => { await store.set(itemsMapAtom, { Iron: { markup: { value: '120', unit: '%' } } }) })
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'Edit markup for Iron' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Inline markup for Iron' }), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change markup unit for Iron' }))
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Inline markup for Iron' }), { key: 'Escape' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(itemsMapAtom).Iron.markup).toEqual({ value: '120', unit: '%' })
    expect(screen.getByText('120%')).toBeTruthy()
})

it('rejects invalid inline markup and allows clearing a saved markup to default TT', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const store = setup('/dashboard/blueprints/Basic_Blueprint')
    await screen.findByText('Recipe materials')
    await act(async () => { await store.set(itemsMapAtom, { Iron: { markup: { value: '120', unit: '%' } } }) })
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(screen.getByRole('button', { name: 'Edit markup for Iron' }))
    const input = screen.getByRole('textbox', { name: 'Inline markup for Iron' })
    fireEvent.change(input, { target: { value: '-10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save markup for Iron' }))
    expect(screen.getByRole('alert').textContent).toContain('non-negative')
    expect(store.get(itemsMapAtom).Iron.markup.value).toBe('120')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save markup for Iron' }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(store.get(itemsMapAtom).Iron.markup.value).toBeUndefined()
    expect(screen.queryByRole('textbox', { name: 'Inline markup for Iron' })).toBeNull()
})
