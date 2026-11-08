import { createInitialStreamState } from './defaultLayouts'
import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { renderHtmlTemplate } from './template'
import { bindLayoutClick } from './layoutClick'
import { domToReact } from './domParser'

describe('inventory history layout', () => {
    it('shows full ordered history, transfers, auction changes, gaps and independent expansion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.history']
        const item = (n: string, q: string, v: string, c: string) => ({ n, q, v, c })
        const history = [
            { meta: { date: 1, total: 1 }, itemlist: [item('Ore', '1', '1', 'Carried')] },
            { meta: { date: 2, total: 1 }, itemlist: [item('Ore', '1', '1', 'Storage'), item('Auction', '1', '1', 'AUCTION')] },
            { meta: { date: 2 }, log: { message: 'Refresh failed' } },
            { meta: { date: 2, total: 1 }, itemlist: [item('Ore', '1', '1', 'Storage')] },
            { meta: { date: 3 } },
            { meta: { date: 4, total: 1 }, itemlist: [item('Ore', '2', '2', 'Storage')] },
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const vars = executeLayoutJavaScript(layout.formulaJavaScript!, { inventoryHistory: history, inventorySessionBoundary: 2, historyExpanded: '1,3' })
        const view = vars.find(v => v.name === 'historyView')!.value as any
        const rendered = renderHtmlTemplate(layout.htmlTemplate!, { historyView: view })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(view.rows).toHaveLength(6)
        expect(view.rows[0].unavailable).toBe(true)
        expect(view.rows[1].invalid).toBe(true)
        expect(view.rows[2].rows).toEqual(expect.arrayContaining([expect.objectContaining({ n: 'Auction', q: '-1', c: 'AUCTION' })]))
        expect(view.rows[4].rows).toEqual(expect.arrayContaining([expect.objectContaining({ n: 'Ore', c: 'Carried ⭢ Storage', v: '(1)' })]))
        expect(view.rows.filter((row: any) => row.expanded)).toHaveLength(2)
        expect(rendered).toContain('Refresh failed')
        expect(rendered).toContain('Session Start')
        expect(rendered).toContain('aria-expanded="true"')
    })
    it('distinguishes loading, empty history and unchanged snapshots', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.history']
        const history = [{ meta: { date: 1 }, itemlist: [] }, { meta: { date: 2 }, itemlist: [] }]
        const view = (context: any) => executeLayoutJavaScript(layout.formulaJavaScript!, context).find(v => v.name === 'historyView')!.value as any
        // ============================================================================
        // ACT
        // ============================================================================
        const loading = view({})
        const empty = view({ inventoryHistory: [] })
        const unchanged = view({ inventoryHistory: history })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loading.loading).toBe(true)
        expect(empty.empty).toBe(true)
        expect(unchanged.rows[0].noChanges).toBe(true)
        expect(unchanged.rows[1].unavailable).toBe(true)
    })
})

it('provides separate copy data for each history comparison', () => {
    // ARRANGE
    const layout = createInitialStreamState().layouts['entropiaflow.history']
    const item = (n: string, q: string, v: string) => ({ n, q, v, c: 'Carried' })
    const history = [{ meta: { date: 1 }, itemlist: [] }, { meta: { date: 2 }, itemlist: [item('Ore', '1', '2.50')] }, { meta: { date: 3 }, itemlist: [item('Ore', '3', '7.50')] }]
    // ACT
    const view = executeLayoutJavaScript(layout.formulaJavaScript!, { inventoryHistory: history }).find(v => v.name === 'historyView')!.value as any
    // ASSERT
    expect(JSON.parse(view.rows[0].copyRows)).toEqual([['Ore', '2', '5.00']])
    expect(JSON.parse(view.rows[1].copyRows)).toEqual([['Ore', '1', '2.50']])
    expect(view.rows[2].copyRows).toBeFalsy()
})

it('places the legacy copy icon in each history entry header', () => {
    // ARRANGE
    const layout = createInitialStreamState().layouts['entropiaflow.history']
    const item = { n: 'Ore', q: '1', v: '2', c: 'Carried' }
    const view = executeLayoutJavaScript(layout.formulaJavaScript!, { inventoryHistory: [{ meta: { date: 1 }, itemlist: [] }, { meta: { date: 2 }, itemlist: [item] }] }).find(v => v.name === 'historyView')!.value as any
    // ACT
    const root = document.createElement('div')
    root.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, { historyView: view })
    const button = root.querySelector<HTMLButtonElement>('.history-entry-header [data-copy-rows]')
    // ASSERT
    expect(button?.querySelector('img')?.getAttribute('src')).toBe('/img/copy.png')
    expect(layout.cssTemplate).toMatch(/\.history-copy img\s*\{[^}]*filter:\s*brightness\(0\) invert\(1\)/)
    expect(layout.cssTemplate).toContain('.history-entry-header:hover .history-copy')
    expect(layout.cssTemplate).toContain('.history-entry-header:focus-within .history-copy')
})

it('keeps the copy button within the styled entry row', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.history']
    const root = document.createElement('div')
    root.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, { historyView: { rows: [{ snapshot: true, title: 'Entry', copyRows: '[]' }] } })

    // ============================================================================
    // ACT
    // ============================================================================
    const header = root.querySelector<HTMLElement>('.history-entry-header')
    const copy = header?.querySelector<HTMLButtonElement>('.history-copy')

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(header?.classList.contains('flow-button')).toBe(true)
    expect(copy?.parentElement).toBe(header)
    expect(layout.cssTemplate).toMatch(/\.history-entry-header\s*\{[^}]*padding:\s*0/)
    expect(layout.cssTemplate).toMatch(/\.history-entry-header \.history-toggle\s*\{[^}]*background:\s*transparent/)
})

it('toggles history rows locally and retains the choice on redraw', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.history']
    const history = [{ meta: { date: 1 }, itemlist: [] }, { meta: { date: 2 }, itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'Carried' }] }]
    const view = executeLayoutJavaScript(layout.formulaJavaScript!, { inventoryHistory: history }).find(v => v.name === 'historyView')!.value as any
    const root = document.createElement('div')
    const markup = renderHtmlTemplate(layout.htmlTemplate!, { historyView: view })
    root.innerHTML = markup
    const other = document.createElement('div')
    other.innerHTML = markup
    const restoredView = executeLayoutJavaScript(layout.formulaJavaScript!, { inventoryHistory: history, historyExpanded: '1' }).find(v => v.name === 'historyView')!.value as any
    const restored = document.createElement('div')
    restored.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, { historyView: restoredView })
    const dispatch = jest.fn()
    bindLayoutClick(root, dispatch)

    // ============================================================================
    // ACT
    // ============================================================================
    const toggle = root.querySelector<HTMLButtonElement>('[data-local-history-toggle]')!
    toggle.click()
    const expanded = toggle.getAttribute('aria-expanded')
    const visible = !toggle.closest('.history-entry')!.querySelector<HTMLElement>('.history-detail')!.hidden
    root.innerHTML = markup
    bindLayoutClick(root, dispatch)

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(expanded).toBe('true')
    expect(visible).toBe(true)
    expect(dispatch).toHaveBeenCalledWith('set-local-input:' + JSON.stringify({ key: 'historyExpanded', value: '1' }))
    expect(root.querySelector('[data-local-history-toggle]')?.getAttribute('aria-expanded')).toBe('true')
    expect(root.querySelector<HTMLElement>('.history-detail')?.hidden).toBe(false)
    expect(other.querySelector('[data-local-history-toggle]')?.getAttribute('aria-expanded')).toBe('false')
    expect(restored.querySelector('[data-local-history-toggle]')?.getAttribute('aria-expanded')).toBe('true')
    expect(restored.querySelector<HTMLElement>('.history-detail')?.hidden).toBe(false)
    expect((domToReact(other.querySelector('.history-detail')!) as any).props.hidden).toBeTruthy()
})
