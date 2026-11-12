import { sortTraderAuctionRows, traderAuctionRows } from './traderAuctionData'
import type { ItemData } from '../common/state'
import { DEFAULT_TRADER_INVENTORY_MODULE } from './defaultTraderInventoryModule'
import { evaluateSharedModules } from '../background/client/sharedFormulaModules'
import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { renderHtmlTemplate } from './template'
import traderLayout from '../view/application/helpers/layout/trader-auction.entropiaflow.layout.json'
import { computeEnrichedItems } from '../view/application/helpers/traderEnrichment'
import { sortOwnedItems } from '../view/application/helpers/trader'
import { SORT_VALUE_DESCENDING } from '../view/application/helpers/inventory.sort'
import MockApiStorage from '../chrome/mockApiStorage'
import { StreamDataBuilder } from '../background/client/streamDataBuilder'
import { createInitialStreamState } from './defaultLayouts'

it('combines auction rows and absent favorites, then filters and sorts them', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const auction = [{ n: 'Ore', q: '1', v: '2', c: 'AUCTION' }, { n: 'Ore', q: '2', v: '4', c: 'AUCTION' }] as ItemData[]
    const owned = [{ n: 'Oil', q: '4', v: '8', c: 'CARRIED' }] as ItemData[]

    // ============================================================================
    // ACT
    // ============================================================================
    const rows = traderAuctionRows(auction, owned, ['Ore', 'Oil', 'Other'], true, 'o')
    const sorted = sortTraderAuctionRows(rows, 'value', false)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(sorted.map(row => row.n)).toEqual(['Oil', 'Ore', 'Ore', 'Other'])
    expect(sorted[3]).toMatchObject({ q: '0', v: '0.00', c: 'NOT OWNED' })
    expect(traderAuctionRows(auction, owned, ['Oil'], false, 'oil')).toEqual([])
})

it('matches Trader owned-item enrichment for hidden auctions, duplicates, reserves and refining', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const items = [
        { id: '1', n: 'Ore', q: '2', v: '2.00', c: 'CARRIED' },
        { id: '2', n: 'Ore', q: '3', v: '3.00', c: 'STORAGE' },
        { id: '3', n: 'Ore', q: '1', v: '1.00', c: 'AUCTION' },
        { id: '4', n: 'Product', q: '1', v: '4.00', c: 'CARRIED' },
        { id: '5', n: 'Ingredient', q: '1', v: '2.00', c: 'CARRIED' },
    ] as ItemData[]
    const metadata = { Product: { reserveAmount: '1', web: { item: { data: { value: { value: 1 } } }, usage: { data: { value: { refinings: [{ product: { name: 'Product' }, ingredients: [{ name: 'Ingredient' }] }] } } } } } }
    const settings = { options: { reserve: true, auction: true, aggregateRefined: true }, hidden: { show: false, name: [], container: ['AUCTION'], value: -1 }, favorites: [] }
    const expected = sortOwnedItems(computeEnrichedItems(items.map(data => ({ data })) as any, settings.options, metadata as any, null, undefined, settings.hidden, false), { mode: 'standard', sortType: SORT_VALUE_DESCENDING }, metadata as any).map(item => ({ ...item.data, hidden: item.c.hidden }))
    // ============================================================================
    // ACT
    // ============================================================================
    const result = evaluateSharedModules([DEFAULT_TRADER_INVENTORY_MODULE], { inventoryHistory: [{ itemlist: items }], traderSource: settings, traderItemMetadata: metadata } as any)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.errors).toEqual({})
    expect((result.outputs.traderInventory as any).owned).toEqual(expected)
    for (const options of [
        { reserve: false, auction: false, aggregateRefined: false },
        { reserve: false, auction: true, aggregateRefined: false },
        { reserve: true, auction: false, aggregateRefined: true },
    ]) {
        const source = { ...settings, options, hidden: { show: true, name: [], container: [], value: -1 } }
        const reference = sortOwnedItems(computeEnrichedItems(items.map(data => ({ data })) as any, source.options, metadata as any, null, undefined, source.hidden, false), { mode: 'standard', sortType: SORT_VALUE_DESCENDING }, metadata as any).map(item => ({ ...item.data, hidden: item.c.hidden }))
        const actual = evaluateSharedModules([DEFAULT_TRADER_INVENTORY_MODULE], { inventoryHistory: [{ itemlist: items }], traderSource: source, traderItemMetadata: metadata } as any)
        expect(actual.errors).toEqual({})
        expect((actual.outputs.traderInventory as any).owned).toEqual(reference)
    }
})

it('builds the editable auction layout from raw inventory and favorites', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const inventoryHistory = [{ itemlist: [
        { id: '1', n: 'Ore', q: '1', v: '2.00', c: 'AUCTION' },
        { id: '2', n: 'Ore', q: '2', v: '4.00', c: 'AUCTION' },
        { id: '3', n: 'Oil', q: '3', v: '3.00', c: 'CARRIED' },
        { id: '4', n: 'Oil', q: '2', v: '2.00', c: 'STORAGE' },
    ] }]
    const traderSource = { favorites: ['Oil', 'Missing'], options: { reserve: false, auction: false, aggregateRefined: false }, hidden: { show: false, name: [], container: [], value: -1 } }
    const context = { inventoryHistory, traderSource, traderItemMetadata: {}, traderFavorites: 'true' }
    // ============================================================================
    // ACT
    // ============================================================================
    const modules = evaluateSharedModules([DEFAULT_TRADER_INVENTORY_MODULE], context as any)
    const vars = Object.fromEntries(executeLayoutJavaScript((traderLayout as any).formulaJavaScript, { ...context, ...modules.outputs }).map(v => [v.name, v.value]))
    const html = renderHtmlTemplate(traderLayout.htmlTemplate, { ...context, ...vars })
    const element = document.createElement('div'); element.innerHTML = html
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(modules.errors).toEqual({})
    expect(element.textContent).toContain('Trader Auction')
    expect(element.querySelector('[aria-label="Show auction items and favorites"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(element.textContent).toContain('6.00 PED')
    expect(element.querySelectorAll('tbody tr')).toHaveLength(4)
    expect(element.textContent).toContain('Missing')
    expect(element.querySelector('[data-stream-action="favorite"][data-action-name="Ore"]')).not.toBeNull()
    expect(traderLayout.htmlTemplate).not.toContain('data-trader-auction')
})

it('keeps auction totals when filtering and supports an empty inventory and unavailable source', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const settings = { favorites: ['Oil'], options: {}, hidden: { show: true, name: [], container: [], value: -1 } }
    const raw = { inventoryHistory: [{ itemlist: [{ n: 'Ore', q: '1', v: '2.50', c: 'AUCTION' }] }], traderSource: settings, traderItemMetadata: {} }
    const draw = (input: any, state: Record<string, string> = {}) => {
        const modules = evaluateSharedModules([DEFAULT_TRADER_INVENTORY_MODULE], input)
        const context = { ...input, ...state, ...modules.outputs }
        const vars = Object.fromEntries(executeLayoutJavaScript((traderLayout as any).formulaJavaScript, context).map(v => [v.name, v.value]))
        const root = document.createElement('div'); root.innerHTML = renderHtmlTemplate(traderLayout.htmlTemplate, { ...context, ...vars })
        return root
    }
    // ============================================================================
    // ACT
    // ============================================================================
    const filtered = draw(raw, { traderFilter: 'oil', traderFavorites: 'true' })
    const empty = draw({ ...raw, inventoryHistory: [{ itemlist: [] }] })
    const unavailable = draw({ ...raw, inventoryHistory: [], inventorySourceError: 'Refresh inventory in Settings.' })
    const byName = draw({ ...raw, inventoryHistory: [{ itemlist: [{ n: 'Zinc', q: '2', v: '2.00', c: 'AUCTION' }, { n: 'Amber', q: '1', v: '1.00', c: 'AUCTION' }] }] }, { traderSort: 'name', traderAscending: 'true' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(filtered.textContent).toContain('2.50 PED')
    expect(filtered.textContent).toContain('Oil')
    expect(filtered.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(empty.textContent).toContain('0.00 PED')
    expect(empty.querySelector('[role=alert]')).toBeNull()
    expect(unavailable.querySelector('[role=alert]')?.textContent).toBe('Refresh inventory in Settings.')
    expect(Array.from(byName.querySelectorAll('tbody tr')).map(row => row.querySelector('td')?.textContent)).toEqual(['Amber', 'Zinc'])
})

it.each(['standalone', 'extension'])('calculates the built-in and clone from live raw inputs in %s mode', async mode => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const stream = createInitialStreamState()
    stream.layouts.copy = { ...stream.layouts['entropiaflow.trader-auction'], name: 'Copy', readonly: false }
    api.loadStreamMock.mockResolvedValue(stream)
    api.loadItemsMock.mockResolvedValue({ map: {} } as any)
    ;(api as any).traderSourceMode = mode
    ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: { show: true, name: [], container: [], value: -1 } })
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [{ id: '1', n: 'Ore', q: '1', v: '2.00', c: 'AUCTION' }] }] as any }] })
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.trader-auction', 'copy']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    for (const id of ['entropiaflow.trader-auction', 'copy']) {
        const view = result.renderData.layoutData[id].auctionView as any
        expect(view.error).toBe('')
        expect(view.rows).toMatchObject([{ n: 'Ore', v: '2.00' }])
        expect(renderHtmlTemplate(traderLayout.htmlTemplate, { ...result.renderData.commonData, ...result.renderData.layoutData[id] })).toContain('Ore')
    }
})

it.each(['standalone', 'extension'])('restores favorites mode and renders unlisted favorites for an overlay in %s mode', async mode => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const stored: Record<string, any> = {}
    ;(api as any).saveOverlay = async (id: string, value: any) => { stored[id] = JSON.parse(JSON.stringify(value)) }
    ;(api as any).loadOverlay = async (id: string) => stored[id]
    ;(api as any).traderSourceMode = mode
    ;(api as any).loadTraderState = async () => ({ favorites: ['Oil', 'Missing'], options: {}, hidden: { show: true, name: [], container: [], value: -1 } })
    api.loadStreamMock.mockResolvedValue(createInitialStreamState())
    api.loadItemsMock.mockResolvedValue({ map: {} } as any)
    const create = async () => {
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [{ id: '1', n: 'Oil', q: '3', v: '3.00', c: 'CARRIED' }] }] as any }] })
        await builder.updateState('stream')
        return builder
    }
    const first = await create()
    await first.registerOverlay('one', 'entropiaflow.trader-auction')
    await first.registerOverlay('two', 'entropiaflow.trader-auction')
    await first.changeOverlayState('one', 'traderFavorites', 'true')
    // ============================================================================
    // ACT
    // ============================================================================
    const restored = await create()
    await restored.registerOverlay('one', 'entropiaflow.trader-auction')
    await restored.registerOverlay('two', 'entropiaflow.trader-auction')
    const data = await restored.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.trader-auction']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    const favoriteView = data.renderData.layoutData['overlay:one'].auctionView as any
    const normalView = data.renderData.layoutData['overlay:two'].auctionView as any
    expect(favoriteView.showFavorites).toBe(true)
    expect(favoriteView.rows).toEqual(expect.arrayContaining([expect.objectContaining({ n: 'Oil', q: '3' }), expect.objectContaining({ n: 'Missing', q: '0' })]))
    expect(normalView.showFavorites).toBe(false)
    expect(normalView.rows).toEqual([])
})
