import React from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react'
import StreamViewLayout from './StreamViewLayout'
import messages from '../../services/api/messages'
import { getDefaultStore } from 'jotai'

jest.mock('../hooks/UseBackground', () => () => {})
jest.mock('../../services/api/messages', () => ({ __esModule: true, default: { changeLayoutState: jest.fn(() => true), saveTraderFavoriteConfirmed: jest.fn().mockResolvedValue(undefined) } }))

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
