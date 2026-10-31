import { createInitialStreamState } from './defaultLayouts'

describe('default stream layouts', () => {
    it('creates the same built-in layouts for a fresh runtime', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const expected = ['entropiaflow.default', 'entropiaflow.hunt', 'entropiaflow.loot', 'entropiaflow.globals', 'entropiaflow.skills']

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
