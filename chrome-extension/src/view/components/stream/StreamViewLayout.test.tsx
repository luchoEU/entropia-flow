import React from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react'
import StreamViewLayout from './StreamViewLayout'
import messages from '../../services/api/messages'
import { getDefaultStore } from 'jotai'

jest.mock('../hooks/UseBackground', () => () => {})
jest.mock('../../services/api/messages', () => ({ __esModule: true, default: { changeLayoutState: jest.fn(() => true), saveTraderFavoriteConfirmed: jest.fn().mockResolvedValue(undefined), saveTraderActionConfirmed: jest.fn().mockResolvedValue(undefined) } }))

it('routes a historical session selection from a layout', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    const layout = { name: 'History copy', backgroundType: 0, htmlTemplate: '<button data-stream-action="inventory-session-start" data-action-value="123">Session Start</button>', cssTemplate: '' }
    const { container } = render(<StreamViewLayout id="history-preview" layoutId="copy" single={{ layout, data: {} } as any} />)
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(container.firstElementChild!.shadowRoot!.querySelector('button')!)
    // ============================================================================
    // ASSERT
    // ============================================================================
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalledWith({ type: 'inventory-session-start', name: '', value: '123' }))
})

it('routes preview inputs, literal state and favorite actions to their layout', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = { name: 'Test', backgroundType: 0, htmlTemplate: '<input data-state-input="filter" value=""><button data-state-key="selected" data-state-value="Oil; A &amp; B">Select</button><button data-stream-action="favorite" data-action-name="Oil; A &amp; B">Favorite</button>', cssTemplate: '' }
    const { container } = render(<StreamViewLayout id="preview" layoutId="copy" single={{ layout, data: {} } as any} />)
    const shadow = container.firstElementChild!.shadowRoot!
    const input = shadow.querySelector('input')!
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.input(input, { target: { value: 'ore;set:other=x' } })
    fireEvent.click(shadow.querySelectorAll('button')[0])
    fireEvent.click(shadow.querySelectorAll('button')[1])
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(messages.changeLayoutState).toHaveBeenCalledWith({ filter: 'ore;set:other=x' }, undefined, 'copy')
    expect(messages.changeLayoutState).toHaveBeenCalledWith({ selected: 'Oil; A & B' }, undefined, 'copy')
    await waitFor(() => expect(messages.saveTraderFavoriteConfirmed).toHaveBeenCalledWith('Oil; A & B', true))
})

it('keeps a focused draft while refreshed preview data arrives and reports action failures', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    ;(messages.saveTraderFavoriteConfirmed as jest.Mock).mockRejectedValueOnce(new Error('Cannot save favorite'))
    const layout = { name: 'Test', backgroundType: 0, htmlTemplate: '<input data-state-input="filter" value="{{filter}}"><button data-stream-action="favorite" data-action-name="Oil">Favorite</button>', cssTemplate: '' }
    const { container, rerender } = render(<StreamViewLayout id="preview-error" layoutId="copy" single={{ layout, data: { filter: 'old' } } as any} />)
    const shadow = container.firstElementChild!.shadowRoot!
    const input = shadow.querySelector('input')!
    input.focus()
    fireEvent.input(input, { target: { value: 'new' } })
    // ============================================================================
    // ACT
    // ============================================================================
    rerender(<StreamViewLayout id="preview-error" layoutId="copy" single={{ layout, data: { filter: 'old' } } as any} />)
    fireEvent.click(shadow.querySelector('button')!)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(shadow.querySelector('input')!.value).toBe('new')
    await waitFor(() => expect(messages.changeLayoutState).toHaveBeenCalledWith({ streamActionError: 'Cannot save favorite' }, undefined, 'copy'))
})

it('uses the latest markup draft for change actions and clears it only on success', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    const set = jest.spyOn(getDefaultStore(), 'set').mockResolvedValue({ ok: true } as never)
    const layout = { name: 'Test', backgroundType: 0, htmlTemplate: '<input data-state-input="draft" data-stream-change-action="refined-markup" data-action-name="Ore" data-action-unit="%" data-action-clear-state="draft" value="100">', cssTemplate: '' }
    const { container } = render(<StreamViewLayout id="preview-change" layoutId="copy" single={{ layout, data: {} } as any} />)
    const input = container.firstElementChild!.shadowRoot!.querySelector('input')!
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.input(input, { target: { value: '120' } })
    fireEvent.change(input, { target: { value: '120' } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    await waitFor(() => expect(set).toHaveBeenCalledWith(expect.anything(), { type: 'markup', name: 'Ore', value: '120', unit: '%' }))
    await waitFor(() => expect(messages.changeLayoutState).toHaveBeenCalledWith({ streamActionError: '', draft: null }, undefined, 'copy'))
    set.mockRestore()
})

it('uses a new unit immediately and leaves a later editor open when an earlier save finishes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    let finish!: (result: { ok: true }) => void
    const set = jest.spyOn(getDefaultStore(), 'set').mockImplementation(() => new Promise(resolve => { finish = resolve }) as never)
    const layout = { name: 'Hunter', backgroundType: 0, htmlTemplate: '<button id="unit" data-state-key="unit" data-state-value="+">Unit</button><button id="save" data-stream-action="markup" data-action-name="A" data-action-unit="%" data-action-unit-state="unit" data-action-guard-state="editing" data-action-clear-state="editing,draft">Save</button><button id="edit-b" data-state-key="editing" data-state-value="B">Edit B</button>', cssTemplate: '' }
    const { container } = render(<StreamViewLayout id="preview-race" layoutId="copy" single={{ layout, data: { editing: 'A', unit: '%' } } as any} />)
    const shadow = container.firstElementChild!.shadowRoot!
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(shadow.querySelector('#unit')!)
    fireEvent.click(shadow.querySelector('#save')!)
    await waitFor(() => expect(set).toHaveBeenCalled())
    fireEvent.click(shadow.querySelector('#edit-b')!)
    finish({ ok: true })
    await waitFor(() => expect(messages.changeLayoutState).toHaveBeenCalledWith({ editing: 'B' }, undefined, 'copy'))
    await new Promise(resolve => setTimeout(resolve, 0))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(set).toHaveBeenCalledWith(expect.anything(), { type: 'markup', name: 'A', value: '', unit: '+' })
    expect(messages.changeLayoutState).not.toHaveBeenCalledWith(expect.objectContaining({ editing: null }), undefined, 'copy')
    set.mockRestore()
})

it('reconciles the virtual table after preview scrolling and a data update', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { createInitialStreamState } = await import('../../../stream/defaultLayouts')
    const layout = createInitialStreamState().layouts['entropiaflow.trader-owned-items']
    const rows = Array.from({ length: 200 }, (_, i) => ({ n: `Item ${i}`, c: 'Storage', q: '1', v: '1', base: `Item ${i}`, hideLabel: 'Hide this item', hideSymbol: '✕', hideNext: 'true' }))
    const data = (items: typeof rows) => ({ ownedView: { rows: items, groups: [], count: items.length, total: '0.00', expanded: true, tree: false } })
    const callbacks: FrameRequestCallback[] = []
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => { callbacks.push(fn); return callbacks.length })
    const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 300 } })
    const component = (items: typeof rows) => <div style={{ overflowY: 'auto', height: 300 }}><StreamViewLayout id="virtual-preview" layoutId="copy" single={{ layout, data: data(items) } as any} /></div>
    const { container, rerender } = render(component(rows)), scroller = container.firstElementChild as HTMLElement
    const shadow = scroller.firstElementChild!.shadowRoot!, body = shadow.querySelector('tbody')!
    scroller.getBoundingClientRect = () => ({ top: 0 } as DOMRect)
    body.getBoundingClientRect = () => ({ top: -scroller.scrollTop } as DOMRect)
    if (callbacks.length) { const { act } = await import('@testing-library/react'); act(() => callbacks.shift()!(0)) }
    // ============================================================================
    // ACT
    // ============================================================================
    const { act } = await import('@testing-library/react')
    scroller.scrollTop = 3500; fireEvent.scroll(scroller)
    if (callbacks.length) act(() => callbacks.shift()!(0))
    rerender(component(rows.slice(0, 40)))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(shadow.textContent).toContain('(40 items)')
    expect(shadow.querySelectorAll('[data-owned-virtual-key]').length).toBeLessThan(60)
    raf.mockRestore(); if (originalHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalHeight)
})


it('projects a hide immediately in the originating preview and rolls back a rejected save', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { createInitialStreamState } = await import('../../../stream/defaultLayouts')
    const layout = createInitialStreamState().layouts['entropiaflow.trader-owned-items']
    let reject!: (error: Error) => void
    ;(messages.saveTraderActionConfirmed as jest.Mock).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    const item = { n: 'Ore', c: 'Storage', q: '1', v: '2.00', hidden: { name: false, container: false, value: false, any: false } }
    const row = { ...item, hidden: false, base: 'Ore', selectNext: 'Ore', hideLabel: 'Hide this item', hideSymbol: '✕', hideNext: 'true' }
    const data = { traderSource: { hidden: { name: [], show: false } }, traderInventory: { owned: [item] }, traderItemMetadata: {}, ownedView: { rows: [row], groups: [], count: 1, total: '2.00', expanded: true, tree: false } }
    const { container } = render(<StreamViewLayout id="pending-preview" layoutId="copy" single={{ layout, data } as any} />)
    const shadow = container.firstElementChild!.shadowRoot!
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(shadow.querySelector('[data-stream-action="trader-hide-name"]')!)
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalled())
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(shadow.textContent).toContain('Saving')
    expect(shadow.textContent).not.toContain('Ore')
    const { act } = await import('@testing-library/react')
    await act(async () => { reject(new Error('Save failed')) })
    await waitFor(() => expect(shadow.textContent).toContain('Ore'))
    await waitFor(() => expect(messages.changeLayoutState).toHaveBeenCalledWith({ streamActionError: 'Save failed' }, undefined, 'copy'))
})

it('routes Crafter markup and recipe actions from the preview', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    ;(messages.saveTraderActionConfirmed as jest.Mock).mockReset().mockResolvedValue(undefined)
    const layout = { name: 'Crafter', backgroundType: 0, htmlTemplate: '<input data-state-input="draft" value="125"><button data-stream-action="crafter-markup" data-action-name="Ore" data-action-value-state="draft" data-action-unit="%">Save</button>', cssTemplate: '' }
    const { container } = render(<StreamViewLayout id="preview-crafter" layoutId="crafter" single={{ layout, data: {} } as any} />)
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.click(container.firstElementChild!.shadowRoot!.querySelector('button')!)
    // ============================================================================
    // ASSERT
    // ============================================================================
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalledWith({ type: 'crafter-markup', name: 'Ore', value: '125', unit: '%' }))
})

it('requests the catalog once when a Crafter preview has no cached catalog', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    ;(messages.saveTraderActionConfirmed as jest.Mock).mockReset().mockResolvedValue(undefined)
    const layout = { name: 'Crafter', backgroundType: 0, htmlTemplate: '<p data-crafter-loading></p><button hidden data-crafter-autoload data-stream-action="crafter-catalog-refresh" data-action-name="catalog"></button>', cssTemplate: '' }
    const component = <StreamViewLayout id="preview-crafter-auto" layoutId="crafter" single={{ layout, data: {} } as any} />
    const { rerender } = render(component)
    // ============================================================================
    // ACT
    // ============================================================================
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalledTimes(1))
    rerender(component)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(messages.saveTraderActionConfirmed).toHaveBeenCalledWith({ type: 'crafter-catalog-refresh', name: 'catalog' })
    expect(messages.saveTraderActionConfirmed).toHaveBeenCalledTimes(1)
})

it('queues visible Crafter rows and exposes an individual retry', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '33333333-3333-4333-8333-333333333333' })
    const layout = { name: 'Test Crafter', backgroundType: 0, htmlTemplate: '<div data-crafter-queue><div data-crafter-queue-name="A"><span data-crafter-queue-status></span></div><div data-crafter-queue-name="B"><span data-crafter-queue-status></span></div></div>', cssTemplate: '' }
    const source = { blueprints: { B: { web: { blueprint: { errors: [{ message: 'offline' }] } } } }, recipeLoads: { A: 'loading' } }
    const { container, rerender, unmount } = render(<StreamViewLayout id="preview-recipes" layoutId="crafter-copy" single={{ layout, data: { crafterSource: source } } as any} />)
    const shadow = container.firstElementChild!.shadowRoot!
    // ============================================================================
    // ACT
    // ============================================================================
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalledWith(expect.objectContaining({ type: 'crafter-queue-set', value: '["A"]' })))
    fireEvent.click(shadow.querySelector<HTMLButtonElement>('[data-crafter-queue-name="B"] button')!)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(shadow.querySelector('[data-crafter-queue-name="A"] [data-crafter-queue-status]')?.textContent).toContain('Loading')
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalledWith({ type: 'crafter-recipe-load', name: 'B' }))
    rerender(<StreamViewLayout id="preview-recipes" layoutId="crafter-copy" single={{ layout, data: { crafterSource: { ...source, recipeLoads: { A: 'queued' } } } } as any} />)
    expect(shadow.querySelector('[data-crafter-queue-name="A"] [data-crafter-queue-status]')?.textContent).toContain('Queued')
    unmount()
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalledWith(expect.objectContaining({ type: 'crafter-queue-set', value: '[]' })))
})

it('edits the rendered Crafter recipe without exposing its serialized draft', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    if (!crypto.randomUUID) Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '33333333-3333-4333-8333-333333333333' })
    const { createInitialStreamState } = await import('../../../stream/defaultLayouts')
    const { executeLayoutJavaScript } = await import('../../../background/client/formulaJavaScript')
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const context = { crafterEdit: 'yes', crafterSelected: 'Widget Blueprint', crafterSource: { catalog: ['Widget Blueprint'], favorites: [], blueprints: { 'Widget Blueprint': { user: { materials: [{ name: 'Ore', quantity: '2' }] } } } } }
    const data = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(v => [v.name, v.value]))
    const { container } = render(<StreamViewLayout id="recipe-preview" layoutId="crafter" single={{ layout, data } as any} />)
    const root = container.firstElementChild!.shadowRoot!
    const draft = root.querySelector<HTMLTextAreaElement>('textarea[data-state-input="crafterRecipeDraft"]')!
    const name = root.querySelector<HTMLInputElement>('[data-crafter-field="name"]')!
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.input(name, { target: { value: 'Iron' } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(draft.style.display).toBe('none')
    expect(draft.value).toBe(JSON.stringify([{ name: 'Iron', quantity: '2' }]))
    expect(messages.changeLayoutState).toHaveBeenCalledWith({ crafterRecipeDraft: JSON.stringify([{ name: 'Iron', quantity: '2' }]) }, undefined, 'crafter')
})

it('saves the edited recipe through the confirmed action', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    if (!crypto.randomUUID) Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '33333333-3333-4333-8333-333333333333' })
    const { createInitialStreamState } = await import('../../../stream/defaultLayouts')
    const { executeLayoutJavaScript } = await import('../../../background/client/formulaJavaScript')
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const context = { crafterEdit: 'yes', crafterSelected: 'Widget Blueprint', crafterSource: { catalog: ['Widget Blueprint'], favorites: [], blueprints: { 'Widget Blueprint': { user: { materials: [{ name: 'Ore', quantity: '2' }] } } } } }
    const data = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(v => [v.name, v.value]))
    const { container } = render(<StreamViewLayout id="recipe-save" layoutId="crafter" single={{ layout, data } as any} />)
    const root = container.firstElementChild!.shadowRoot!
    // ============================================================================
    // ACT
    // ============================================================================
    fireEvent.input(root.querySelector('[data-crafter-field="name"]')!, { target: { value: 'Iron' } })
    fireEvent.click(root.querySelector('[data-stream-action="crafter-recipe-save"]')!)
    // ============================================================================
    // ASSERT
    // ============================================================================
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalledWith(expect.objectContaining({ type: 'crafter-recipe-save', name: 'Widget Blueprint', value: JSON.stringify([{ name: 'Iron', quantity: '2' }]) })))
})

it('loads selected blueprint details automatically in the preview', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    ;(messages.saveTraderActionConfirmed as jest.Mock).mockReset().mockResolvedValue(undefined)
    const layout = { name: 'Crafter', backgroundType: 0, htmlTemplate: '<button hidden data-crafter-recipe-autoload data-stream-action="crafter-recipe-ensure" data-action-name="Widget Blueprint"></button>', cssTemplate: '' }

    // ============================================================================
    // ACT
    // ============================================================================
    render(<StreamViewLayout id="preview-selected-recipe" layoutId="crafter" single={{ layout, data: {} } as any} />)

    // ============================================================================
    // ASSERT
    // ============================================================================
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalledWith({ type: 'crafter-recipe-ensure', name: 'Widget Blueprint' }))
})

it('loads missing local recipe material data automatically in the preview', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    jest.clearAllMocks()
    ;(messages.saveTraderActionConfirmed as jest.Mock).mockReset().mockResolvedValue(undefined)
    const layout = { name: 'Crafter', backgroundType: 0, htmlTemplate: '<button hidden data-crafter-item-autoload data-stream-action="crafter-material-load" data-action-name="Ore" data-action-unit="item"></button>', cssTemplate: '' }
    // ============================================================================
    // ACT
    // ============================================================================
    render(<StreamViewLayout id="preview-local-material" layoutId="crafter" single={{ layout, data: {} } as any} />)
    // ============================================================================
    // ASSERT
    // ============================================================================
    await waitFor(() => expect(messages.saveTraderActionConfirmed).toHaveBeenCalledWith({ type: 'crafter-material-load', name: 'Ore', unit: 'item' }))
})
