import { createInitialStreamState, inheritBuiltinLayoutSpecifications, resetLegacyDefinitions, upgradeNavigationChooser, removeRetiredBuiltinLayouts } from './defaultLayouts'
import { exportToSavedLayout, savedToExportLayout, savedToRenderLayout, removeLegacyLayoutSpecifications } from './data.convert'
import { renderHtmlTemplate } from './template'
import { executeLayoutJavaScript, executeDirectJavaScript } from '../background/client/formulaJavaScript'
import Interpreter from 'js-interpreter'
import { serialize, deserialize } from 'v8'
import { Validator } from 'jsonschema'
import schema from './stream-export-layout.schema.json'
import { usesCommonVariables } from './data'
import { PRE_SIGN_IN_CHOOSER_FORMULA, PRE_SIGN_IN_CHOOSER_HTML, PREVIOUS_CHOOSER_FORMULA, STANDARD_CHOOSER_FORMULA, STANDARD_CHOOSER_HTML } from './chooserTemplate'

describe('default stream layouts', () => {
    it('uses shared Globals data without mutating events and tolerates missing modules', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.globals']
        const events = [{ player: 'Ada', name: 'Mob', value: 10, time: 1 }, { player: 'Other', name: 'Mob', value: 20, time: 2 }]
        const before = JSON.stringify(events)
        const calculate = (context: any) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(v => [v.name, v.value])) as any
        // ============================================================================
        // ACT
        // ============================================================================
        const mine = calculate({ gameLogEvents: { globalEvents: events }, accountStatus: { accountAvatar: 'Ada' }, viewMode: 'mine', raw: [] })
        const empty = calculate({ raw: [] })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.resizeMode).toBe('reflow')
        expect(mine.list).toHaveLength(1)
        expect(mine.globalCount).toBe(1)
        expect(mine.globalTotal).toBe(10)
        expect(empty.list).toEqual([])
        expect(JSON.stringify(events)).toBe(before)
    })
    it('gives every bundled layout a clean name and Entropia Flow author', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = createInitialStreamState()
        // ============================================================================
        // ACT
        // ============================================================================
        const layouts = Object.values(state.layouts)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layouts.length).toBeGreaterThan(0)
        for (const layout of layouts) {
            expect(layout.author).toBe('Entropia Flow')
            expect(layout.name).not.toMatch(/^Entropia Flow(?:\s|$)/i)
        }
    })
    it('calculates a chooser using standard navigation variables and layout state', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const context = { layoutNavigation: { layouts: [{ id: 'a', name: 'Alpha', roles: ['hunter'] }, { id: 'b', name: 'Beta', roles: ['trader'] }], roles: ['hunter', 'trader'], favorites: { hunter: ['a'] }, trash: [{ id: 'c', name: 'Deleted' }] }, activeOverlayRole: 'hunter', chooserSearch: 'alp' }
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(STANDARD_CHOOSER_FORMULA, context).map(value => [value.name, value.value])) as any
        const html = renderHtmlTemplate(STANDARD_CHOOSER_HTML, values)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(values.chooserData.rows).toEqual([expect.objectContaining({ id: 'a', favorite: true })])
        expect(html).toContain('data-stream-action="layout-select"')
        expect(html).toContain('Alpha')
        expect(html).not.toContain('Beta')
    })
    it('sorts chooser roles by displayed name and upgrades unchanged formulas', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.chooser']
        layout.formulaJavaScript = PREVIOUS_CHOOSER_FORMULA
        const custom = { ...layout, formulaJavaScript: PREVIOUS_CHOOSER_FORMULA + ' // custom' }
        const context = { layoutNavigation: { roles: ['trader', 'fishing', 'advanced', 'hunter'], layouts: [] }, activeOverlayRole: 'fishing' }
        // ============================================================================
        // ACT
        // ============================================================================
        const upgraded = upgradeNavigationChooser(layout)
        const customUpgraded = upgradeNavigationChooser(custom)
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(value => [value.name, value.value])) as any
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(upgraded).toBe(true)
        expect(customUpgraded).toBe(false)
        expect(values.chooserData.roles.map((role: any) => role.id)).toEqual(['all', 'fishing', 'hunter', 'advanced', 'trader'])
        expect(values.chooserData.roles.find((role: any) => role.id === 'fishing').label).toBe('🎣 Fisher')
        expect(values.chooserData.roles.find((role: any) => role.id === 'fishing').active).toBe(true)
    })
    it('upgrades the saved sorted chooser that still labels fishing Angler', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.chooser']
        layout.formulaJavaScript = PRE_SIGN_IN_CHOOSER_FORMULA.replace('🎣 Fisher', '🎣 Angler')
        const custom = { ...layout, formulaJavaScript: layout.formulaJavaScript + ' // custom' }
        // ============================================================================
        // ACT
        // ============================================================================
        const upgraded = upgradeNavigationChooser(layout)
        const customUpgraded = upgradeNavigationChooser(custom)
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { layoutNavigation: { roles: ['hunter', 'fishing', 'collector'], layouts: [] } }).map(value => [value.name, value.value])) as any
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(upgraded).toBe(true)
        expect(customUpgraded).toBe(false)
        expect(values.chooserData.roles.map((role: any) => role.label)).toEqual(['All', '📦 Collector', '🎣 Fisher', '🎯 Hunter'])
    })
    it('calculates vehicle damage and hit timing over a rolling second', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers().setSystemTime(10000)
        const layout = createInitialStreamState().layouts['entropiaflow.received-damage']
        const calculate = (history: any[]) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { gameLogStats: { statistics: { vehicleDamage: { history } } } }).map(v => [v.name, v.value]))
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const active = calculate([{ time: 9800, value: 4 }, { time: 9800, value: 6 }, { time: 9000, value: 20 }])
            jest.setSystemTime(11000)
            const idle = calculate([{ time: 9800, value: 4 }, { time: 9800, value: 6 }])
            const empty = calculate([])
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(active).toMatchObject({ dps: '10.0', sinceHit: '0.2 s', lastInterval: '0.0 s', hitCount: 2 })
            expect(idle).toMatchObject({ dps: '0.0', sinceHit: '1.2 s', hitCount: 0 })
            expect(empty).toMatchObject({ sinceHit: 'Unavailable', lastInterval: 'Unavailable', hitCount: 0 })
        } finally { jest.useRealTimers() }
    })
    it('uses receipt times for hit timing and falls back for older hits', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers().setSystemTime(10000)
        const layout = createInitialStreamState().layouts['entropiaflow.received-damage']
        const calculate = (history: any[]) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { gameLogStats: { statistics: { vehicleDamage: { history } } } }).map(v => [v.name, v.value]))
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const received = calculate([{ time: 9000, receivedAt: 9700, value: 4 }, { time: 9000, receivedAt: 9200, value: 6 }])
            const mixed = calculate([{ time: 9000, receivedAt: 9700, value: 4 }, { time: 9000, value: 6 }])
            const batched = calculate([{ time: 9000, receivedAt: 9700, value: 4 }, { time: 9000, receivedAt: 9700, value: 6 }])
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(received).toMatchObject({ sinceHit: '0.3 s', lastInterval: '0.5 s', dps: '0.0' })
            expect(mixed).toMatchObject({ sinceHit: '0.3 s', lastInterval: '0.7 s' })
            expect(batched).toMatchObject({ sinceHit: '0.3 s', lastInterval: '0.0 s' })
        } finally { jest.useRealTimers() }
    })

    it('shows the latest hit interval alongside the existing peak hit counter', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers().setSystemTime(10000)
        const layout = createInitialStreamState().layouts['entropiaflow.received-damage']
        const calculate = (history: any[]) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { gameLogStats: { statistics: { vehicleDamage: { history } } } }).map(v => [v.name, v.value]))
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const values = calculate([{ time: 9700, value: 1 }, { time: 9000, value: 2 }, { time: 9500, value: 3 }])
            const single = calculate([{ time: 9700, value: 1 }])
            const html = renderHtmlTemplate(layout.htmlTemplate!, values)
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(values).toMatchObject({ lastInterval: '0.2 s', topHits: 2 })
            expect(single).toMatchObject({ lastInterval: 'Unavailable', topHits: 1 })
            expect(html).toContain('between last hits')
            expect(html).toContain('0.2 s')
            expect(html).toContain('top hits')
        } finally { jest.useRealTimers() }
    })
    it('accepts the existing vehicle damage compatibility value', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers().setSystemTime(10000)
        const layout = createInitialStreamState().layouts['entropiaflow.received-damage']
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { vehicleDamage: { history: [{ time: 9500, value: 4 }, { time: 9800, value: 6 }] } }).map(v => [v.name, v.value]))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(values).toMatchObject({ dps: '10.0', lastInterval: '0.3 s', hitCount: 2 })
        } finally { jest.useRealTimers() }
    })
    it('counts hits in the configured interval without changing DPS', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers().setSystemTime(10000)
        const layout = createInitialStreamState().layouts['entropiaflow.received-damage']
        const calculate = (hitInterval: string) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { hitInterval, gameLogStats: { statistics: { vehicleDamage: { history: [{ time: 9800, value: 4 }, { time: 8100, value: 6 }, { time: 8000, value: 8 }] } } } }).map(v => [v.name, v.value]))
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const twoSeconds = calculate('2')
            const invalid = calculate('0')
            const html = renderHtmlTemplate(layout.htmlTemplate!, twoSeconds)
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(twoSeconds).toMatchObject({ dps: '4.0', interval: 2, hitCount: 2 })
            expect(invalid).toMatchObject({ interval: 1, hitCount: 1 })
            expect(html).toContain('hits in 2 s')
            expect(html).toContain('Edit hit interval')
            expect(layout.resizeMode).toBe('scale')
        } finally { jest.useRealTimers() }
    })
    it('sorts each displayed column in both directions', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.variables']
        const streamVariables = { alpha: 2, beta: 'one' }
        const streamVariableMetadata = { alpha: { source: 'z', description: 'later' }, beta: { source: 'a', description: 'earlier' } }
        const calculate = (sort: string) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { streamVariables, streamVariableMetadata, variablesSort: sort }).map(v => [v.name, v.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const orders = Object.fromEntries(['source', 'name', 'value', 'schema', 'description'].map(key => [key, [calculate(key + ':asc'), calculate(key + ':desc')]]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const key of Object.keys(orders)) {
            const [ascending, descending] = orders[key]
            const values = (data: any) => data.filteredVariableRows.map((row: any) => row[key])
            expect(values(ascending)).toEqual([...values(descending)].reverse())
            expect(renderHtmlTemplate(layout.htmlTemplate!, ascending)).toContain('data-state-key="variablesSort"')
        }
    })
    it('keeps long value previews bounded while retaining the complete expanded value', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.variables']
        const long = 'initial value '.repeat(10000)
        const calculate = (expanded: string) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { streamVariables: { item: long }, variablesExpanded: expanded }).map(v => [v.name, v.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const row = (calculate('').filteredVariableRows as any[])[0]
        const expanded = calculate('v:item').expandedValue as any
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(row.valuePreview.length).toBeLessThan(1000)
        expect(row.valuePreview).toMatch(/^initial value /)
        expect(row.valueTruncated).toBe(true)
        expect(expanded.value).toBe(long)
    })
    it('shows object schemas and expands formatted, colored content', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.variables']
        const source = { sample: { count: 3, label: '<ore>' }, jsonText: '{"count":3}', incomplete: '{unfinished', large: { text: 'a'.repeat(1500) } }
        const calculate = (state: string) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { streamVariables: source, variablesExpanded: state }).map(v => [v.name, v.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const table = calculate('')
        const value = renderHtmlTemplate(layout.htmlTemplate!, calculate('v:sample'))
        const schemaView = renderHtmlTemplate(layout.htmlTemplate!, calculate('s:sample'))
        const jsonText = renderHtmlTemplate(layout.htmlTemplate!, calculate('v:jsonText'))
        const incomplete = renderHtmlTemplate(layout.htmlTemplate!, calculate('v:incomplete'))
        const large = renderHtmlTemplate(layout.htmlTemplate!, calculate('v:large'))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((table.filteredVariableRows as any[]).find(row => row.name === 'sample')).toMatchObject({ schema: '{ count: number, label: string }', description: '' })
        expect(value).toContain('&lt;ore&gt;')
        expect(value).toContain('json-string')
        expect(value).toContain('\n  ')
        expect(schemaView).toContain('count')
        expect(schemaView).toContain('number')
        expect(schemaView).toContain('json-key')
        expect(jsonText).toContain('\n  ')
        expect(incomplete).toContain('{unfinished')
        expect(large).toContain('a'.repeat(1500))
    })
    it('displays a selected complete value in a full-window view', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.variables']
        const context = { streamVariables: { longValue: 'first\nsecond' }, variablesExpanded: 'v:longValue', variablesWidthValue: '320' }
        // ============================================================================
        // ACT
        // ============================================================================
        const data = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, context).map(v => [v.name, v.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, data)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).toContain('first\nsecond')
        expect(html).toContain('data-state-key="variablesExpanded"')
        expect(html).toContain('Back')
        expect(data.variablesWidthValue).toBe(320)
    })
    it('keeps column widths and expanded values independent per overlay', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.variables']
        const source = { alpha: 'A', beta: 'B' }
        const calculate = (state: Record<string, unknown>) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { streamVariables: source, ...state }).map(v => [v.name, v.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const first = calculate({ variablesExpanded: 'v:alpha', variablesWidthValue: '320' })
        const second = calculate({ variablesExpanded: 'v:beta', variablesWidthValue: '180' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.expandedValue).toMatchObject({ name: 'alpha', value: 'A' })
        expect(second.expandedValue).toMatchObject({ name: 'beta', value: 'B' })
        expect([first.variablesWidthValue, second.variablesWidthValue]).toEqual([320, 180])
    })
    it('shows variable metadata in a reflowing five-column layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.variables']
        const inputs = { streamVariables: { avatar: 'Trader' }, streamVariableMetadata: { avatar: { source: 'account', description: 'Avatar name' } }, variablesSearch: '' }
        // ============================================================================
        // ACT
        // ============================================================================
        const data = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, inputs).map(v => [v.name, v.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, data)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.resizeMode).toBe('reflow')
        const container = document.createElement('div'); container.innerHTML = html
        expect(Array.from(container.querySelectorAll('th')).map(th => th.textContent)).toEqual(['Source', 'Name', 'Value', 'Schema', 'Description'])
        expect(data.filteredVariableRows).toEqual([expect.objectContaining({ source: 'account', name: 'avatar', value: 'Trader', schema: 'string', description: 'Avatar name' })])
        expect(layout.cssTemplate).not.toMatch(/width:\s*580px|max-height:\s*400px/)
    })
    it('retains the common data dependency for exact legacy Variables copies', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const legacy = '<div class="variables" data-search-scope><div class="variables-header"><b>Variables</b><input type="search" placeholder="Search variables or values" aria-label="Search variables" data-search-input></div><div class="variables-list"><table><thead><tr><th>Variable</th><th>Value</th></tr></thead><tbody>{{#variableRows}}<tr data-search-row><td>{{name}}</td><td>{{value}}</td></tr>{{/variableRows}}</tbody></table></div></div>'
        const current = createInitialStreamState().layouts['entropiaflow.variables']
        const copy = { ...current, htmlTemplate: legacy, readonly: false, builtinDataSources: undefined }
        // ============================================================================
        // ACT
        // ============================================================================
        const recognized = usesCommonVariables('old-copy', copy, current)
        const unrelated = usesCommonVariables('custom', { ...copy, htmlTemplate: legacy + ' ' }, current)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(recognized).toBe(true)
        expect(unrelated).toBe(false)
    })
    it.each([
        ['entropiaflow.variables', 'variablesSearch', 'streamVariables', {
            avatar: 'Trader', status: 'Ready',
        }, 'filteredVariableRows'],
    ])('filters %s with its layout JavaScript', (id, stateKey, inputKey, rows, outputKey) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts[id as string]
        const query = id === 'entropiaflow.inventory' ? ' STOR ' : ' TRAD '
        // ============================================================================
        // ACT
        // ============================================================================
        const computed = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { [inputKey as string]: rows, [stateKey as string]: query }).map(v => [v.name, v.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, computed)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(computed[outputKey as string]).toHaveLength(1)
        expect(html).toContain('data-state-input')
        expect(html).not.toContain('data-search-scope')
    })

    it('counts full inventory rows and sorts them numerically', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.inventory']
        const items = [{ name: 'Iron', container: 'Storage', quantity: 12, value: 10 }, { name: 'Oil', container: 'Storage', quantity: 2, value: 3 }]
        // ============================================================================
        // ACT
        // ============================================================================
        const computed = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { currentInventory: { itemRows: items }, inventorySearch: 'storage', inventorySort: 'quantity:asc' }).map(v => [v.name, v.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(computed.totalItems).toBe(2)
        expect(renderHtmlTemplate(layout.htmlTemplate!, computed)).toContain('Items: 2')
        expect(computed.totalPED).toBe('13.00')
        expect((computed.inventoryRows as any[]).map(row => row.name)).toEqual(['Oil', 'Iron'])
        expect(computed.quantityAria).toBe('ascending')
    })

    it('exposes all Inventory rows for filtering inside each overlay', () => {
        // ARRANGE
        const layout = createInitialStreamState().layouts['entropiaflow.inventory']
        const items = [{ name: 'Iron', container: 'Storage', quantity: '12', value: '10.00' }, { name: 'Oil', container: 'Carried', quantity: '2', value: '3.00' }]
        // ACT
        const computed = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { currentInventory: { itemRows: items }, inventorySearch: 'iron' }).map(v => [v.name, v.value]))
        const html = renderHtmlTemplate(layout.htmlTemplate!, computed)
        // ASSERT
        expect(computed.filteredInventoryRows).toBeUndefined()
        expect((computed.inventoryRows as any[])).toHaveLength(2)
        expect(html).toContain('data-search-scope')
        expect(html).toContain('data-local-state="true"')
        expect(html.match(/data-search-row/g)).toHaveLength(2)
    })

    it('derives sorted Variables rows from raw values and filters them per overlay', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.variables']
        const streamVariables = { zebra: 0, avatar: 'Trader', nested: { item: 'Ore' }, empty: null, flag: false }
        const calculate = (variablesSearch: string) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { streamVariables, variablesSearch }).map(v => [v.name, v.value]))
        // ============================================================================
        // ACT
        // ============================================================================
        const all = calculate('')
        const filtered = calculate(' ORE ')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((all.filteredVariableRows as any[]).map(({ name, value }) => ({ name, value }))).toEqual([
            { name: 'avatar', value: 'Trader' }, { name: 'empty', value: 'null' }, { name: 'flag', value: 'false' },
            { name: 'nested', value: '{"item":"Ore"}' }, { name: 'zebra', value: '0' },
        ])
        expect(filtered.filteredVariableRows).toEqual([expect.objectContaining({ name: 'nested', value: '{"item":"Ore"}' })])
        expect(calculate('missing').filteredVariableRows).toEqual([])
    })
    it('shows the status without variable refresh duration', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.hunt']
        const root = document.createElement('div')

        // ============================================================================
        // ACT
        // ============================================================================
        root.innerHTML = renderHtmlTemplate(layout.htmlTemplate!, { accountStatus: { statusMessage: 'Next refresh in 1:00' }, __layoutRefreshDurationMs: '5.0' })
        const countdown = root.querySelector('.message')
        const duration = root.querySelector('.variable-refresh')

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(countdown?.textContent).toContain('Next refresh')
        expect(duration).toBeNull()
        expect(layout.cssTemplate).toMatch(/\.message\s*\{[^}]*font-size:\s*10px/)
        expect(layout.cssTemplate).toMatch(/\.message\s*\{[^}]*text-align:\s*center;[^}]*width:\s*100%/)
    })
    it('copies only referenced layout inputs and retains dynamic global access', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let unusedReads = 0
        const context = { used: 2, get unused() { unusedReads++; return 7 } }

        // ============================================================================
        // ACT
        // ============================================================================
        const direct = executeLayoutJavaScript('// this comment is not dynamic access\nreturn { result: used };', context)
        const afterDirect = unusedReads
        const dynamic = executeLayoutJavaScript("return { result: eval('unused') };", context)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(direct).toEqual([{ name: 'result', value: 2 }])
        expect(afterDirect).toBe(0)
        expect(dynamic).toEqual([{ name: 'result', value: 7 }])
        expect(unusedReads).toBeGreaterThan(0)
    })
    it('preserves dynamic global lookup, reflection, assignment, and deletion with deferred inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const context = { selected: 'target', target: { value: 7 }, unrelated: 10 }
        const formula = "var first = window[selected].value; var keys = Object.keys(window); var descriptor = Object.getOwnPropertyDescriptor(window, 'target'); window.target = { value: 9 }; var second = target.value; delete window.target; return { first: first, second: second, hasTarget: keys.indexOf('target') >= 0, described: descriptor.value.value, removed: typeof target };"
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const result = Object.fromEntries(executeLayoutJavaScript(formula, context, undefined, undefined, true, true).map(item => [item.name, item.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
            expect(result).toEqual({ first: 7, second: 9, hasTarget: true, described: 7, removed: 'undefined' })
            expect(context.target.value).toBe(7)
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    it('preserves accessor evaluation order for dynamic global inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        let sequence = 0
        const context = { get first() { return ++sequence }, get second() { return ++sequence } }
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const result = Object.fromEntries(executeLayoutJavaScript("return { values: [window['second'], window['first']] };", context, undefined, undefined, true, true).map(item => [item.name, item.value]))
        // ============================================================================
        // ASSERT
        // ============================================================================
            expect(result.values).toEqual([2, 1])
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    it('preserves nested accessor effects before dynamically reading another input', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        let sequence = 0
        const context = { first: { get value() { return ++sequence } }, second: { get value() { return ++sequence } } }
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const result = Object.fromEntries(executeLayoutJavaScript("return { values: [window['second'].value, window['first'].value] };", context, undefined, undefined, true, true).map(item => [item.name, item.value]))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.values).toEqual([2, 1])
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    it('preserves eager conversion for untrusted proxy inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        let enumerations = 0
        const input = new Proxy({ value: 7 }, { ownKeys(target) { enumerations++; return Reflect.ownKeys(target) } })
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const result = Object.fromEntries(executeLayoutJavaScript('return { value: window.input.value };', { input }).map(item => [item.name, item.value]))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.value).toBe(7)
            expect(enumerations).toBe(1)
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    it('does not convert unrelated inputs into the bundled hunting interpreter', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const empty = { history: [] }
        const unrelatedPayload = [1, 2, 3]
        const context = { currentInventory: { snapshotTime: 1 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: 0, huntingDeltaWithMarkup: 0 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [] }, gameLogStats: { statistics: { damageInflicted: empty, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: empty, killsStats: empty } }, unrelatedPayload }
        const conversion = jest.spyOn((Interpreter as any).prototype, 'nativeToPseudo')

        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const result = executeLayoutJavaScript(createInitialStreamState().layouts['entropiaflow.hunt'].formulaJavaScript!, context, undefined, undefined, true, true)

        // ============================================================================
        // ASSERT
        // ============================================================================
            expect(result.find(value => value.name === 'huntingAvailable')?.value).toBe(true)
            expect(conversion.mock.calls.some(([value]) => value === unrelatedPayload)).toBe(false)
        } finally { conversion.mockRestore(); if (!originalClone) delete (globalThis as any).structuredClone }
    })
    it('measures context copying on the production interpreter path', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const value = { get item() { const end = performance.now() + 15; while (performance.now() < end) {} return 7 } }
        const samples: { stage: string, duration: number }[] = []

        // ============================================================================
        // ACT
        // ============================================================================
        const result = executeLayoutJavaScript('return { result: value.item };', { value }, undefined, (stage, duration) => samples.push({ stage, duration }), false)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual([{ name: 'result', value: 7 }])
        expect(samples.find(sample => sample.stage === 'copy')!.duration).toBeGreaterThanOrEqual(15)
    })
    it('profiles nested layout functions without changing returned values', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = 'function sum(values) { return values.map(x => x * 2).reduce((a, b) => a + b, 0); } return { result: sum([1, 2, 3]) };'
        const samples: { stage: string, duration: number }[] = []

        // ============================================================================
        // ACT
        // ============================================================================
        const expected = executeLayoutJavaScript(source, {})
        const actual = executeLayoutJavaScript(source, {}, undefined, (stage, duration) => samples.push({ stage, duration }))
        const laterSamples: string[] = []
        const afterProfiling = executeLayoutJavaScript(source, {}, undefined, stage => laterSamples.push(stage), false)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
        expect(afterProfiling).toEqual(expected)
        expect(laterSamples).toEqual(['program', 'selection', 'copy', 'creation', 'setup', 'execute'])
        expect(samples.filter(sample => sample.stage.startsWith('function.')).length).toBeGreaterThan(1)
        expect(samples.every(sample => sample.duration >= 0)).toBe(true)
        expect(samples.map(sample => sample.stage)).toEqual(expect.arrayContaining(['program', 'selection', 'copy', 'creation', 'setup', 'execute']))
    })
    it('includes the layout author in the client render payload', () => {
        // ARRANGE
        const layout = { name: 'Custom', author: 'Player', lastModified: 1 }
        // ACT
        const rendered = savedToRenderLayout(layout)
        // ASSERT
        expect(rendered).toMatchObject({ name: 'Custom', author: 'Player' })
    })

    it('defaults legacy definitions to Scale and preserves Reflow through export and import', () => {
        // ARRANGE
        const legacy = { name: 'Old', author: '', lastModified: 0 }
        const reflow = { ...legacy, resizeMode: 'reflow' as const }
        // ACT
        const oldExport = savedToExportLayout(legacy)
        const roundTrip = exportToSavedLayout(savedToExportLayout(reflow))
        // ASSERT
        expect(oldExport.resizeMode).toBe('scale')
        expect(roundTrip.resizeMode).toBe('reflow')
    })
    it('round-trips a minimal definition and its role flags through the import schema', () => {
        // ARRANGE
        const layout = { name: 'Minimal', author: 'Author', lastModified: 1, readonly: true, stared: true } as any
        // ACT
        const exported = JSON.parse(JSON.stringify(savedToExportLayout(layout, ['hunter'])))
        const validation = new Validator().validate(exported, schema)
        const imported = exportToSavedLayout(exported)
        // ASSERT
        expect(validation.valid).toBe(true)
        expect(exported.favoriteRoles).toEqual(['hunter'])
        expect(exported).not.toHaveProperty('state')
        expect(exported).not.toHaveProperty('backgroundType')
        expect(exported).not.toHaveProperty('parameters')
        expect(imported).toMatchObject({ readonly: true, stared: true, name: 'Minimal' })
    })
    it('provides Fishing under the fishing role with its specification', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = createInitialStreamState()
        // ============================================================================
        // ACT
        // ============================================================================
        const layout = state.layouts['entropiaflow.angler']
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.roles).toEqual(['fishing'])
        expect(layout.name).toBe('Fishing')
        expect(layout.htmlTemplate).toContain('data-angler-list')
        expect(layout.htmlTemplate).toContain('data-angler-place')
        expect(layout.layoutSpecification).toContain('UTC date and time')
    })

    it('provides Fish Catalog under the fishing role with its specification', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = createInitialStreamState()
        // ============================================================================
        // ACT
        // ============================================================================
        const layout = state.layouts['entropiaflow.fish-catalog']
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.roles).toEqual(['fishing'])
        expect(layout.htmlTemplate).toContain('data-fish-list')
        expect(layout.layoutSpecification).toContain('https://api.entropianexus.com/fishes')
    })

    it('creates the same built-in layouts for a fresh runtime', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const expected = ['entropiaflow.backgrounds', 'entropiaflow.chooser', 'entropiaflow.default', 'entropiaflow.hunt', 'entropiaflow.mining', 'entropiaflow.angler', 'entropiaflow.fish-catalog', 'entropiaflow.clock', 'entropiaflow.inventory-change', 'entropiaflow.trader-owned-items', 'entropiaflow.chat-trade', 'entropiaflow.trader-auction', 'entropiaflow.loot', 'entropiaflow.globals', 'entropiaflow.skills', 'entropiaflow.received-damage', 'entropiaflow.inventory', 'entropiaflow.variables', 'entropiaflow.crafter', 'entropiaflow.crafting', 'entropiaflow.history']

        // ============================================================================
        // ACT
        // ============================================================================
        const state = createInitialStreamState()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Object.keys(state.layouts)).toEqual(expected)
        expect(state.view).toEqual([])
        expect(Object.entries(state.layouts).every(([id, layout]) => id === 'entropiaflow.chooser' ? !layout.readonly : layout.readonly)).toBe(true)
    })

    it('resets legacy custom layouts once while preserving unrelated data', () => {
        // ARRANGE
        const old: any = createInitialStreamState()
        delete old.definitionVersion
        old.layouts.custom = { name: 'Custom', state: { count: 2 } }
        old.trashLayouts.deleted = { name: 'Deleted' }
        old.layoutEditing = { custom: { undo: [{ name: 'old' }], redo: [], conversation: [{ role: 'user', text: 'old' }] } }
        old.overlayInstances = { custom: { definitionId: 'custom', state: { count: 2 }, backgroundType: 1 } }
        old.modules = [{ id: 'personal', name: 'Personal', source: '', dependencies: [] }]
        old.unrelated = { value: 42 }
        // ACT
        const reset = resetLegacyDefinitions(old)
        reset.layouts.newCustom = { name: 'New' } as any
        const repeated = resetLegacyDefinitions(reset)
        // ASSERT
        expect(reset.layouts.custom).toBeUndefined()
        expect(reset.trashLayouts).toEqual({})
        expect(reset.layoutEditing).toEqual({})
        expect(reset.overlayInstances).toEqual({})
        expect(reset.modules).toEqual(old.modules)
        expect((reset as any).unrelated).toEqual({ value: 42 })
        expect(repeated.layouts.newCustom.name).toBe('New')
    })

    it('removes legacy specifications from exported and imported layouts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { ...createInitialStreamState().layouts['entropiaflow.default'], specification: '<h1>Legacy</h1>' }
        // ============================================================================
        // ACT
        // ============================================================================
        const exported = savedToExportLayout(layout)
        const imported = exportToSavedLayout({ ...exported, specification: layout.specification } as typeof exported)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(exported).not.toHaveProperty('specification')
        expect(imported).not.toHaveProperty('specification')
    })

    it('removes legacy text from extension history without changing unrelated fields', () => {
        // ARRANGE
        const histories = { custom: { past: [{ name: 'Before', specification: 'old' }], future: [{ name: 'After', specification: 'next' }], conversation: [{ specification: 'unrelated' }] } }
        // ACT
        const changed = removeLegacyLayoutSpecifications({ layoutEditing: histories })
        const repeated = removeLegacyLayoutSpecifications({ layoutEditing: histories })
        // ASSERT
        expect(changed).toBe(true)
        expect(repeated).toBe(false)
        expect(histories.custom.past[0]).toEqual({ name: 'Before' })
        expect(histories.custom.future[0]).toEqual({ name: 'After' })
        expect(histories.custom.conversation[0].specification).toBe('unrelated')
    })

    it('publishes the built-in chooser as a cloneable layout capability', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const chooser = createInitialStreamState().layouts['entropiaflow.chooser']
        // ============================================================================
        // ACT
        // ============================================================================
        const exported = savedToExportLayout(chooser)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(chooser.readonly).toBe(false)
        expect(exported.builtinDataSources).toBeUndefined()
        expect(savedToRenderLayout(chooser).builtinDataSources).toBeUndefined()
        expect(exported.htmlTemplate).toContain('data-stream-action="layout-select"')
        expect(exported.resizeMode).toBe('reflow')
    })

    it('uses free-form reflow for the built-in Loot layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = createInitialStreamState().layouts
        // ============================================================================
        // ACT
        // ============================================================================
        const loot = layouts['entropiaflow.loot']
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loot.resizeMode).toBe('reflow')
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
        const result = executeLayoutJavaScript(layout.formulaJavaScript!, { currentInventory: { itemRows: items } })
        const empty = executeLayoutJavaScript(layout.formulaJavaScript!, {})

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.find(variable => variable.name === 'inventoryRows')?.value).toEqual([
            { name: 'Iron', container: 'Storage', quantity: 12, value: '1.20' },
            { name: 'Oil', container: 'Carried', quantity: 3, value: '0.05' },
        ])
        expect(empty.find(variable => variable.name === 'inventoryRows')?.value).toEqual([])
    })

    it('does not share mutable definition data between installations', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = createInitialStreamState()
        const second = createInitialStreamState()

        // ============================================================================
        // ACT
        // ============================================================================
        const firstWithRoles = Object.values(first.layouts).find(layout => layout.roles?.length)!
        const secondWithRoles = second.layouts[Object.keys(first.layouts).find(id => first.layouts[id] === firstWithRoles)!]
        firstWithRoles.roles!.push('standalone-test')

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(secondWithRoles.roles).not.toContain('standalone-test')
    })
    it('returns the bundled calculated values explicitly and retains conditional Hunting exports', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = createInitialStreamState().layouts
        const empty = { history: [] }
        const hunt = { currentInventory: { snapshotTime: 1 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: 5, huntingDeltaWithMarkup: 6 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [] }, gameLogStats: { statistics: { damageInflicted: empty, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: empty, killsStats: { history: [{ time: 10 }, { time: 1 }] } } }, baseDPP: '2.8', fixedDPP: '' }
        const cases: [string, any, string[]][] = [
            ['hunt', hunt, ['huntingAvailable', 'huntingDelta', 'dpp', 'dps', 'lastKillLoot_', 'lastKillDmg', 'prevKillTime']],
            ['globals', { gameLogEvents: { globalEvents: [] }, accountStatus: { accountAvatar: '' }, raw: [] }, ['isAll', 'isMine', 'isPinned', 'list', 'filtered']],
            ['history', {}, ['historyView']],
            ['inventory', {}, ['inventoryRows']],
            ['loot', { lootMode: 'solo', lootView: 'list', gameLogSummary: { lootTotals: [], killGroups: [], teamSummary: {} } }, ['isSolo', 'isSoloList', 'total', 'soloTree', 'teamTable']],
            ['skills', { gameLogSummary: { skillGains: [] } }, ['currentSortKey', 'sortedSkills', 'totalRow', 'sortIconName']],
        ]
        // ============================================================================
        // ACT / ASSERT
        // ============================================================================
        for (const [id, context, expected] of cases) {
            const source = layouts[`entropiaflow.${id}`].formulaJavaScript!
            expect(source).toMatch(/return __layoutValues;\s*$/)
            const result = Object.fromEntries(executeLayoutJavaScript(source, context).map(item => [item.name, item.value]))
            const profiled = Object.fromEntries(executeLayoutJavaScript(source, context, undefined, () => {}).map(item => [item.name, item.value]))
            const direct = Object.fromEntries(executeDirectJavaScript(source, context, true).map(item => [item.name, item.value]))
            if ('now' in result) { delete result.now; delete profiled.now; delete direct.now }
            expect(profiled).toEqual(result)
            expect(direct).toEqual(result)
            expect(Object.keys(result)).toEqual(expect.arrayContaining(expected))
            expect(result).not.toHaveProperty('pad')
            expect(result).not.toHaveProperty('on')
            expect(result).not.toHaveProperty('__layoutValues')
        }
        const noKill = Object.fromEntries(executeLayoutJavaScript(layouts['entropiaflow.hunt'].formulaJavaScript!, { ...hunt, gameLogStats: { statistics: { ...hunt.gameLogStats.statistics, killsStats: empty } } }).map(item => [item.name, item.value]))
        expect(noKill).not.toHaveProperty('lastKillLoot_')
        expect(noKill).not.toHaveProperty('prevKillTime')
        expect(noKill.dps).toBe('0.0')
    })

})

it('renders layout errors safely when a template does not provide its own error display', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const data = { __layoutError: '<img src=x onerror=alert(1)> failed' }
    // ============================================================================
    // ACT
    // ============================================================================
    const automatic = renderHtmlTemplate('<p>Content</p>', data)
    const explicit = renderHtmlTemplate('{{#__layoutError}}<div role="alert">{{__layoutError}}</div>{{/__layoutError}}', data)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(automatic).toContain('role="alert"')
    expect(automatic).toContain('&lt;img')
    expect(automatic).not.toContain('<img')
    expect((explicit.match(/role="alert"/g) ?? [])).toHaveLength(1)
})

it('builds Crafter results and recipe totals from shared data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const input = {
        crafterScope: 'all', crafterSelected: 'Widget Blueprint',
        inventoryHistory: [{ itemlist: [{ id: 'a', n: 'Widget Blueprint', q: 1, v: 0.01, c: 'CARRIED' }, { id: 'b', n: 'Ore', q: 8, v: 0.8, c: 'CARRIED' }] }],
        crafterSource: { catalog: ['Widget Blueprint', 'Other Blueprint'], favorites: ['Widget Blueprint'], blueprints: { 'Widget Blueprint': { web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', quantity: 2, value: 0.1, type: 'Material' }] } } } } } } },
        traderItemMetadata: { Ore: { markup: { value: '150', unit: '%' } } },
    }
    // ============================================================================
    // ACT
    // ============================================================================
    const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, input).map(v => [v.name, v.value])) as any
    const html = renderHtmlTemplate(layout.htmlTemplate!, values)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(layout.roles).toContain('crafter')
    expect(values.crafterCount).toBe(2)
    expect(values.crafterAttempts).toBe(4)
    expect(values.crafterTT).toBe('0.20')
    expect(values.crafterMU).toBe('0.30')
    expect(html).toContain('Widget Blueprint')
    expect(html).not.toMatch(/residue needed:|crafting session|budget/i)
})

it('keeps ownership and limited blueprint attempts unknown without reliable inputs', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const source = { catalog: ['Widget Blueprint (L)'], favorites: [], blueprints: { 'Widget Blueprint (L)': { web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', quantity: 2, value: 0.1 }] } } } } } } }
    const calculate = (input: any) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { crafterScope: 'all', crafterSelected: 'Widget Blueprint (L)', crafterSource: source, ...input }).map(v => [v.name, v.value])) as any
    // ============================================================================
    // ACT
    // ============================================================================
    const offline = calculate({})
    const inventoryHistory = [{ itemlist: [{ id: 'a', n: 'Widget Blueprint (L)', q: 1, c: 'CARRIED' }, { id: 'b', n: 'Ore', q: 8, c: 'CARRIED' }] }]
    const noUses = calculate({ inventoryHistory })
    const knownUses = calculate({ inventoryHistory, crafterUses: '2' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(offline.crafterOwned).toBe('Unknown')
    expect(offline.crafterExecutable).toBe('—')
    expect(noUses.crafterAttempts).toBe(4)
    expect(noUses.crafterExecutable).toBe('—')
    expect(noUses.crafterTotalClicks).toBe(4)
    expect(noUses.crafterBlueprintClicks).toBe('—')
    expect(knownUses.crafterExecutable).toBe('2')
    expect(knownUses.crafterBlueprintClicks).toBe(2)
})

it('scopes nested inventory and guards recipe-chain cycles', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const input = {
        crafterSelected: 'Widget Blueprint', crafterPlanet: 'Calypso', crafterTrail: '["Ore Blueprint"]', crafterScope: 'all',
        inventoryHistory: [{ itemlist: [
            { id: 'box', n: 'Box', q: 1, c: 'STORAGE (Planet Calypso)' },
            { id: 'ore', r: 'box', n: 'Ore', q: 8, c: 'Box' },
            { id: 'other', n: 'Ore', q: 99, c: 'STORAGE (Arkadia)' },
            { id: 'bp', n: 'Widget Blueprint', q: 1, c: 'CARRIED' },
        ] }],
        crafterSource: { catalog: ['Widget Blueprint', 'Ore Blueprint', 'Ore Blueprint (L)'], favorites: [], blueprints: { 'Widget Blueprint': { web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', quantity: 2, value: 0.1 }] } } } } } } },
    }
    // ============================================================================
    // ACT
    // ============================================================================
    const data = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, input).map(v => [v.name, v.value])) as any
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(data.crafterMaterials[0].available).toBe(8)
    expect(data.crafterAttempts).toBe(4)
    expect(data.crafterMaterials[0].stacks[0].path).toBe('STORAGE (Planet Calypso) / Box')
    expect(data.crafterMaterials[0].blueprints.map((row: any) => row.name)).toEqual(['Ore Blueprint (L)'])
    expect(data.crafterTrailParent).toBe('Ore Blueprint')
})

it('searches a large catalog without loading individual recipes', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const catalog = Array.from({ length: 1500 }, (_, i) => `Blueprint ${i}`)
    // ============================================================================
    // ACT
    // ============================================================================
    const data = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { crafterScope: 'all', crafterQuery: '1499', crafterSource: { catalog, blueprints: {}, favorites: [] } }).map(v => [v.name, v.value])) as any
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(data.crafterRows.map((row: any) => row.name)).toEqual(['Blueprint 1499'])
})

it('keeps Crafter filters and drafts specific to each overlay state', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const source = { catalog: ['Iron Blueprint', 'Oil Blueprint'], favorites: ['Oil Blueprint'], blueprints: {} }
    const calculate = (state: Record<string, unknown>) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { crafterSource: source, crafterScope: 'all', ...state }).map(v => [v.name, v.value])) as any
    // ============================================================================
    // ACT
    // ============================================================================
    const first = calculate({ crafterQuery: 'iron', crafterSelected: 'Iron Blueprint', crafterEdit: 'yes', crafterRecipeDraft: '[{"name":"Ore","quantity":"2"}]' })
    const second = calculate({ crafterQuery: 'oil', crafterFavorites: 'yes', crafterSelected: 'Oil Blueprint', crafterEdit: 'yes', crafterRecipeDraft: '[{"name":"Oil","quantity":"4"}]' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.crafterRows.map((row: any) => row.name)).toEqual(['Iron Blueprint'])
    expect(second.crafterRows.map((row: any) => row.name)).toEqual(['Oil Blueprint'])
    expect(first.crafterDraftRows[0].name).toBe('Ore')
    expect(second.crafterDraftRows[0].name).toBe('Oil')
})

it('loads missing local recipe item values and uses cached values behind partial overrides', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const context = { crafterSelected: 'Widget Blueprint', crafterSource: { catalog: ['Widget Blueprint'], blueprints: { 'Widget Blueprint': { user: { materials: [{ name: 'Ore', quantity: '2' }] } } } }, traderItemMetadata: {} }
    const calculate = (input: any) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, input).map(v => [v.name, v.value])) as any
    // ============================================================================
    // ACT
    // ============================================================================
    const missing = calculate(context)
    const cached = calculate({ ...context, traderItemMetadata: { Ore: { user: { type: 'Metal' }, web: { item: { data: { value: { value: 0.1 } } } } } } })
    const overridden = calculate({ ...context, traderItemMetadata: { Ore: { user: { value: 0.3 }, web: { item: { data: { value: { value: 0.1 } } } } } } })
    const failed = calculate({ ...context, traderItemMetadata: { Ore: { web: { item: { errors: [{ message: 'Unavailable' }] } } } } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(missing.crafterMaterials[0].autoLoadItem).toBe(true)
    expect(renderHtmlTemplate(layout.htmlTemplate!, missing)).toContain('data-crafter-item-autoload')
    expect(cached.crafterTT).toBe('0.20')
    expect(cached.crafterMaterials[0].autoLoadItem).toBe(false)
    expect(overridden.crafterTT).toBe('0.60')
    expect(failed.crafterMaterials[0]).toMatchObject({ autoLoadItem: false, itemLoadFailed: true })
    expect(renderHtmlTemplate(layout.htmlTemplate!, failed)).toContain('Retry loading Ore')
})

it('recalculates a Crafter material markup draft without changing shared data', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const metadata = { Ore: { markup: { value: '120', unit: '%' } } }
    const common = { crafterSelected: 'Widget Blueprint', crafterSource: { catalog: ['Widget Blueprint'], favorites: [], blueprints: { 'Widget Blueprint': { web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', quantity: 2, value: 0.1 }] } } } } } } }, traderItemMetadata: metadata }
    const calculate = (state: Record<string, unknown>) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...common, ...state }).map(v => [v.name, v.value])) as any
    // ============================================================================
    // ACT
    // ============================================================================
    const editing = calculate({ crafterMarkupName: 'Ore', crafterMarkupDraft: '150', crafterMarkupUnit: '%' })
    const canceled = calculate({})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(editing.crafterMU).toBe('0.30')
    expect(canceled.crafterMU).toBe('0.24')
    expect(metadata.Ore.markup.value).toBe('120')
})

it('loads the promoted Hunt layout resize mode and purpose', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.hunt'
    // ============================================================================
    // ACT
    // ============================================================================
    const layout = createInitialStreamState().layouts[id]
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(layout.resizeMode).toBe('scale')
    expect(layout.purpose).toBe('normal')
})

it('shows net inventory quantities in the Blueprint Run column', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const input = {
        crafterSelected: 'Widget Blueprint (L)',
        inventoryHistory: [{ itemlist: [{ id: 'a', n: 'Ore', q: 8, c: 'CARRIED' }] }],
        crafterSource: { catalog: ['Widget Blueprint (L)'], blueprints: { 'Widget Blueprint (L)': { web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', quantity: 2, value: 0.1, type: 'Refined Metal' }] } } } } } } },
        inventoryChanges: { available: true, incomplete: false, sessionDiff: [
            { n: 'Ore', q: '-5', c: 'CARRIED' }, { n: 'Ore', q: '2', c: 'STORAGE' },
            { n: 'Ore', q: '10', c: 'CARRIED ⭢ STORAGE' }, { n: 'Widget', q: '4', c: 'CARRIED' },
            { n: 'Widget Blueprint (L)', q: '-1', c: 'CARRIED' }, { n: 'Shrapnel', q: '3', c: 'CARRIED ⟹ STORAGE' },
        ] },
    }
    const calculate = (changes: any) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { ...input, inventoryChanges: changes }).map(v => [v.name, v.value])) as any
    // ============================================================================
    // ACT
    // ============================================================================
    const values = calculate(input.inventoryChanges)
    const reset = calculate({ available: true, incomplete: false, sessionDiff: [] })
    const unavailable = calculate({ available: true, incomplete: true, sessionDiff: [] })
    const missing = calculate(undefined)
    const html = renderHtmlTemplate(layout.htmlTemplate!, values)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(layout.dependencies).toContain('inventoryChanges')
    expect(values.crafterMaterials[0].run).toBe('-3')
    expect(values.crafterBlueprintRun).toBe('-1')
    expect(values.crafterOutputRows.find((row: any) => row.name === 'Widget').run).toBe('+4')
    expect(values.crafterOutputRows.find((row: any) => row.name === 'Shrapnel').run).toBe('+3')
    expect(values.crafterOutputRows.find((row: any) => row.name === 'Metal Residue').run).toBe('0')
    expect(reset.crafterMaterials[0].run).toBe('0')
    expect(unavailable.crafterMaterials[0].run).toBe('—')
    expect(missing.crafterMaterials[0].run).toBe('—')
    expect(html).toContain('>+4</td>')
    expect(html).not.toContain('title="Baseline unavailable"')
})

it('automatically requests missing selected blueprint details and stops on errors or existing recipes', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    const calculate = (blueprint: unknown) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, {
        crafterSelected: 'Widget Blueprint', crafterSource: { catalog: [], favorites: [], blueprints: { 'Widget Blueprint': blueprint } },
    }).map(v => [v.name, v.value])) as any

    // ============================================================================
    // ACT
    // ============================================================================
    const missing = calculate({})
    const failed = calculate({ web: { blueprint: { errors: [{ message: 'Failed' }] } } })
    const cached = calculate({ web: { blueprint: { data: { value: { materials: [] } } } } })
    const custom = calculate({ user: { materials: [] } })

    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(missing.crafterRecipeAuto).toBe(true)
    expect(layout.htmlTemplate).toContain('data-crafter-recipe-autoload')
    expect(failed.crafterRecipeAuto).toBe(false)
    expect(cached.crafterRecipeAuto).toBe(false)
    expect(custom.crafterRecipeAuto).toBe(false)
})

it('includes authored requirements in bundled layouts and preserves them in layout files', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layouts = createInitialStreamState().layouts
    const hunting = layouts['entropiaflow.hunt']
    // ============================================================================
    // ACT
    // ============================================================================
    const exported = savedToExportLayout(hunting)
    const imported = exportToSavedLayout(exported)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(hunting.layoutSpecification).toContain('hunting')
    expect(imported.layoutSpecification).toBe(hunting.layoutSpecification)
    expect(new Validator().validate(exported, schema).errors).toEqual([])
    expect(Object.values(layouts).every(layout => !!layout.layoutSpecification)).toBe(true)
})


it('inherits requirements only for unchanged copies with bundled ancestry', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builtins = createInitialStreamState().layouts
    const source = builtins['entropiaflow.hunt']
    const copy = { ...source, name: 'Copy', readonly: false, clonedFrom: 'entropiaflow.hunt', layoutSpecification: undefined }
    const layouts = { copy, changed: { ...copy, cssTemplate: (copy.cssTemplate ?? '') + '/* custom */' }, unrelated: { ...copy, clonedFrom: undefined }, authored: { ...copy, layoutSpecification: 'Mine' } }
    // ============================================================================
    // ACT
    // ============================================================================
    const changed = inheritBuiltinLayoutSpecifications(layouts, builtins)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(changed).toBe(true)
    expect(layouts.copy.layoutSpecification).toBe(source.layoutSpecification)
    expect(layouts.changed.layoutSpecification).toBeUndefined()
    expect(layouts.unrelated.layoutSpecification).toBeUndefined()
    expect(layouts.authored.layoutSpecification).toBe('Mine')
})

it('only assigns a missing imported specification when its bundled match is unique', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = { name: 'Same', author: '', lastModified: 0, htmlTemplate: '<p>Value</p>', cssTemplate: '', layoutSpecification: 'Requirements' }
    const imported = { ...source, layoutSpecification: undefined }
    const ambiguous = { ...imported }
    const changed = { ...imported, htmlTemplate: '<p>Personal</p>' }
    const cleared = { ...imported, layoutSpecification: '' }
    // ============================================================================
    // ACT
    // ============================================================================
    inheritBuiltinLayoutSpecifications({ imported, changed, cleared }, { source })
    inheritBuiltinLayoutSpecifications({ ambiguous }, { source, other: { ...source, layoutSpecification: 'Other requirements' } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(imported.layoutSpecification).toBe('Requirements')
    expect(changed.layoutSpecification).toBeUndefined()
    expect(ambiguous.layoutSpecification).toBeUndefined()
    expect(cleared.layoutSpecification).toBe('')
})

describe('layout menu sign-in', () => {
    const menu = (accountStatusSource?: { status: string; avatar: string }) => {
        const nav = { canManage: true, roles: ['hunter'], layouts: [{ id: 'one', name: 'One', roles: [] }] }
        const context = { layoutNavigation: nav, ...(accountStatusSource ? { accountStatusSource } : {}) }
        const values = Object.fromEntries(executeLayoutJavaScript(STANDARD_CHOOSER_FORMULA, context).map(value => [value.name, value.value])) as any
        return renderHtmlTemplate(STANDARD_CHOOSER_HTML, values)
    }

    it('offers Sign In next to Manage layouts and keeps the roles and layouts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const account = { status: 'signed-out', avatar: '' }

        // ============================================================================
        // ACT
        // ============================================================================
        const html = menu(account)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).toMatch(/Manage layouts<\/button><button[^>]*data-stream-action="account-sign-in"[^>]*>Sign In/)
        expect(html).toContain('data-stream-action="layout-role"')
        expect(html).toContain('data-stream-action="layout-select"')
    })

    it('hides Sign In when signed in, signing in, or connected to the extension', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const accounts = [{ status: 'waiting', avatar: 'Avatar' }, { status: 'signing-in', avatar: '' }, undefined]

        // ============================================================================
        // ACT
        // ============================================================================
        const menus = accounts.map(menu)

        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const html of menus) expect(html).not.toContain('account-sign-in')
    })

    it('adds Sign In to an unmodified saved menu', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = createInitialStreamState().layouts['entropiaflow.chooser']
        layout.htmlTemplate = PRE_SIGN_IN_CHOOSER_HTML
        layout.formulaJavaScript = PRE_SIGN_IN_CHOOSER_FORMULA

        // ============================================================================
        // ACT
        // ============================================================================
        upgradeNavigationChooser(layout)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.htmlTemplate).toBe(STANDARD_CHOOSER_HTML)
        expect(layout.formulaJavaScript).toBe(STANDARD_CHOOSER_FORMULA)
    })
})

describe('retired built-in layouts', () => {
    it('is not shipped, and drops saved built-in copies while keeping the user\'s own', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const stream = {
            layouts: { 'entropiaflow.refined': { readonly: true }, mine: { readonly: false } } as Record<string, { readonly?: boolean }>,
            trashLayouts: { 'entropiaflow.refined': { readonly: false } } as Record<string, { readonly?: boolean }>,
        }

        // ============================================================================
        // ACT
        // ============================================================================
        const shipped = Object.keys(createInitialStreamState().layouts)
        const changed = removeRetiredBuiltinLayouts(stream)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(shipped).not.toContain('entropiaflow.refined')
        expect(changed).toBe(true)
        expect(Object.keys(stream.layouts)).toEqual(['mine'])
        expect(Object.keys(stream.trashLayouts)).toEqual(['entropiaflow.refined'])
    })
})
