import { bindLayoutClick } from './layoutClick'

it('dispatches only the nested action once after repeated binding', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<div data-click="set:sort=name"><span data-click="flowSetLast"><b>Reset</b></span></div>'
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    bindLayoutClick(root, dispatch)

    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector('b')!.click()

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith('flowSetLast')
})

it('sends input state without interpreting its contents as actions', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<input data-state-input="filter">'
    const input = root.querySelector('input')!
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    // ============================================================================
    // ACT
    // ============================================================================
    input.value = 'ore;set:other=value & oil'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(dispatch).toHaveBeenCalledWith('set-input:' + JSON.stringify({ key: 'filter', value: input.value }))
})

it('passes stream actions and their arguments without parsing item names', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<button data-stream-action="favorite" data-action-name="Oil; A &amp; B"><span>Favorite</span></button>'
    const dispatch = jest.fn()
    const action = jest.fn()
    bindLayoutClick(root, dispatch, action)
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector('span')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(action).toHaveBeenCalledWith({ type: 'favorite', name: 'Oil; A & B' })
    expect(dispatch).not.toHaveBeenCalled()
})

it('sets a literal state value without splitting special characters', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<button data-state-key="editing" data-state-value="Oil; A &amp; B">Edit</button>'
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector('button')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(dispatch).toHaveBeenCalledWith('set-input:' + JSON.stringify({ key: 'editing', value: 'Oil; A & B' }))
})

it('passes state references and success cleanup to the action handler', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<button data-stream-action="markup" data-action-name="Oil" data-action-value-state="draft" data-action-clear-state="editing">Save</button>'
    const action = jest.fn()
    bindLayoutClick(root, jest.fn(), action)
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector('button')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(action).toHaveBeenCalledWith({ type: 'markup', name: 'Oil' }, { valueState: 'draft', clearState: 'editing' })
})
