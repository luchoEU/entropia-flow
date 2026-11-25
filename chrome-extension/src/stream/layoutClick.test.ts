import { bindLayoutClick, copyInventoryRows, restoreReplacementFocus, updateLayoutOverflow } from './layoutClick'

it('decodes an extra JSON string without trimming whitespace and rejects malformed values', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    const button = document.createElement('button')
    button.dataset.stateKey = 'editing'
    button.dataset.stateValue = 'description'
    button.dataset.stateExtraKey = 'draft'
    button.dataset.stateExtraFormat = 'json-string'
    button.dataset.stateExtraValue = JSON.stringify('\n  First line\nSecond line  \n')
    root.appendChild(button)
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    // ============================================================================
    // ACT
    // ============================================================================
    button.click()
    button.dataset.stateExtraValue = '{broken'
    button.click()
    button.dataset.stateExtraValue = '42'
    button.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(dispatch).toHaveBeenCalledWith('set-state:' + JSON.stringify({ draft:'\n  First line\nSecond line  \n', editing:'description' }))
})

it('shows an overflow control only when its text does not fit', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<div data-overflow-control><span data-overflow-text>Some content</span><button data-overflow-button hidden>Expand</button></div>'
    const text = root.querySelector<HTMLElement>('[data-overflow-text]')!
    const button = root.querySelector<HTMLButtonElement>('button')!
    let available = 80
    Object.defineProperty(text, 'clientWidth', { get: () => available })
    Object.defineProperty(text, 'scrollWidth', { get: () => 100 })
    // ============================================================================
    // ACT
    // ============================================================================
    updateLayoutOverflow(root)
    const overflowing = !button.hidden
    available = 120
    updateLayoutOverflow(root)
    const fits = button.hidden
    root.firstElementChild!.setAttribute('data-overflow-truncated', 'true')
    updateLayoutOverflow(root)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(overflowing).toBe(true)
    expect(fits).toBe(true)
    expect(button.hidden).toBe(false)
})

it('resizes a column with the keyboard and stores the width as overlay state', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<table><thead><tr><th><button data-column-resize="columnWidth" aria-label="Resize column"></button></th></tr></thead></table>'
    const header = root.querySelector('th')!
    jest.spyOn(header, 'getBoundingClientRect').mockReturnValue({ width: 120 } as DOMRect)
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(dispatch).toHaveBeenCalledWith('set-input:' + JSON.stringify({ key: 'columnWidth', value: '140' }))
})

it('previews a drag and saves the column width only when the drag ends', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<table><thead><tr><th><button data-column-resize="columnWidth"></button></th></tr></thead></table>'
    const header = root.querySelector('th')!, handle = root.querySelector('button')!
    jest.spyOn(header, 'getBoundingClientRect').mockReturnValue({ width: 120 } as DOMRect)
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    const pointer = (type: string, x: number) => { const event = new MouseEvent(type, { clientX: x, bubbles: true, cancelable: true }); Object.defineProperty(event, 'pointerId', { value: 7 }); return event }
    // ============================================================================
    // ACT
    // ============================================================================
    const down = pointer('pointerdown', 100)
    Object.defineProperty(down, 'target', { value: handle })
    root.onpointerdown!(down as PointerEvent)
    window.dispatchEvent(pointer('pointermove', 160))
    const beforeRelease = dispatch.mock.calls.length
    window.dispatchEvent(pointer('pointerup', 160))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeRelease).toBe(0)
    expect(header.style.width).toBe('180px')
    expect(dispatch).toHaveBeenCalledWith('set-input:' + JSON.stringify({ key: 'columnWidth', value: '180' }))
})

it('activates only the input\'s declared controls for Enter and Escape', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<input data-enter-control="save" data-escape-control="cancel"><button data-control-id="save" data-stream-action="layout-rename" data-action-name="id"></button><button data-control-id="cancel" data-state-key="editing" data-state-value=""></button>'
    const dispatch = jest.fn(), action = jest.fn()
    bindLayoutClick(root, dispatch, action)
    const input = root.querySelector('input')!
    // ============================================================================
    // ACT
    // ============================================================================
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(action).toHaveBeenCalledWith({ type: 'layout-rename', name: 'id' })
    expect(dispatch).toHaveBeenCalledWith('set-input:' + JSON.stringify({ key: 'editing', value: '' }))
})

it('passes a declarative close request with the action data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<button data-stream-action="layout-delete" data-action-name="id" data-action-close-on-success="true"></button>'
    const action = jest.fn()
    bindLayoutClick(root, jest.fn(), action)
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector('button')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(action).toHaveBeenCalledWith({ type: 'layout-delete', name: 'id', closeOnSuccess: true })
})

it('restores focus only when a grouped focused control was replaced', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    document.body.append(root)
    root.innerHTML = '<button data-focus-group="name">Edit</button>'
    const previous = root.firstElementChild as HTMLElement
    previous.focus()
    // ============================================================================
    // ACT
    // ============================================================================
    root.innerHTML = '<input data-focus-group="name">'
    restoreReplacementFocus(root, previous)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(document.activeElement).toBe(root.firstElementChild)
    root.remove()
})

it('does not steal focus after the user focuses another control', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    document.body.append(root)
    root.innerHTML = '<button data-focus-group="name">Edit</button><button id="other">Other</button>'
    const previous = root.querySelector('[data-focus-group]') as HTMLElement
    previous.focus()
    previous.remove()
    root.insertAdjacentHTML('afterbegin', '<input data-focus-group="name">')
    const other = root.querySelector<HTMLElement>('#other')!
    other.focus()
    // ============================================================================
    // ACT
    // ============================================================================
    restoreReplacementFocus(root, previous)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(document.activeElement).toBe(other)
    root.remove()
})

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

it('updates select state and clears dependent state together', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<select data-state-input="target" data-state-clear="draft,snapshot"><option value="a">A</option><option value="b">B</option></select>'
    const select = root.querySelector('select')!
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    // ============================================================================
    // ACT
    // ============================================================================
    select.value = 'b'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(dispatch).toHaveBeenCalledWith('set-state:' + JSON.stringify({ draft: null, snapshot: null, target: 'b' }))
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


it('copies inventory changes in the legacy format and respects decimal settings', async () => {
    // ARRANGE
    const write = jest.fn(async (_text: string) => {})
    const rows = [['Loot', '2', '3.50'], ['Tool', '-1', '(1.25)']]
    // ACT
    await copyInventoryRows(rows, { useComma: async () => true, write })
    // ASSERT
    expect(write).toHaveBeenCalledWith('Loot\t2\t3,50\nTool\t-1\t(1,25)')
})

it('propagates clipboard failures so the layout can report them', async () => {
    // ARRANGE
    const write = jest.fn(async () => { throw new Error('Clipboard denied') })
    // ACT
    const copy = copyInventoryRows([['Ore', '1', '2.00']], { useComma: async () => false, write })
    // ASSERT
    await expect(copy).rejects.toThrow('Clipboard denied')
})

it('copies a history entry without dispatching its surrounding toggle', async () => {
    // ARRANGE
    const root = document.createElement('div')
    const button = document.createElement('button')
    button.dataset.copyRows = JSON.stringify([['Ore', '2', '5.00']])
    root.append(button)
    const dispatch = jest.fn()
    const previous = (globalThis as any).Neutralino
    const settings = jest.spyOn(chrome.storage.local, 'get').mockImplementation((_key: any, callback: any) => callback({ 'settings-features': [] }))
    const writeText = jest.fn(async () => {})
    ;(globalThis as any).Neutralino = { clipboard: { writeText } }
    bindLayoutClick(root, dispatch)
    // ACT
    button.click()
    await new Promise(resolve => setTimeout(resolve, 0))
    // ASSERT
    expect(writeText).toHaveBeenCalledWith('Ore\t2\t5.00')
    expect(button.textContent).toBe('Copied!')
    expect(dispatch).not.toHaveBeenCalled()
    ;(globalThis as any).Neutralino = previous
    settings.mockRestore()
})

it('validates and saves a positive interval and supports keyboard cancellation', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<input data-state-input="draft" data-positive-number-field data-enter-control="save" data-escape-control="cancel"><button data-control-id="save" data-positive-number-state="interval" data-positive-number-input="draft" data-positive-number-editing="editing"></button><button data-control-id="cancel" data-state-key="editing" data-state-value="" data-state-clear="draft"></button>'
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    const input = root.querySelector('input')!
    // ============================================================================
    // ACT
    // ============================================================================
    input.value = '0'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    const rejected = !input.validity.valid && dispatch.mock.calls.length === 0
    input.value = '2.5'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(rejected).toBe(true)
    expect(dispatch).toHaveBeenCalledWith('set-state:' + JSON.stringify({ interval: '2.5', draft: null, editing: null }))
    expect(dispatch).toHaveBeenCalledWith('set-state:' + JSON.stringify({ draft: null, editing: '' }))
})

it('allows an empty optional positive value while rejecting invalid values', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<input data-state-input="draft" data-positive-number-field data-enter-control="save"><button data-control-id="save" data-positive-number-state="fixed" data-positive-number-input="draft" data-positive-number-editing="editing" data-positive-number-allow-empty="true"></button>'
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    const input = root.querySelector('input')!
    // ============================================================================
    // ACT
    // ============================================================================
    input.value = '-1'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    const invalid = !input.validity.valid
    input.value = ''
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(invalid).toBe(true)
    expect(dispatch).toHaveBeenCalledWith('set-state:' + JSON.stringify({ fixed: '', draft: null, editing: null }))
})

it('updates navigation state and its trail together', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<button data-state-key="selection" data-state-value="child" data-state-extra-key="trail" data-state-extra-value="[&quot;parent&quot;]" data-state-clear="draft">Open</button>'
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector('button')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(dispatch).toHaveBeenCalledWith('set-state:' + JSON.stringify({ draft: null, trail: '["parent"]', selection: 'child' }))
})

it('edits and reorders recipe rows in the overlay draft', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<textarea hidden data-state-input="crafterRecipeDraft"></textarea><div data-crafter-recipe-row><input data-crafter-field="name" value="Ore"><input data-crafter-field="quantity" value="2"></div><div data-crafter-recipe-row><input data-crafter-field="name" value="Oil"><input data-crafter-field="quantity" value="1"></div><button data-crafter-recipe-action="up" data-crafter-index="1">Up</button>'
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)
    // ============================================================================
    // ACT
    // ============================================================================
    const quantity = root.querySelector<HTMLInputElement>('[data-crafter-field="quantity"]')!
    quantity.value = '3'
    quantity.dispatchEvent(new Event('input', { bubbles: true }))
    root.querySelector('button')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(dispatch).toHaveBeenLastCalledWith('set-input:' + JSON.stringify({ key: 'crafterRecipeDraft', value: JSON.stringify([{ name: 'Oil', quantity: '1' }, { name: 'Ore', quantity: '3' }]) }))
    expect(root.querySelector('textarea')!.value).toContain('"quantity":"3"')
})

it.each([
    ['MacIntel', { metaKey: true }, 'layout-open-new'],
    ['Win32', { ctrlKey: true }, 'layout-open-new'],
    ['MacIntel', {}, 'layout-select'],
    ['Win32', {}, 'layout-select'],
    ['MacIntel', { ctrlKey: true }, 'layout-select'],
    ['Win32', { metaKey: true }, 'layout-select'],
])('dispatches the platform shortcut for layout selection on %s', (platform, modifiers, expected) => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = document.createElement('div')
    root.innerHTML = '<button data-stream-action="layout-select" data-action-name="example"><span>Example</span></button>'
    const action = jest.fn()
    const original = Object.getOwnPropertyDescriptor(navigator, 'platform')
    Object.defineProperty(navigator, 'platform', { configurable: true, value: platform })
    bindLayoutClick(root, jest.fn(), action)
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector('span')!.dispatchEvent(new MouseEvent('click', { bubbles: true, ...modifiers }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(action).toHaveBeenCalledWith({ type: expected, name: 'example' })
    if (original) Object.defineProperty(navigator, 'platform', original)
    else delete (navigator as any).platform
})
