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
    it('labels referenced image aliases and leaves missing images unavailable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '{{image.new}} {{img.new}} {{image.missing}} {{#hidden}}{{image.offscreen}}{{/hidden}}' } as any
        const data = { image: { new: 'asset' }, img: { new: 'asset' } }
        const variables = [{ source: 'image', name: 'image.new', value: 'asset', description: 'Reset' }, { source: 'image', name: 'img.new', value: 'asset', description: 'Reset' }, { source: 'image', name: 'image.unused', value: 'unused' }, { source: 'image', name: 'image.offscreen', value: 'hidden-asset' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, data, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'image.new', source: 'image', description: 'Reset' }), expect.objectContaining({ name: 'img.new', source: 'image' }), expect.objectContaining({ name: 'image.missing', source: '', value: 'Unavailable' })]))
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'image.offscreen', source: 'image', value: 'hidden-asset' })]))
        expect(rows.some(row => row.name === 'image.unused')).toBe(false)
    })
    it('attributes nested values to their actual root and section sources', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '{{killsStats.total}} {{#items}}{{name}} {{outside}}{{/items}}' } as any
        const data = { killsStats: { total: 5 }, items: [{ name: 'One' }], outside: 'root' }
        const variables = [{ source: 'gameLogStats', name: 'killsStats', value: data.killsStats }, { source: 'inventory', name: 'items', value: data.items }, { source: 'background', name: 'outside', value: 'root' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, data, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'killsStats.total', source: 'gameLogStats', value: '5' }),
            expect.objectContaining({ name: 'name', source: 'inventory', value: 'One' }),
            expect.objectContaining({ name: 'outside', source: 'background', value: 'root' })
        ]))
    })
    it('does not guess a source for ambiguous or unavailable nested references', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '{{item.value}} {{item.missing}}' } as any
        const data = { item: { value: 3 } }
        const variables = [{ source: 'first', name: 'item', value: data.item }, { source: 'second', name: 'item', value: data.item }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, data, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'item.value', source: '', value: '3' }),
            expect.objectContaining({ name: 'item.missing', source: '', value: 'Unavailable' })
        ]))
    })
    it('keeps repeated section values from different sources separate', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '{{#first}}{{name}}{{/first}} {{#second}}{{name}}{{/second}}' } as any
        const data = { first: [{ name: 'One' }], second: [{ name: 'Two' }] }
        const variables = [{ source: 'inventory', name: 'first', value: data.first }, { source: 'gameLog', name: 'second', value: data.second }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, data, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'name', source: 'inventory', value: 'One' }), expect.objectContaining({ name: 'name', source: 'gameLog', value: 'Two' })]))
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
        sections[4].open = true
        update([], code)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sections.map(section => section.querySelector('summary')?.textContent)).toEqual(['Information', 'Variables', 'Images', 'Parameters', 'JavaScript', 'CSS', 'HTML'])
        expect(sections[4].open).toBe(true)
        expect(sections[4].querySelector('.token')).not.toBeNull()
        expect(sections[6].querySelector('script')).toBeNull()
        expect(sections[6].textContent).toContain('<script>')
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
        sections[2].open = true
        update([], undefined, content)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initiallyCollapsed).toBe(true)
        expect(sections[2].open).toBe(true)
        expect(sections[2].textContent).toContain('<logo>')
        expect(sections[2].querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AA==')
        expect(sections[2].textContent).toContain('Unavailable')
        expect(sections[3].textContent).toContain('threshold')
        expect(sections[3].textContent).toContain('0')
        expect(sections[2].querySelectorAll('input,textarea,button')).toHaveLength(0)
        expect(sections[3].querySelectorAll('input,textarea,button')).toHaveLength(0)
    })

    it('shows information safely and retains its expanded state when refreshed', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        const update = createOverviewTable(container, jest.fn().mockResolvedValue(undefined))
        const information = { description: '<img src=x>', author: 'Author', lastModified: 'Today', roles: 'Hunter', font: 'Cannot be determined', dependencies: 'Stats' }
        // ============================================================================
        // ACT
        // ============================================================================
        update([], undefined, { information, images: [], parameters: [] })
        const section = container.querySelector('details')!
        const initiallyCollapsed = !section.open
        section.open = true
        update([], undefined, { information: { ...information, author: 'Updated' }, images: [], parameters: [] })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initiallyCollapsed).toBe(true)
        expect(section.open).toBe(true)
        expect(section.textContent).toContain('<img src=x>')
        expect(section.textContent).toContain('Updated')
        expect(section.textContent).toContain('Cannot be determined')
        expect(section.querySelector('img')).toBeNull()
        expect(section.querySelector('input,textarea,button')).toBeNull()
    })

})
