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

test('shows usage categories, quantities and refining navigation for the selected base item', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const bp = (name: string, quantity: number) => ({ name, materials: [{ name: 'Ore', quantity }] })
    const state = {
        ownedSelected: 'Ore',
        crafterSource: { favorites: ['Favorite Blueprint'], blueprints: { 'Favorite Blueprint': {}, 'Owned Blueprint': {} } },
        traderItemMetadata: { Ore: { web: { usage: { data: { value: { blueprints: [bp('Favorite Blueprint', 2), bp('Owned Blueprint', 3), bp('Other Blueprint', 4)], refinings: [{ product: { name: 'Ingot' }, ingredients: [{ name: 'Ore', quantity: 5 }] }] } } } } } },
    }
    // ============================================================================
    // ACT
    // ============================================================================
    const data = calculate(state)
    const html = renderHtmlTemplate(layout.htmlTemplate!, data)
    const usage = data.usageView as any
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(usage.favorite).toMatchObject([{ name: 'Favorite Blueprint', quantity: 2 }])
    expect(usage.owned).toMatchObject([{ name: 'Owned Blueprint', quantity: 3 }])
    expect(usage.other).toMatchObject([{ name: 'Other Blueprint', quantity: 4 }])
    expect(usage.refinings).toMatchObject([{ name: 'Ingot', quantity: 5, trail: '["Ore","Ingot"]' }])
    expect(html).toContain('crafter-unfavorite')
    expect(html).toContain('Open blueprint')
})

test('requests missing usage and displays errors without hiding item details', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const selected = { ownedSelected: 'Ore' }
    // ============================================================================
    // ACT
    // ============================================================================
    const pending = calculate(selected)
    const failed = calculate({ ...selected, traderItemMetadata: { Ore: { web: { usage: { errors: [{ message: 'Unavailable' }] } } } } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderHtmlTemplate(layout.htmlTemplate!, pending)).toContain('data-trader-usage-autoload')
    expect((failed.usageView as any).error).toBe('Unavailable')
    expect(renderHtmlTemplate(layout.htmlTemplate!, failed)).toContain('Error loading Item Usage: Unavailable')
    expect((failed.ownedView as any).rows[0].selected).toBe(true)
})

test('dispatches shared usage and favorite actions and retains refining breadcrumbs', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { ownedSelected: 'Ore', ownedUsageTrail: '["Ore","Ingot"]', crafterSource: { favorites: [], blueprints: { 'Ingot Blueprint': {} } }, traderItemMetadata: { Ingot: { web: { usage: { data: { value: { blueprints: [{ name: 'Ingot Blueprint', materials: [{ name: 'Ingot', quantity: 2 }] }], refinings: [] } } } } } } }
    const root = document.createElement('div')
    root.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, calculate(state))
    const actions: any[] = []
    const commands: string[] = []
    bindLayoutClick(root, command => commands.push(command), action => actions.push(action))
    // ============================================================================
    // ACT
    // ============================================================================
    root.querySelector<HTMLButtonElement>('[data-action-unit="usage"]')!.click()
    root.querySelector<HTMLButtonElement>('[data-stream-action="crafter-favorite"]')!.click()
    root.querySelector<HTMLButtonElement>('[data-state-key="ownedUsageTrail"]')!.click()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(actions).toContainEqual({ type: 'crafter-material-load', name: 'Ingot', unit: 'usage' })
    expect(actions).toContainEqual({ type: 'crafter-favorite', name: 'Ingot Blueprint' })
    expect(commands.some(command => command.includes('ownedUsageTrail') && command.includes('Ore'))).toBe(true)
})

test('filters and sorts item usage without changing owned inventory rows', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = { ownedSelected: 'Ore', ownedUsageFilter: 'blueprint', ownedUsageSort: 'quantity', ownedUsageDescending: '1', traderItemMetadata: { Ore: { web: { usage: { data: { value: { blueprints: [{ name: 'A Blueprint', materials: [{ name: 'Ore', quantity: 1 }] }, { name: 'B Blueprint', materials: [{ name: 'Ore', quantity: 4 }] }], refinings: [{ product: { name: 'Ingot' }, ingredients: [{ name: 'Ore', quantity: 3 }] }] } } } } } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const data = calculate(state)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect((data.usageView as any).other.map((row: any) => row.name)).toEqual(['B Blueprint', 'A Blueprint'])
    expect((data.usageView as any).refinings).toEqual([])
    expect((data.ownedView as any).rows).toHaveLength(2)
})
