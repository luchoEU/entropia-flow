jest.mock('snabbdom', () => ({
    h: (selector: string, data: unknown, children: unknown[]) => {
        selector.startsWith('svg')
        return { sel: selector, data, children }
    },
}))

import React from 'react'
import reactElementToVNode from './ReactToSnabb'
import { parseHtmlToReact } from './domParser'

describe('React to Snabbdom conversion', () => {
    it('reproduces the non-string selector supplied by a multi-root layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const fragment = parseHtmlToReact('<p>First</p><p>Second</p>') as React.ReactElement

        // ============================================================================
        // ACT
        // ============================================================================
        const selector = fragment.type

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(typeof selector).toBe('symbol')
    })

    it('renders all nodes from a multi-root layout without a fragment selector', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = parseHtmlToReact('<p>First</p><p>Second</p>')
        const container = React.createElement('div', null, layout)

        // ============================================================================
        // ACT
        // ============================================================================
        const vnode = reactElementToVNode(container)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(vnode?.children?.map(child => (child as any).sel)).toEqual(['p', 'p'])
    })

    it('reproduces why selector-based menu clicks cannot see data properties', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const element = document.createElement('div')

        // ============================================================================
        // ACT
        // ============================================================================
        ;(element as any)['data-layout'] = 'layout-one'

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(element.matches('[data-layout]')).toBe(false)
    })

    it('places menu data and accessibility values in HTML attributes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const node = React.createElement('button', { 'data-layout': 'layout-one', 'data-role': 'hunter', 'aria-label': 'Select layout', className: 'menu-item' })

        // ============================================================================
        // ACT
        // ============================================================================
        const vnode = reactElementToVNode(node)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(vnode?.data?.attrs).toEqual({ 'data-layout': 'layout-one', 'data-role': 'hunter', 'aria-label': 'Select layout' })
        expect(vnode?.data?.props?.className).toBe('menu-item')
        expect(vnode?.data?.props?.['data-layout']).toBeUndefined()
    })

    it('keeps HTML tabindex keyboard-accessible through overlay rendering', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const element = parseHtmlToReact('<div tabindex="0" title="Details">Return</div>') as React.ReactElement

        // ============================================================================
        // ACT
        // ============================================================================
        const vnode = reactElementToVNode(element)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(vnode?.data?.props?.tabIndex).toBe('0')
        expect(vnode?.data?.props?.tabindex).toBeUndefined()
    })

})
