import { renderHunterItems } from './hunterItemsView'
import hunterLayout from '../view/application/helpers/layout/hunter-items.entropiaflow.layout.json'
import { executeLayoutJavaScript as executeRawLayoutJavaScript } from '../background/client/formulaJavaScript'
import { renderHtmlTemplate } from './template'
import { bindLayoutClick } from './layoutClick'
import MockApiStorage from '../chrome/mockApiStorage'
import { StreamDataBuilder } from '../background/client/streamDataBuilder'
import { createInitialStreamState } from './defaultLayouts'
import { DEFAULT_HUNTER_ITEMS_MODULE } from './defaultFormulaModules'

const executeLayoutJavaScript: typeof executeRawLayoutJavaScript = (source, data, ...rest) => executeRawLayoutJavaScript(source, { ...data, hunterItems: { selectedOutput: data.hunterItemsOutput, selectedError: data.hunterItemsError } }, ...rest)

it('keeps the Items heading visible with reset and undo controls', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const data = { hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0, auctionChanges: [], huntingDiff: [] }, inventorySettings: { markupSettings: {} }, inventorySessionSettings: { peds: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    const calculated = Object.fromEntries(executeLayoutJavaScript(hunterLayout.formulaJavaScript, data as any).map(item => [item.name, item.value]))
    const html = renderHtmlTemplate(hunterLayout.htmlTemplate, { ...data, ...calculated } as any)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(html).toContain('ITEMS'); expect(html).toContain('data-session-reset'); expect(html).toContain('data-session-undo')
    expect(html).not.toContain('Toggle Items')
})

it('defines the Hunter view and calculations in its editable layout', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const data = { hunterExpanded: '1', hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 3, huntingDeltaWithMarkup: 4, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Loot', q: '2', v: '3', c: '' }] }, inventorySettings: { markupSettings: {} }, inventorySessionSettings: { peds: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    const calculated = Object.fromEntries(executeLayoutJavaScript((hunterLayout as any).formulaJavaScript, data as any).map(item => [item.name, item.value]))
    const html = renderHtmlTemplate(hunterLayout.htmlTemplate, { ...data, ...calculated } as any)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(hunterLayout.htmlTemplate).not.toContain('data-hunter-items')
    expect(html).toContain('Loot')
    expect(html).toContain('3.00')
})

it('renders auction PED Card proceeds as a separate line from sold items', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const data = { hunterExpanded: '1', hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0, huntingDiff: [], auctionChanges: [{ historyIndex: 2, timestamp: 20, pedChange: 5.25, items: [{ key: 0, n: 'Sold Ore', q: '-1', v: '-5.25', c: 'AUCTION' }] }] }, inventorySettings: { markupSettings: {} }, inventorySessionSettings: { peds: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    const calculated = Object.fromEntries(executeLayoutJavaScript(hunterLayout.formulaJavaScript, data as any).map(item => [item.name, item.value]))
    const html = renderHtmlTemplate(hunterLayout.htmlTemplate, { ...data, ...calculated } as any)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(html).toContain('Auction sales')
    expect(html).toContain('Sold Ore')
    expect(html).toContain('Sale proceeds')
    expect(html).toContain('PED Card')
    expect(html).toContain('5.25')
})

it('calculates independent filtering, tree groups, markup, and unavailable data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const base = { hunterExpanded: '1', hunterTree: '1', hunterMu: '1', hunterFilter: 'o', hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 3, huntingDeltaWithMarkup: 4, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Loot', q: '2', v: '3', c: '' }, { key: 2, n: 'Tool', q: '-1', v: '-1', c: '' }, { key: 3, n: 'Hide', q: '1', v: '2', c: '' }] }, inventorySettings: { markupSettings: { Loot: { value: '150', unit: '%' } } }, inventorySessionSettings: { peds: [] } }
    const calculate = (data: any) => Object.fromEntries(executeLayoutJavaScript((hunterLayout as any).formulaJavaScript, data).map(item => [item.name, item.value])) as any
    // ============================================================================
    // ACT
    // ============================================================================
    const view = calculate(base).hunterView
    const other = calculate({ ...base, hunterFilter: 'hide' }).hunterView
    const unavailable = calculate({ hunterItemsError: 'Cannot load module' }).hunterView
    const malformed = calculate({ ...base, hunterItemsOutput: { ...base.hunterItemsOutput, auctionChanges: [{ historyIndex: 1, timestamp: 1, pedChange: 1, items: [{}] }] } }).hunterView
    const resetDraft = calculate({ ...base, hunterEditName: 'Loot', hunterEditValue: null, hunterEditUnit: null }).hunterView
    const html = renderHtmlTemplate(hunterLayout.htmlTemplate, { ...base, hunterView: view } as any)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(view.total).toBe('4.00')
    expect(view.groups.map((group: any) => group.name)).toEqual(['Looted', 'Decayed'])
    expect(view.rows.find((row: any) => row.n === 'Loot').total).toBe('4.50')
    expect(html).toContain('Looted (1)')
    expect(other.rows.map((row: any) => row.n)).toEqual(['Hide'])
    expect(unavailable.error).toBe('Cannot load module')
    expect(malformed.error).toContain('invalid outputs')
    expect(resetDraft.rows.find((row: any) => row.n === 'Loot').draft).toBe('150')
})

it('exposes editable markup and inclusion controls as layout-authored stream actions', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const data = { hunterExpanded: '1', hunterMu: '1', hunterEditName: 'Loot; Oil', hunterEditValue: '125', hunterEditUnit: '%', hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 3, huntingDeltaWithMarkup: 4, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Loot; Oil', q: '2', v: '3', c: '' }] }, inventorySettings: { markupSettings: {} }, inventorySessionSettings: { peds: [] } }
    const output = Object.fromEntries(executeLayoutJavaScript((hunterLayout as any).formulaJavaScript, data).map(item => [item.name, item.value]))
    const root = document.createElement('div')
    root.innerHTML = renderHtmlTemplate(hunterLayout.htmlTemplate, { ...data, ...output } as any)
    const action = jest.fn()
    bindLayoutClick(root, jest.fn(), action)
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector<HTMLButtonElement>('[aria-label="Save markup"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Exclude this item"]')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(action).toHaveBeenNthCalledWith(1, { type: 'markup', name: 'Loot; Oil', unit: '%' }, expect.objectContaining({ valueState: 'hunterEditValue' }))
    expect(action).toHaveBeenNthCalledWith(2, { type: 'exclude', name: 'Loot; Oil' })
})

it('calculates the bundled Hunter definition from the configured shared module', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const stream = createInitialStreamState()
    stream.modules = [DEFAULT_HUNTER_ITEMS_MODULE, { id: 'hunterTest', name: 'Test', source: 'var available = true; var incomplete = false; var huntingDeltaNoMarkup = 3; var huntingDeltaWithMarkup = 4; var auctionChanges = []; var huntingDiff = [{key: 1, n: "Loot", q: "2", v: "3", c: ""}];', dependencies: [] }, { id: 'inventorySettings', name: 'Settings', source: 'var markupSettings = {};', dependencies: [] }]
    ;(stream as any).hunterModuleId = 'hunterTest'
    api.loadStreamMock.mockResolvedValue(stream)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.inventory-change']))
    const view = (renderData.layoutData['entropiaflow.inventory-change'] as any).hunterView
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(view.error).toBe('')
    expect(view.total).toBe('3.00')
    expect(view.rows[0].n).toBe('Loot')
})

it('reports a missing selected module in the bundled Hunter layout', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const stream = createInitialStreamState()
    stream.modules = [DEFAULT_HUNTER_ITEMS_MODULE, { id: 'inventorySettings', name: 'Settings', source: 'var markupSettings = {};', dependencies: [] }]
    stream.hunterModuleId = 'deletedModule'
    api.loadStreamMock.mockResolvedValue(stream)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.inventory-change']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect((renderData.layoutData['entropiaflow.inventory-change'] as any).hunterView.error).toContain('missing or disabled')
    expect(renderData.commonData.hunterItemsOutput).toBeUndefined()
})

it.each([false, true])('publishes the complete Hunter rows and renders their actions in direct mode %s', async direct => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const stream = createInitialStreamState()
    stream.modules = [DEFAULT_HUNTER_ITEMS_MODULE, { id: 'hunterTest', name: 'Test', source: 'var available = true; var incomplete = false; var huntingDeltaNoMarkup = 3; var huntingDeltaWithMarkup = 4; var auctionChanges = []; var huntingDiff = [{key: 1, n: "Loot", q: "2", v: "3", c: ""}, {key: 2, n: "Ore", q: "1", v: "1", c: ""}];', dependencies: [] }, { id: 'inventorySettings', name: 'Settings', source: 'var markupSettings = {};', dependencies: [] }]
    ;(stream as any).hunterModuleId = 'hunterTest'
    api.loadStreamMock.mockResolvedValue(stream)
    const builder = new StreamDataBuilder(api)
    builder.directEvaluation = direct
    const publish = jest.fn().mockResolvedValue(undefined)
    builder.sendClientData = publish
    await builder.updateState('stream')
    builder.setUsedLayouts(['entropiaflow.inventory-change'])
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.tick()
    const published = publish.mock.calls[0][0]
    const view = published.layoutData['entropiaflow.inventory-change'].hunterView
    const root = document.createElement('div')
    root.innerHTML = renderHtmlTemplate(hunterLayout.htmlTemplate, { hunterView: { ...view, expanded: true } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(view.rows).toEqual(expect.arrayContaining([expect.objectContaining({ n: 'Loot' }), expect.objectContaining({ n: 'Ore' })]))
    expect(root.querySelectorAll('[data-stream-action="exclude"]')).toHaveLength(2)
    expect(root.textContent).toContain('Loot')
    expect(root.textContent).toContain('Ore')
})

it('filters and groups hunting rows and dispatches inclusion', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    document.body.append(root)
    const action = jest.fn().mockResolvedValue(undefined)
    const data = { hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 3, huntingDeltaWithMarkup: 4, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Loot', q: '2', v: '3', c: '' }, { key: 2, n: 'Tool', q: '-1', v: '-1', c: '' }] }, inventorySettings: { markupSettings: {} }, inventorySessionSettings: { peds: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    renderHunterItems(root, 'test-view', data, action)
    root.querySelector<HTMLButtonElement>('[aria-label="Toggle Items"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Tree view"]')!.click()
    const filter = root.querySelector<HTMLInputElement>('[aria-label="Filter by name"]')!
    filter.value = 'loot'; filter.dispatchEvent(new Event('input', { bubbles: true }))
    root.querySelector<HTMLButtonElement>('[aria-label="Exclude this item"]')!.click()
    await Promise.resolve()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.textContent).toContain('Looted (1)')
    expect(root.textContent).not.toContain('Tool')
    expect(action).toHaveBeenCalledWith({ type: 'exclude', name: 'Loot' })
    root.remove()
})

it('reports missing Hunter module output', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    // ============================================================================
    // ACT
    // ============================================================================
    renderHunterItems(root, 'test-error', {}, async () => {})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('missing or disabled')
})

it('keeps markup editing open when the backend rejects a save', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    document.body.append(root)
    const action = jest.fn().mockRejectedValue(new Error('Save failed'))
    const data = { hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 2, huntingDeltaWithMarkup: 2, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Loot', q: '2', v: '2', c: '' }] }, inventorySettings: { markupSettings: {} }, inventorySessionSettings: { peds: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    renderHunterItems(root, 'test-markup', data, action)
    root.querySelector<HTMLButtonElement>('[aria-label="Toggle Items"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Toggle markup values"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Edit markup"]')!.click()
    root.querySelector<HTMLButtonElement>('[aria-label="Save markup"]')!.click()
    await new Promise(resolve => setTimeout(resolve, 0))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(action).toHaveBeenCalledWith({ type: 'markup', name: 'Loot', value: '100', unit: '%' })
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('Save failed')
    expect(root.querySelector('[aria-label="Markup value"]')).not.toBeNull()
    root.remove()
})

it('restores presentation state and keeps overlays independent', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const first = document.createElement('div'), second = document.createElement('div')
    const save = jest.fn()
    const saved = encodeURIComponent(JSON.stringify({ expanded: true, tree: false, mu: false, filter: '', groups: { Looted: true, Decayed: true, Excluded: true }, sort: { mode: 'standard', sortType: 5 } }))
    const base = { hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0, auctionChanges: [], huntingDiff: [] }, inventorySettings: { markupSettings: {} }, inventorySessionSettings: { peds: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    renderHunterItems(first, 'first-instance', { ...base, hunterItemsState: saved }, async () => {}, save)
    renderHunterItems(second, 'second-instance', base, async () => {})
    first.querySelector<HTMLButtonElement>('[aria-label="Toggle markup values"]')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.querySelector('[aria-label="Filter by name"]')).not.toBeNull()
    expect(second.querySelector('[aria-label="Filter by name"]')).toBeNull()
    expect(JSON.parse(decodeURIComponent(save.mock.calls[0][0])).mu).toBe(true)
})

it('prepares all session changes for copying even when the list is filtered', () => {
    // ARRANGE
    const data = { hunterFilter: 'loot', hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Loot', q: '2', v: '3.50', c: '' }, { key: 2, n: 'Tool', q: '-1', v: '-2.00', c: '', e: true }] }, inventorySettings: { markupSettings: {} }, inventorySessionSettings: { peds: [] } }
    // ACT
    const vars = Object.fromEntries(executeLayoutJavaScript(hunterLayout.formulaJavaScript, data as any).map(item => [item.name, item.value])) as any
    // ASSERT
    expect(JSON.parse(vars.hunterView.copyRows)).toEqual([['Loot', '2', '3.50'], ['Tool', '-1', '-2.00']])
    const root = document.createElement('div')
    root.innerHTML = renderHtmlTemplate(hunterLayout.htmlTemplate, { hunterView: vars.hunterView })
    expect(JSON.parse(root.querySelector<HTMLElement>('[data-copy-rows]')!.dataset.copyRows!)).toEqual([['Loot', '2', '3.50'], ['Tool', '-1', '-2.00']])
})

it('shows cached item types in both list and tree rows', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const data: any = { hunterTree: '1', hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 3, huntingDeltaWithMarkup: 3, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Ore', q: '1', v: '3', c: '' }, { key: 2, n: 'Unknown', q: '-1', v: '-1', c: '' }] }, traderItemMetadata: { Ore: { web: { item: { data: { value: { type: 'Ore' } } } } } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const view: any = Object.fromEntries(executeLayoutJavaScript(hunterLayout.formulaJavaScript, data).map(item => [item.name, item.value])).hunterView
    const tree = renderHtmlTemplate(hunterLayout.htmlTemplate, { hunterView: view })
    const list = renderHtmlTemplate(hunterLayout.htmlTemplate, { hunterView: { ...view, tree: false } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(view.rows.find((row: any) => row.n === 'Ore').type).toBe('Ore')
    expect(view.rows.find((row: any) => row.n === 'Unknown').type).toBe('—')
    expect(tree).toContain('<th>Type</th>')
    expect(tree).toContain('<td>Ore</td><td>Ore</td>')
    expect(list).toContain('<td>Ore</td><td>Ore</td>')
})

it('loads missing item types in the background and updates the layout', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const stream = createInitialStreamState()
    stream.modules = [DEFAULT_HUNTER_ITEMS_MODULE, { id: 'hunterTest', name: 'Test', source: 'var available = true; var incomplete = false; var huntingDeltaNoMarkup = 3; var huntingDeltaWithMarkup = 3; var auctionChanges = []; var huntingDiff = [{key: 1, n: "Ore", q: "1", v: "3", c: ""}];', dependencies: [] }, { id: 'inventorySettings', name: 'Settings', source: 'var markupSettings = {};', dependencies: [] }]
    stream.hunterModuleId = 'hunterTest'
    api.loadStreamMock.mockResolvedValue(stream)
    let items: any = { map: {} }
    api.loadItemsMock.mockImplementation(async () => items)
    let finish!: () => void
    const loading = new Promise<void>(resolve => { finish = resolve })
    const fetch = jest.fn(async () => { await loading; items = { map: { Ore: { web: { item: { data: { value: { type: 'Ore' } } } } } } } })
    ;(api as any).loadCrafterMaterial = fetch
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const first = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.inventory-change']))
    finish()
    await new Promise(resolve => setTimeout(resolve, 0))
    const second = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.inventory-change']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    const firstView = (first.renderData.layoutData['entropiaflow.inventory-change'] as any).hunterView
    expect(firstView.rows[0].typeLoading).toBe(true)
    expect(renderHtmlTemplate(hunterLayout.htmlTemplate, { hunterView: firstView })).toContain('aria-label="Loading item type"')
    expect((second.renderData.layoutData['entropiaflow.inventory-change'] as any).hunterView.rows[0]).toMatchObject({ type: 'Ore', typeLoading: false })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('Ore', 'item')
})

it('keeps unknown types on failed lookup without repeating requests', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const stream = createInitialStreamState()
    stream.modules = [DEFAULT_HUNTER_ITEMS_MODULE, { id: 'hunterTest', name: 'Test', source: 'var available = true; var incomplete = false; var huntingDeltaNoMarkup = 1; var huntingDeltaWithMarkup = 1; var auctionChanges = []; var huntingDiff = [{key: 1, n: "Missing", q: "1", v: "1", c: ""}];', dependencies: [] }, { id: 'inventorySettings', name: 'Settings', source: 'var markupSettings = {};', dependencies: [] }]
    stream.hunterModuleId = 'hunterTest'
    api.loadStreamMock.mockResolvedValue(stream)
    api.loadItemsMock.mockResolvedValue({ map: {} })
    const fetch = jest.fn().mockRejectedValue(new Error('offline'))
    ;(api as any).loadCrafterMaterial = fetch
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.inventory-change']))
    await new Promise(resolve => setTimeout(resolve, 0))
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.inventory-change']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect((result.renderData.layoutData['entropiaflow.inventory-change'] as any).hunterView.rows[0]).toMatchObject({ type: '—', typeLoading: false })
    expect(fetch).toHaveBeenCalledTimes(1)
})

it('shows loading for queued and active item lookups', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const stream = createInitialStreamState()
    stream.modules = [DEFAULT_HUNTER_ITEMS_MODULE, { id: 'hunterTest', name: 'Test', source: 'var available = true; var incomplete = false; var huntingDeltaNoMarkup = 2; var huntingDeltaWithMarkup = 2; var auctionChanges = []; var huntingDiff = [{key: 1, n: "First", q: "1", v: "1", c: ""}, {key: 2, n: "Second", q: "1", v: "1", c: ""}];', dependencies: [] }, { id: 'inventorySettings', name: 'Settings', source: 'var markupSettings = {};', dependencies: [] }]
    stream.hunterModuleId = 'hunterTest'
    api.loadStreamMock.mockResolvedValue(stream)
    api.loadItemsMock.mockResolvedValue({ map: {} })
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const fetch = jest.fn(async () => { await pending })
    ;(api as any).loadCrafterMaterial = fetch
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.inventory-change']))
    const rows = (result.renderData.layoutData['entropiaflow.inventory-change'] as any).hunterView.rows
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(rows.map((row: any) => row.typeLoading)).toEqual([true, true])
    expect(fetch).toHaveBeenCalledTimes(1)
    finish()
    await new Promise(resolve => setTimeout(resolve, 0))
})


it('formats case-delimited item types without changing saved values', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const metadata: any = { A: { user: { type: 'MiscTool' } }, B: { web: { item: { data: { value: { type: 'ArmorPlating' } } } } }, C: { user: { type: 'TTValue' } } }
    const data: any = { traderItemMetadata: metadata, hunterItemsOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 3, huntingDeltaWithMarkup: 3, auctionChanges: [], huntingDiff: ['A', 'B', 'C'].map((name, index) => ({ key: index, n: name, q: '1', v: '1', c: '' })) } }
    // ============================================================================
    // ACT
    // ============================================================================
    const view: any = Object.fromEntries(executeLayoutJavaScript(hunterLayout.formulaJavaScript, data).map(item => [item.name, item.value])).hunterView
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(Object.fromEntries(view.rows.map((row: any) => [row.n, row.type]))).toEqual({ A: 'Misc Tool', B: 'Armor Plating', C: 'TT Value' })
    expect(metadata.A.user.type).toBe('MiscTool')
    expect(metadata.B.web.item.data.value.type).toBe('ArmorPlating')
})
