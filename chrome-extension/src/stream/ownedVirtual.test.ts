import { ownedVirtualTemplate, prepareOwnedVirtual, setupOwnedVirtual } from './ownedVirtual'
import { createInitialStreamState } from './defaultLayouts'
import { renderHtmlTemplate } from './template'

const layout = createInitialStreamState().layouts['entropiaflow.trader-owned-items']
function makeSingle(count: number, extra: Record<string, unknown> = {}) {
    const items = Array.from({ length: count }, (_, i) => ({ n: `Item ${i}`, q: '1', v: '1.00', c: i % 2 ? 'Storage' : 'Carried' }))
    const rows = items.map(item => ({ ...item, base: item.n, selectNext: item.n, hideLabel: 'Hide this item', hideSymbol: '✕', hideNext: 'true' }))
    const groups = ['Carried', 'Storage'].map(name => ({ name, count: rows.filter(row => row.c === name).length, total: '1.00', rows: rows.filter(row => row.c === name) }))
    const data = { ownedView: { rows, groups, count, total: '1.00', expanded: true, tree: extra.ownedTree === '1' } }

    return { layout, data, viewId: `test-${count}-${extra.ownedTree ?? 'list'}` } as any
}

test('renders a bounded window while retaining full totals', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const single = makeSingle(2365)
    // ============================================================================
    // ACT
    // ============================================================================
    const prepared = prepareOwnedVirtual('bounded', single)
    const root = document.createElement('div'); root.innerHTML = renderHtmlTemplate(prepared.layout.htmlTemplate!, prepared.data)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.textContent).toContain('(2365 items)')
    expect(root.querySelectorAll('[data-owned-virtual-key]').length).toBeLessThan(60)
    expect(root.querySelector('.owned-virtual-spacer')).not.toBeNull()
    expect(single.data.ownedView.rows).toHaveLength(2365)
})

test('virtualizes the styled Owned Items layout in list and tree views', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const singles = [makeSingle(2365), makeSingle(2365, { ownedTree: '1' })]
    for (const single of singles) single.layout = { ...single.layout, htmlTemplate: single.layout.htmlTemplate.replace('class="trader-owned"', 'class="trader-owned flow-text"') }
    // ============================================================================
    // ACT
    // ============================================================================
    const roots = singles.map((single, index) => {
        const prepared = prepareOwnedVirtual(`styled-${index}`, single)
        const root = document.createElement('div')
        root.innerHTML = renderHtmlTemplate(prepared.layout.htmlTemplate!, prepared.data)
        return root
    })
    // ============================================================================
    // ASSERT
    // ============================================================================
    for (const root of roots) {
        expect(root.querySelector('.trader-owned.flow-text')).not.toBeNull()
        expect(root.querySelector('[data-owned-virtual-body]')).not.toBeNull()
        expect(root.querySelectorAll('[data-owned-virtual-key]').length).toBeGreaterThan(0)
        expect(root.querySelectorAll('[data-owned-virtual-key]').length).toBeLessThan(60)
    }
})

test('does not recognize an unrelated class containing the owned class name', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const template = layout.htmlTemplate!.replace('class="trader-owned"', 'class="not-trader-owned"')
    // ============================================================================
    // ACT
    // ============================================================================
    const result = ownedVirtualTemplate(template)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBeUndefined()
})

test('windows tree groups and renders the end of the list on scroll', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const single = makeSingle(200, { ownedTree: '1' })
    const prepared = prepareOwnedVirtual('tree-window', single)
    const root = document.createElement('div'); root.innerHTML = '<div class="layout-root">' + renderHtmlTemplate(prepared.layout.htmlTemplate!, prepared.data) + '</div>'
    document.body.append(root)
    const scroller = root.querySelector<HTMLElement>('.layout-root')!
    const body = root.querySelector<HTMLElement>('tbody')!
    scroller.style.overflowY = 'auto'
    Object.defineProperty(scroller, 'clientHeight', { value: 300 })
    scroller.getBoundingClientRect = () => ({ top: 0 } as DOMRect)
    body.getBoundingClientRect = () => ({ top: -scroller.scrollTop } as DOMRect)
    const callbacks: FrameRequestCallback[] = []
    const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => { callbacks.push(fn); return callbacks.length })
    const cleanup = setupOwnedVirtual(root, 'tree-window', single)
    // ============================================================================
    // ACT
    // ============================================================================
    callbacks.shift()!(0)
    scroller.scrollTop = 5000; scroller.dispatchEvent(new Event('scroll')); callbacks.shift()!(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(body.querySelectorAll('[data-owned-virtual-key]').length).toBeLessThan(60)
    expect(body.textContent).toContain('Item ')
    expect((body.querySelector('.owned-virtual-spacer td') as HTMLElement).style.height).not.toBe('0px')
    cleanup(); raf.mockRestore(); root.remove()
})

test('preserves a focused detail draft while scrolling', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const single = makeSingle(200)
    Object.assign(single.data.ownedView.rows[0], { selected: true, reserveEditing: true, draft: '42' })
    const prepared = prepareOwnedVirtual('editor-window', single)
    const root = document.createElement('div'); root.innerHTML = '<div class="layout-root">' + renderHtmlTemplate(prepared.layout.htmlTemplate!, prepared.data) + '</div>'; document.body.append(root)
    const scroller = root.querySelector<HTMLElement>('.layout-root')!, body = root.querySelector<HTMLElement>('tbody')!
    scroller.style.overflowY = 'auto'; Object.defineProperty(scroller, 'clientHeight', { value: 300 })
    scroller.getBoundingClientRect = () => ({ top: 0 } as DOMRect); body.getBoundingClientRect = () => ({ top: -scroller.scrollTop } as DOMRect)
    const callbacks: FrameRequestCallback[] = []; const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => { callbacks.push(fn); return callbacks.length })
    const cleanup = setupOwnedVirtual(root, 'editor-window', single); callbacks.shift()!(0)
    const input = body.querySelector<HTMLInputElement>('[aria-label="Reserve value"]')!; input.value = 'changed'; input.focus()
    // ============================================================================
    // ACT
    // ============================================================================
    scroller.scrollTop = 4000; scroller.dispatchEvent(new Event('scroll')); callbacks.shift()!(0)
    // ============================================================================
    // ASSERT
    // ============================================================================
    const restored = body.querySelector<HTMLInputElement>('[aria-label="Reserve value"]')!
    expect(restored.value).toBe('changed'); expect(document.activeElement).toBe(restored)
    expect(body.querySelectorAll('[data-owned-virtual-key]').length).toBeLessThan(60)
    cleanup(); raf.mockRestore(); root.remove()
})

test('moves keyboard focus to the next virtual window', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const single = makeSingle(200), prepared = prepareOwnedVirtual('keyboard-window', single)
    const root = document.createElement('div'); root.innerHTML = '<div class="layout-root">' + renderHtmlTemplate(prepared.layout.htmlTemplate!, prepared.data) + '</div>'; document.body.append(root)
    const scroller = root.querySelector<HTMLElement>('.layout-root')!, body = root.querySelector<HTMLElement>('tbody')!
    scroller.style.overflowY = 'auto'; Object.defineProperty(scroller, 'clientHeight', { value: 300 })
    scroller.getBoundingClientRect = () => ({ top: 0 } as DOMRect); body.getBoundingClientRect = () => ({ top: -scroller.scrollTop } as DOMRect)
    const callbacks: FrameRequestCallback[] = []; const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => { callbacks.push(fn); return callbacks.length })
    const cleanup = setupOwnedVirtual(root, 'keyboard-window', single); callbacks.shift()!(0)
    const rows = body.querySelectorAll<HTMLElement>('[data-owned-virtual-key]'), last = rows[rows.length - 1]
    const buttons = last.querySelectorAll<HTMLButtonElement>('button'), button = buttons[buttons.length - 1]; button.focus()
    // ============================================================================
    // ACT
    // ============================================================================
    const key = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); button.dispatchEvent(key)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(key.defaultPrevented).toBe(true); expect(document.activeElement).not.toBe(button); expect(scroller.scrollTop).toBeGreaterThan(0)
    cleanup(); raf.mockRestore(); root.remove()
})

test('keeps the bottom spacer in the owned table when item details contain tables', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const single = makeSingle(500)
    single.data.ownedView.rows[0].selected = true
    single.data.usageView = { loaded: true, favorite: [{ name: 'Blueprint', quantity: 2 }], refinings: [] }
    // ============================================================================
    // ACT
    // ============================================================================
    const prepared = prepareOwnedVirtual('nested-usage', single)
    const root = document.createElement('div')
    root.innerHTML = renderHtmlTemplate(prepared.layout.htmlTemplate!, prepared.data)
    const body = root.querySelector('[data-owned-virtual-body]')!
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(body.querySelector('section[aria-label="Item Usage"] table')).not.toBeNull()
    expect(body.lastElementChild?.classList.contains('owned-virtual-spacer')).toBe(true)
    expect(body.querySelector('section[aria-label="Item Usage"] .owned-virtual-spacer')).toBeNull()
})
