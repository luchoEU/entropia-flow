import { createOverviewTable, highlightOverviewCode, overviewRows, overviewJavaScriptUsage } from './overviewVariables'

describe('overview variables', () => {
    it('labels missing sources and identifies declared built-in inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { builtinDataSources: ['layoutCatalog'], formulaJavaScript: 'return { count: layoutCatalog.length, selected: layoutSnapshots, other: missingInput, item: unlabelled };' } as any
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, {}, [{ name: 'unlabelled', source: '', value: 1 }])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'layoutCatalog', source: 'stream:layouts' }),
            expect.objectContaining({ name: 'layoutSnapshots', source: 'stream:layouts' }),
            expect.objectContaining({ name: 'missingInput', source: 'unknown', value: 'Unavailable' }),
            expect.objectContaining({ name: 'unlabelled', source: 'unknown', value: '1' }),
        ]))
        expect(rows.every(row => !!row.source)).toBe(true)
    })

    it('offers migration guidance only when a legacy input is actually missing', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { formulaJavaScript: 'return { rows: deltaItems, total: loot };' } as any
        // ============================================================================
        // ACT
        // ============================================================================
        const missing = overviewRows(layout, {}, [])
        const userValue = overviewRows(layout, { loot: 'mine' }, [{ source: 'local', name: 'loot', value: 'mine' }])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(missing.find(row => row.name === 'deltaItems')?.description).toContain('inventoryChanges.deltaItems.filter')
        expect(missing.find(row => row.name === 'loot')?.description).toContain('gameLogSummary.lootTotals')
        expect(userValue.find(row => row.name === 'loot')).toMatchObject({ source: 'local', value: 'mine', description: '' })
    })

    it('identifies state keys declared by ordinary layout controls', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '<button data-state-key="selected" data-state-value="x"></button>{{selected}}' } as any
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, {}, [])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'selected', source: 'local', value: 'Unavailable' })]))
    })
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
            expect.objectContaining({ name: 'items', value: '[{\"name\":\"<one>\"},{\"name\":\"two\"}]' }),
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
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'image', source: 'image' }), expect.objectContaining({ name: 'img', source: 'image' })]))
        expect(rows.some(row => row.name.startsWith('image.'))).toBe(false)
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
            expect.objectContaining({ name: 'killsStats', source: 'gameLogStats', value: '{\"total\":5}' }),
            expect.objectContaining({ name: 'items', source: 'inventory' }),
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
            expect.objectContaining({ name: 'item', source: 'first' }),
            expect.objectContaining({ name: 'item', source: 'second' })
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
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'first', source: 'inventory' }), expect.objectContaining({ name: 'second', source: 'gameLog' })]))
        expect(rows.some(row => row.name === 'name')).toBe(false)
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
        expect(sections.map(section => section.querySelector('summary')?.textContent)).toEqual(['Information', 'Variables', 'Images', 'JavaScript', 'CSS', 'HTML'])
        expect(sections[3].open).toBe(true)
        expect(sections[3].querySelector('.token')).not.toBeNull()
        expect(sections[5].querySelector('script')).toBeNull()
        expect(sections[5].textContent).toContain('<script>')
    })

    it('starts sections collapsed and displays read-only images through refresh', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        const isolatedFactory = new Function(`return (${createOverviewTable.toString()})`)() as typeof createOverviewTable
        const update = isolatedFactory(container, jest.fn().mockResolvedValue(undefined))
        const content = { images: [{ name: '<logo>', value: 'data:image/png;base64,AA==', description: 'Logo' }, { name: 'bad', value: 'javascript:alert(1)' }] }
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
        expect(sections[2].querySelectorAll('input,textarea,button')).toHaveLength(0)
    })

    it('shows information safely and retains its expanded state when refreshed', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        const update = createOverviewTable(container, jest.fn().mockResolvedValue(undefined))
        const information = { description: '<img src=x>', author: 'Author', lastModified: 'Today', roles: 'Hunter', dependencies: 'Stats' }
        // ============================================================================
        // ACT
        // ============================================================================
        update([], undefined, { information, images: [] })
        const section = container.querySelector('details')!
        const initiallyCollapsed = !section.open
        section.open = true
        update([], undefined, { information: { ...information, author: 'Updated' }, images: [] })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initiallyCollapsed).toBe(true)
        expect(section.open).toBe(true)
        expect(section.textContent).toContain('<img src=x>')
        expect(section.textContent).toContain('Updated')
        expect(section.textContent).not.toContain('Font')
        expect(section.querySelector('img')).toBeNull()
        expect(section.querySelector('input,textarea,button')).toBeNull()
    })

    it('edits the name with keyboard controls and preserves drafts during refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        document.body.append(container)
        const rename = jest.fn().mockResolvedValue(undefined)
        const update = createOverviewTable(container, jest.fn().mockResolvedValue(undefined), rename)
        const information = { name: 'Original', editable: true, description: 'Description', author: 'Author', lastModified: 'Today', roles: '', dependencies: '' }
        update([], undefined, { information, images: [] })
        // ============================================================================
        // ACT
        // ============================================================================
        const pencil = container.querySelector<HTMLButtonElement>('[aria-label="Edit layout name"]')!
        expect(pencil.style.background).toBe('transparent')
        expect(pencil.previousElementSibling?.textContent).toBe('Original')
        expect((pencil.previousElementSibling as HTMLElement).style.flex).not.toBe('1 1 0%')
        pencil.click()
        const input = container.querySelector<HTMLInputElement>('[aria-label="Layout name"]')!
        expect(input.style.background).toBe('transparent')
        expect(input.style.fontFamily).toBe('inherit')
        expect(input.style.fontSize).toBe('1em')
        expect(container.querySelector<HTMLButtonElement>('[aria-label="Confirm layout name"]')!.style.background).toBe('transparent')
        expect(container.querySelector<HTMLButtonElement>('[aria-label="Cancel layout name"]')!.style.background).toBe('transparent')
        input.value = 'Draft'
        update([], undefined, { information: { ...information, author: 'Updated' }, images: [] })
        expect(container.querySelector('[aria-label="Layout name"]')).toBe(input)
        expect(input.value).toBe('Draft')
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        container.querySelector<HTMLButtonElement>('[aria-label="Edit layout name"]')!.click()
        const next = container.querySelector<HTMLInputElement>('[aria-label="Layout name"]')!
        next.value = 'Renamed'
        next.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
        await Promise.resolve()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rename).toHaveBeenCalledTimes(1)
        expect(rename).toHaveBeenCalledWith('Renamed')
        expect(container.textContent).toContain('Renamed')
        expect(container.textContent!.indexOf('Name')).toBeLessThan(container.textContent!.indexOf('Description'))
        update([], undefined, { information: { ...information, editable: false }, images: [] })
        expect(container.querySelector('[aria-label="Edit layout name"]')).toBeNull()
        container.remove()
    })

    it('retains the name draft after a failed save and supports button cancellation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        const update = createOverviewTable(container, jest.fn(), jest.fn().mockRejectedValue(new Error('Save failed')))
        update([], undefined, { information: { name: 'Original', editable: true, description: '', author: '', lastModified: '', roles: '', dependencies: '' }, images: [] })
        // ============================================================================
        // ACT
        // ============================================================================
        container.querySelector<HTMLButtonElement>('[aria-label="Edit layout name"]')!.click()
        const input = container.querySelector<HTMLInputElement>('[aria-label="Layout name"]')!
        input.value = 'Draft'
        container.querySelector<HTMLButtonElement>('[aria-label="Confirm layout name"]')!.click()
        await Promise.resolve()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(input.value).toBe('Draft')
        expect(container.querySelector('[role="alert"]')!.textContent).toBe('Save failed')
        container.querySelector<HTMLButtonElement>('[aria-label="Cancel layout name"]')!.click()
        expect(container.textContent).toContain('Original')
    })

    it('shows referenced inputs and local outputs while excluding unused and shadowed variables', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { formulaJavaScript: 'const result = used + moduleA.total; function helper(shadowed) { return shadowed; } // unused\nconst label = "unused";', htmlTemplate: '{{shown}}' } as any
        const vars = ['used', 'unused', 'shadowed', 'shown', 'moduleA.total', 'moduleB.total'].map(name => ({ source: name.startsWith('module') ? `module:${name.split('.')[0]}` : 'common', name, value: 1 }))
        vars.push({ source: 'local', name: 'result', value: 2 })
        // ============================================================================
        // ACT
        // ============================================================================
        const names = overviewRows(layout, { shown: 1 }, vars).map(row => row.name)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(names).toEqual(expect.arrayContaining(['used', 'moduleA', 'shown', 'result']))
        expect(names).not.toEqual(expect.arrayContaining(['unused', 'shadowed', 'moduleB.total']))
    })

    it('lets editable layouts assign their author and preserves existing author when it fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        const assign = jest.fn().mockRejectedValue(new Error('Sign in required'))
        const update = createOverviewTable(container, jest.fn(), undefined, assign)
        update([], undefined, { information: { name: 'Test', editable: true, description: '', author: 'Original', lastModified: '', roles: '', dependencies: '' }, images: [] })
        // ============================================================================
        // ACT
        // ============================================================================
        container.querySelector<HTMLButtonElement>('[aria-label="Set author to my avatar"]')!.click()
        await Promise.resolve()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(assign).toHaveBeenCalledTimes(1)
        expect(container.textContent).toContain('Original')
        expect(container.textContent).toContain('Sign in required')
    })

    it('warns when dynamic code prevents determining variable usage', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const code = 'return window[choice] + lookup[key];'
        // ============================================================================
        // ACT
        // ============================================================================
        const result = overviewJavaScriptUsage(code)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.uncertain).toBe(true)
    })

    it('reuses analysis for unchanged source and analyzes changed source independently', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = 'return { value: firstInput };'

        // ============================================================================
        // ACT
        // ============================================================================
        const first = overviewJavaScriptUsage(source)
        const repeated = overviewJavaScriptUsage(source)
        const changed = overviewJavaScriptUsage('return { value: secondInput };')

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(repeated).toBe(first)
        expect(first.names.has('firstInput')).toBe(true)
        expect(changed.names.has('secondInput')).toBe(true)
        expect(changed.names.has('firstInput')).toBe(false)
    })

    it('resolves nested JavaScript inputs and unavailable references', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { formulaJavaScript: 'return { total: inventory.count + absent };' } as any
        const variables = [{ source: 'inventory', name: 'inventory', value: { count: 7 } }, { source: 'local', name: 'total', value: 7 }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, { inventory: { count: 7 } }, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'inventory', source: 'inventory', value: '{\"count\":7}' }), expect.objectContaining({ name: 'absent', value: 'Unavailable' })]))
    })

    it('does not offer author assignment for a read-only layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const container = document.createElement('div')
        const assign = jest.fn()
        const update = createOverviewTable(container, jest.fn(), undefined, assign)
        // ============================================================================
        // ACT
        // ============================================================================
        update([], undefined, { information: { name: 'Test', editable: false, description: '', author: 'Original', lastModified: '', roles: '', dependencies: '' }, images: [] })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(container.querySelector('[aria-label="Set author to my avatar"]')).toBeNull()
        expect(assign).not.toHaveBeenCalled()
    })

    it('shows structured roots once for JavaScript and Mustache references', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { formulaJavaScript: 'return { result: stats.total + moduleA.count };', htmlTemplate: '{{#items}}{{name}} {{rootLabel}}{{/items}} {{stats.total}}' } as any
        const data = { stats: { total: 2 }, moduleA: { count: 3 }, items: [{ name: 'One' }], rootLabel: 'Root' }
        const variables = [{ source: 'stats', name: 'stats', value: data.stats }, { source: 'module:moduleA', name: 'moduleA', value: data.moduleA }, { source: 'module:moduleA', name: 'moduleA.count', value: 3 }, { source: 'inventory', name: 'items', value: data.items }, { source: 'status', name: 'rootLabel', value: 'Root' }, { source: 'local', name: 'result', value: 5 }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, data, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows.map(row => row.name).sort()).toEqual(['items', 'moduleA', 'result', 'rootLabel', 'stats'])
    })

    it('does not promote list-item fields when sections are empty', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '{{#items}}{{player}}{{/items}}' } as any
        const variables = [{ source: 'inventory', name: 'items', value: [] }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, { items: [] }, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows.map(row => row.name)).toEqual(['items'])
    })

    it('follows section fallback without treating item fields as roots', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '{{#items}}{{name}} {{shared}}{{#details}}{{label}} {{shared}}{{/details}}{{/items}}' } as any
        const data = { items: [{ name: 'Item', details: { label: 'Detail' } }], name: 'Root name', shared: 'Root shared' }
        const variables = [{ source: 'inventory', name: 'items', value: data.items }, { source: 'status', name: 'name', value: data.name }, { source: 'status', name: 'shared', value: data.shared }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, data, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows.map(row => row.name).sort()).toEqual(['items', 'shared'])
    })

    it('keeps an independently referenced root even when a list item shadows it', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '{{name}} {{#items}}{{name}}{{/items}}' } as any
        const data = { name: 'Root', items: [{ name: 'Item' }] }
        const variables = [{ source: 'status', name: 'name', value: 'Root' }, { source: 'inventory', name: 'items', value: data.items }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, data, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows.map(row => row.name).sort()).toEqual(['items', 'name'])
    })

    it('follows dotted-path fallback when an item has a partial shadow', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '{{#items}}{{stats.total}}{{/items}}' } as any
        const data = { items: [{ stats: {} }], stats: { total: 4 } }
        const variables = [{ source: 'inventory', name: 'items', value: data.items }, { source: 'status', name: 'stats', value: data.stats }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, data, variables)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows.map(row => row.name).sort()).toEqual(['items', 'stats'])
    })

    it('classifies click state as local and uses only the associated overlay state', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '<button data-click="set:viewMode=mine;set:pinnedName={{player}}">Pin</button><button data-click="copy:notState=1">Copy</button>' } as any
        const variables = [{ source: 'common', name: 'viewMode', value: 'shared' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, { viewMode: 'shared' }, variables, { viewMode: 'mine' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'viewMode', source: 'local', value: 'mine' }), expect.objectContaining({ name: 'pinnedName', source: 'local', value: 'Unavailable' })]))
        expect(rows.some(row => row.name === 'notState')).toBe(false)
    })

    it('shows input state as local with the associated overlay value', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { htmlTemplate: '<input data-state-input="filter"><textarea data-state-input="notes"></textarea>' } as any
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, {}, [], { filter: 'ore' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'filter', source: 'local', value: 'ore' }), expect.objectContaining({ name: 'notes', source: 'local', value: 'Unavailable' })]))
    })

    it('does not guess a click-state value when no overlay is associated', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { formulaJavaScript: 'return { mode: viewMode || "all" };', htmlTemplate: '<button data-click="set:viewMode=mine">Mine</button>' } as any
        // ============================================================================
        // ACT
        // ============================================================================
        const rows = overviewRows(layout, { viewMode: 'common value' }, [])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toContainEqual(expect.objectContaining({ source: 'local', name: 'viewMode', value: 'Unavailable' }))
    })

})
