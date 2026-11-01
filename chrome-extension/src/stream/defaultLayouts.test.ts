import { createInitialStreamState } from './defaultLayouts'
import { exportToSavedLayout, savedToExportLayout } from './data.convert'
import { renderHtmlTemplate } from './template'
import { executeFormulaJavaScript } from '../background/client/formulaJavaScript'

describe('default stream layouts', () => {
    it('creates the same built-in layouts for a fresh runtime', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const expected = ['entropiaflow.default', 'entropiaflow.hunt', 'entropiaflow.loot', 'entropiaflow.globals', 'entropiaflow.skills', 'entropiaflow.inventory', 'entropiaflow.variables', 'entropiaflow.refined', 'entropiaflow.history']

        // ============================================================================
        // ACT
        // ============================================================================
        const state = createInitialStreamState()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Object.keys(state.layouts)).toEqual(expected)
        expect(state.view).toEqual([])
        expect(Object.values(state.layouts).every(layout => layout.readonly)).toBe(true)
    })

    it('provides a goal, data table, and mockup for every built-in layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = createInitialStreamState().layouts

        // ============================================================================
        // ACT
        // ============================================================================
        const specifications = Object.values(layouts).map(layout => layout.specification ?? '')

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(specifications).toHaveLength(9)
        expect(specifications.every(specification => /<h2>Goal<\/h2>/i.test(specification) && /<table/i.test(specification) && /<h2>Mockup<\/h2>/i.test(specification))).toBe(true)
    })

    it('preserves a layout specification through export and import', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { ...createInitialStreamState().layouts['entropiaflow.default'], specification: '<h1>Goal</h1><table></table>' }

        // ============================================================================
        // ACT
        // ============================================================================
        const exported = savedToExportLayout(layout)
        const imported = exportToSavedLayout(exported)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(exported.specification).toBe(layout.specification)
        expect(imported.specification).toBe(layout.specification)
    })

    it('shows loot and cycle amounts in the hunting return tooltip', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.hunt']
        const data = { return_: '105.00%', loot_: '10.50', decay_: '10.00' }

        // ============================================================================
        // ACT
        // ============================================================================
        const container = document.createElement('div')
        container.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, data)
        const control = container.querySelector('.return-container')

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(control?.getAttribute('title')).toBe('Loot: 10.50 PED / Cycle: 10.00 PED')
        expect(control?.querySelector('.return-hint')?.textContent).toBe('ⓘ')
        expect(control?.textContent).toContain('105.00%')
    })

    it('prepares every inventory row for the overlay', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.inventory']
        const items = [
            { name: 'Iron', container: 'Storage', quantity: 12, value: 1.2 },
            { name: 'Oil', container: 'Carried', quantity: 3, value: 0.05 },
        ]

        // ============================================================================
        // ACT
        // ============================================================================
        const result = executeFormulaJavaScript(layout.formulaJavaScript!, { items })
        const empty = executeFormulaJavaScript(layout.formulaJavaScript!, {})

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.find(variable => variable.name === 'inventoryRows')?.value).toEqual([
            { name: 'Iron', container: 'Storage', quantity: 12, value: '1.20' },
            { name: 'Oil', container: 'Carried', quantity: 3, value: '0.05' },
        ])
        expect(empty.find(variable => variable.name === 'inventoryRows')?.value).toEqual([])
    })

    it('does not share mutable layout state between installations', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = createInitialStreamState()
        const second = createInitialStreamState()
        const firstLayout = first.layouts['entropiaflow.globals']
        const secondLayout = second.layouts['entropiaflow.globals']

        // ============================================================================
        // ACT
        // ============================================================================
        firstLayout.state!.standaloneTest = 'changed'
        const firstWithRoles = Object.values(first.layouts).find(layout => layout.roles?.length)!
        const secondWithRoles = second.layouts[Object.keys(first.layouts).find(id => first.layouts[id] === firstWithRoles)!]
        firstWithRoles.roles!.push('standalone-test')

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(secondLayout.state?.standaloneTest).toBeUndefined()
        expect(secondWithRoles.roles).not.toContain('standalone-test')
    })
})
