import { createOverviewTable, highlightOverviewCode, overviewRows } from './overviewVariables'

describe('overview variables', () => {
    it('shows available metadata and nested or missing template references', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '{{#items}}{{name}}{{/items}} {{missing}}' } as any
        const variables = [{ source: 'local', name: 'total', value: 0, description: 'Total' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, { items: [{ name: '<one>' }, { name: 'two' }] }, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([
            expect.objectContaining({ source: 'local', name: 'total', value: '0', description: 'Total' }),
            expect.objectContaining({ name: 'name', value: '<one>, two' }),
            expect.objectContaining({ name: 'missing', value: 'Unavailable' })
        ]))
    })
    it('filters, sorts, copies, and safely renders values', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        const copy = jest.fn().mockResolvedValue(undefined)
        const update = createOverviewTable(container, copy)
        update([{ source: 'local', name: 'z', value: '<img>', description: '' }, { source: 'inventory', name: 'a', value: '42', description: 'count' }])
        // ============================================================================
        // ACT
        // ============================================================================
        const input = container.querySelector('input')!
        input.value = 'local'; input.dispatchEvent(new Event('input'))
        container.querySelector<HTMLButtonElement>('tbody button')!.click()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(container.querySelectorAll('tbody tr')).toHaveLength(1)
        expect(container.querySelector('img')).toBeNull()
        expect(copy).toHaveBeenCalledWith('<img>')
        input.value = ''; input.dispatchEvent(new Event('input'))
        expect(container.querySelector('tbody tr')!.textContent).toContain('inventory')
        ;(container.querySelectorAll('th button')[1] as HTMLButtonElement).click()
        expect(container.querySelector('tbody tr')!.textContent).toContain('local')
    })
    it('shows collapsible, safely highlighted source sections and preserves expansion on refresh', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        const isolatedFactory = new Function(`return (${createOverviewTable.toString()})`)() as typeof createOverviewTable
        const update = isolatedFactory(container, jest.fn().mockResolvedValue(undefined))
        const code = highlightOverviewCode({ formulaJavaScript: 'const x = 1;', cssTemplate: '.x { color: red }', htmlTemplate: '<script>alert(1)</script>' } as any)
        // ============================================================================
        // ACT
        // ============================================================================
        update([], code)
        const sections = Array.from(container.querySelectorAll('details'))
        sections[3].open = true
        update([], code)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sections.map(section => section.querySelector('summary')?.textContent)).toEqual(['Variables', 'Images', 'Parameters', 'JavaScript', 'CSS', 'HTML'])
        expect(sections[3].open).toBe(true)
        expect(sections[3].querySelector('.token')).not.toBeNull()
        expect(sections[5].querySelector('script')).toBeNull()
        expect(sections[5].textContent).toContain('<script>')
    })

    it('starts sections collapsed and displays read-only images and parameters through refresh', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        const isolatedFactory = new Function(`return (${createOverviewTable.toString()})`)() as typeof createOverviewTable
        const update = isolatedFactory(container, jest.fn().mockResolvedValue(undefined))
        const content = { images: [{ name: '<logo>', value: 'data:image/png;base64,AA==', description: 'Logo' }, { name: 'bad', value: 'javascript:alert(1)' }], parameters: [{ name: 'threshold', value: '0', description: 'Limit' }] }
        // ============================================================================
        // ACT
        // ============================================================================
        update([], undefined, content)
        const sections = Array.from(container.querySelectorAll('details'))
        const initiallyCollapsed = sections.every(section => !section.open)
        sections[1].open = true
        update([], undefined, content)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initiallyCollapsed).toBe(true)
        expect(sections[1].open).toBe(true)
        expect(sections[1].textContent).toContain('<logo>')
        expect(sections[1].querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AA==')
        expect(sections[1].textContent).toContain('Unavailable')
        expect(sections[2].textContent).toContain('threshold')
        expect(sections[2].textContent).toContain('0')
        expect(sections[1].querySelectorAll('input,textarea,button')).toHaveLength(0)
        expect(sections[2].querySelectorAll('input,textarea,button')).toHaveLength(0)
    })

})
