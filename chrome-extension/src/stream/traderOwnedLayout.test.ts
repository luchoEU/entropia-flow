import { bindLayoutClick } from './layoutClick'
import { executeLayoutJavaScript } from '../background/client/formulaJavaScript'
import { renderHtmlTemplate } from './template'
import { createInitialStreamState } from './defaultLayouts'

const layout = createInitialStreamState().layouts['entropiaflow.trader-owned-items']
const calculate = (state: Record<string, unknown> = {}) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, {
    traderInventory: { available: true, owned: [{ n: 'Ore', q: '2', v: '4.00', c: 'Storage', hidden: { any: false, name: false } }, { n: 'Oil', q: '1', v: '2.00', c: 'AUCTION', hidden: { any: true, name: true } }], favorites: ['Ore', 'Missing'], auction: [{ n: 'Oil', q: '1', v: '2.00', c: 'AUCTION' }] },
    traderSource: { options: { reserve: false }, hidden: { show: true, name: ['Oil'], container: [], value: -1 } },
    traderItemMetadata: { Ore: { markup: { value: '150', unit: '%' }, reserveAmount: '2', notes: 'Keep' } },
    ...state,
}).map(v => [v.name, v.value]))

test('shows owned totals, filtering, favorites and markup without changing the count', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { ownedMu: '1', ownedFavorites: '1', ownedFilter: 'ore' }
    // ============================================================================
    // ACT
    // ============================================================================
    const data = calculate(state)
    const view = data.ownedView as any
    const html = renderHtmlTemplate(layout.htmlTemplate!, data)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(view).toMatchObject({ count: 2, total: '8.00', favorites: true })
    expect(view.rows).toMatchObject([{ n: 'Ore', extra: '2.00', adjustedText: '6.00' }])
    expect(html).toContain('trader-option')
    expect(html).toContain('OWNED ITEMS')
})

test('groups filtered rows and exposes item editing actions', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { ownedTree: '1', ownedSelected: 'Ore', ownedEditField: 'reserve:Ore', ownedGroups: '{"AUCTION":true}' }
    // ============================================================================
    // ACT
    // ============================================================================
    const data = calculate(state)
    const view = data.ownedView as any
    const html = renderHtmlTemplate(layout.htmlTemplate!, data)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(view.groups).toMatchObject([{ name: 'AUCTION', closed: true, total: '2.00' }, { name: 'Storage', closed: false, total: '4.00' }])
    expect(html).toContain('data-stream-action="trader-reserve"')
    expect(html).toContain('value="2"')
    expect(html).toContain('data-stream-action="trader-hide-name"')
})

test('retains unowned favorite placeholders and reports missing data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const noOwned = { traderInventory: { available: true, owned: [], auction: [], favorites: ['Missing'] } }
    // ============================================================================
    // ACT
    // ============================================================================
    const view = calculate(noOwned).ownedView as any
    const error = calculate({ traderInventory: null }).ownedView as any
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(view.rows).toMatchObject([{ n: 'Missing', q: '0', v: '0.00', c: 'NOT OWNED' }])
    expect(error.error).toContain('unavailable')
})

test('binds group state and preserves special names and prefilled markup on save', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const name = 'Ore; A & "B"'
    const container = 'Storage & "Box"'
    const source = {
        traderInventory: { available: true, owned: [{ n: name, q: '2', v: '4.00', c: container }], favorites: [], auction: [] },
        traderSource: { options: {}, hidden: { show: false, name: [], container: [], value: -1 } },
        traderItemMetadata: { [name]: { markup: { value: '135', unit: '%' } } },
    }
    const state: Record<string, string> = {}
    const root = document.createElement('div')
    const actions: Array<{ type: string, name: string, value?: string, unit?: string }> = []
    const redraw = () => {
        const data = calculate({ ...source, ...state })
        root.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, data)
        bindLayoutClick(root, command => {
            if (command.startsWith('set-input:')) { const payload = JSON.parse(command.slice(10)); state[payload.key] = payload.value }
            else if (command.startsWith('set-state:')) Object.assign(state, JSON.parse(command.slice(10)))
            else if (command.startsWith('set:')) command.slice(4).split(';').forEach(part => { const i = part.indexOf('='); state[part.slice(0, i)] = part.slice(i + 1) })
            redraw()
        }, (action, options) => {
            const field = options?.valueState && root.querySelector<HTMLInputElement>(`[data-state-input="${options.valueState}"]`)
            actions.push({ ...action, ...(field ? { value: field.value } : {}) })
        })
    }
    const click = (label: string) => {
        const control = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(button => button.getAttribute('aria-label') === label)
        expect(control).toBeDefined()
        control!.click()
    }
    redraw()
    // ============================================================================
    // ACT
    // ============================================================================
    click('Tree view')
    click(`Toggle ${container}`)
    const closed = root.textContent
    click(`Toggle ${container}`)
    click('Toggle markup values')
    click('Edit markup')
    click('Save markup')
    click('Hide this item')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(closed).not.toContain(name)
    expect(JSON.parse(state.ownedGroups)[container]).toBe(false)
    expect(actions).toContainEqual({ type: 'markup', name, value: '135', unit: '%' })
    expect(actions).toContainEqual({ type: 'trader-hide-name', name, value: 'true' })
})
