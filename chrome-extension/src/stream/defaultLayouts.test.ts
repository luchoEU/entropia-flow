import { createInitialStreamState } from './defaultLayouts'
import { executeFormulaJavaScript } from '../background/client/formulaJavaScript'

describe('default stream layouts', () => {
    it('creates the same built-in layouts for a fresh runtime', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const expected = ['entropiaflow.default', 'entropiaflow.hunt', 'entropiaflow.loot', 'entropiaflow.globals', 'entropiaflow.skills', 'entropiaflow.inventory', 'entropiaflow.variables']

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
