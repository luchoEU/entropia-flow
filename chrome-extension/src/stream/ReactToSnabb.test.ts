jest.mock('snabbdom', () => ({
    h: (selector: string, data: unknown, children: unknown[]) => {
        selector.startsWith('svg')
        return { sel: selector, data, children }
    },
}))

import React from 'react'
import reactElementToVNode from './ReactToSnabb'
import { parseHtmlToReact } from './domParser'
import { renderHtmlTemplate, getUsedVariablesInTemplate } from './template'

describe('React to Snabbdom conversion', () => {
    it('reproduces the read-only input list property', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = document.createElement('input')
        // ============================================================================
        // ACT
        // ============================================================================
        const assign = () => { (input as any).list = 'materials' }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(assign).toThrow(TypeError)
    })
    it('renders input list as an attribute so material suggestions work', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const element = parseHtmlToReact('<input list="materials">') as React.ReactElement
        // ============================================================================
        // ACT
        // ============================================================================
        const vnode = reactElementToVNode(element)!
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(vnode.data?.attrs?.list).toBe('materials')
        expect(vnode.data?.props?.list).toBeUndefined()
    })
    it('reproduces why assigning the SVG viewBox as a property fails', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        Object.defineProperty(svg, 'viewBox', { get: () => ({}) })
        // ============================================================================
        // ACT
        // ============================================================================
        const assign = () => { (svg as any).viewBox = '0 0 40 40' }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(assign).toThrow(TypeError)
    })
    it('renders SVG attributes as attributes rather than read-only properties', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const element = parseHtmlToReact('<svg viewBox="0 0 40 40"><path d="M0 0L40 40" stroke-width="3"></path></svg>') as React.ReactElement
        // ============================================================================
        // ACT
        // ============================================================================
        const vnode = reactElementToVNode(element)!
        const path = vnode.children![0] as any
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(vnode.data?.attrs?.viewBox).toBe('0 0 40 40')
        expect(vnode.data?.props?.viewBox).toBeUndefined()
        expect(path.data.attrs.d).toBe('M0 0L40 40')
        expect(path.data.attrs['stroke-width']).toBe('3')
    })
    it('preserves SVG element casing and HTML controls inside foreignObject', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const element = parseHtmlToReact('<svg><linearGradient id="shade"></linearGradient><foreignObject><button disabled>OK</button></foreignObject></svg>') as React.ReactElement
        // ============================================================================
        // ACT
        // ============================================================================
        const svg = reactElementToVNode(element)!
        const gradient = svg.children![0] as any
        const foreign = svg.children![1] as any
        const button = foreign.children[0]
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(gradient.sel).toBe('linearGradient')
        expect(foreign.sel).toBe('foreignObject')
        expect(button.data.props.disabled).toBe(true)
    })
    it('clears disabled controls when a later layout render enables them', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const disabled = reactElementToVNode(parseHtmlToReact('<button disabled="disabled">Overlay</button>') as React.ReactElement)
        const enabled = reactElementToVNode(parseHtmlToReact('<button>Overlay</button>') as React.ReactElement)
        const button = document.createElement('button')
        // ============================================================================
        // ACT
        // ============================================================================
        button.disabled = disabled?.data?.props?.disabled as boolean
        const wasDisabled = button.disabled
        if (enabled?.data?.props?.disabled !== undefined) button.disabled = enabled.data.props.disabled as boolean
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(wasDisabled).toBe(true)
        expect(button.disabled).toBe(false)
    })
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

    it('reproduces why a bare hidden attribute is lost by the DOM property assignment', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const parsed = parseHtmlToReact('<span hidden>internal</span>') as React.ReactElement
        const vnode = reactElementToVNode(parsed)
        const span = document.createElement('span')
        // ============================================================================
        // ACT
        // ============================================================================
        span.hidden = vnode?.data?.props?.hidden as boolean
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(span.hidden).toBe(false)
    })

    it('keeps Hunter data markers invisible while retaining all stream dependencies', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const template = '<div class="hunter-items-root" data-hunter-items></div><span style="display:none">{{hunterItemsState}}{{hunterItemsOutput}}{{hunterItemsError}}{{inventoryMarkups}}{{inventorySessionSettings}}</span>'
        const data = { hunterItemsOutput: {}, hunterItemsError: '', hunterItemsState: '', inventoryMarkups: {}, inventorySessionSettings: {} }
        const parsed = parseHtmlToReact(renderHtmlTemplate(template, data))
        const vnode = reactElementToVNode(React.createElement('div', null, parsed))
        // ============================================================================
        // ACT
        // ============================================================================
        const span = vnode?.children?.find(child => (child as any).sel === 'span') as any
        const used = getUsedVariablesInTemplate(template)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(span.data.style.display).toBe('none')
        for (const name of Object.keys(data)) expect(used).toContain(name)
    })

})
