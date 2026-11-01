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
