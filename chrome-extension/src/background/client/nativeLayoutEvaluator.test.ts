import { isAuditedDirectLayout, isInventoryPreservingCustomLayout, nativeLayoutInputs, prepareNativeModule, tryEvaluateNativeLayout, tryEvaluateNativeModule } from './nativeLayoutEvaluator'
import hunt from '../../view/application/helpers/layout/hunt.entropiaflow.layout.json'
import globals from '../../view/application/helpers/layout/globals.entropiaflow.layout.json'
import skills from '../../view/application/helpers/layout/skills.entropiaflow.layout.json'
import loot from '../../view/application/helpers/layout/loot.entropiaflow.layout.json'
import hunterItems from '../../view/application/helpers/layout/hunter-items.entropiaflow.layout.json'
import traderAuction from '../../view/application/helpers/layout/trader-auction.entropiaflow.layout.json'
import traderOwned from '../../view/application/helpers/layout/trader-owned-items.entropiaflow.layout.json'
import inventory from '../../view/application/helpers/layout/inventory.entropiaflow.layout.json'
import variables from '../../view/application/helpers/layout/variables.entropiaflow.layout.json'
import refined from '../../view/application/helpers/layout/refined.entropiaflow.layout.json'
import history from '../../view/application/helpers/layout/collector-history.entropiaflow.layout.json'
import crafter from '../../view/application/helpers/layout/crafter-blueprints.entropiaflow.layout.json'
import { STANDARD_CHOOSER_FORMULA } from '../../stream/chooserTemplate'
import { overviewJavaScriptUsage } from '../../stream/layoutJavaScriptUsage'
import { executeLayoutJavaScript } from './formulaJavaScript'
import { serialize, deserialize } from 'v8'

describe('restricted native layout evaluation', () => {
    it('only trusts custom formulas with a restricted set of detached inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const safe = 'return { value: Number(inventoryChanges.delta || 0) + Number(damageInflicted.total || 0) };'
        const cleanup = 'var __layoutValues = { value: Number(1) }; for (var __layoutKey in __layoutValues) { if (typeof __layoutValues[__layoutKey] === \"undefined\") delete __layoutValues[__layoutKey]; } return __layoutValues;'
        const unsafe = [
            'inventoryHistory[0].itemlist[0].q = "2"; return {};',
            'const x = inventoryHistory; x[0].itemlist.push({}); return {};',
            'globalThis.saved.push({}); return {};',
            'return { value: someUnknownInput };',
            'return { value: Number.constructor("return this")() };',
            'return { value: inventoryChanges[key] };',
            'const x = Number; return { value: x["con" + "structor"]("return this")() };',
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const accepted = isInventoryPreservingCustomLayout(safe)
        const rejected = unsafe.map(source => isInventoryPreservingCustomLayout(source))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(accepted).toBe(true)
        expect(isInventoryPreservingCustomLayout(cleanup)).toBe(true)
        expect(rejected).toEqual(unsafe.map(() => false))
    })
    it('accepts a Variables layout before optional column and expansion state exists', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const context = { streamVariables: { example: 7 } }
        // ============================================================================
        // ACT
        // ============================================================================
        const inputs = nativeLayoutInputs(variables.formulaJavaScript, context)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(inputs).toBeDefined()
        const native = new Function(...Object.keys(inputs!), variables.formulaJavaScript)(...Object.values(inputs!))
        const interpreted = Object.fromEntries(executeLayoutJavaScript(variables.formulaJavaScript, context).map(item => [item.name, item.value]))
        expect(native).toEqual(interpreted)
    })
    it('prepares bounded module declarations and rejects programs with unbounded or ambiguous behavior', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = 'var total = amount * 2; var label = "ok";'

        // ============================================================================
        // ACT
        // ============================================================================
        const prepared = prepareNativeModule(source, { amount: 4 })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(prepared).toContain('return {')
        expect(prepareNativeModule('while (true) {}', {})).toBeUndefined()
        expect(prepareNativeModule('var total = amount * 2;', { amount: 4, total: 1 })).toBeUndefined()
        expect(prepareNativeModule('var total = foo();', {})).toBeUndefined()
        expect(prepareNativeModule('var changed = delete input.value;', { input: { value: 1 } })).toBeUndefined()
    })
    it('returns native module exports while discarding undefined internal globals', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalWorker = globalThis.Worker
        const originalClone = globalThis.structuredClone
        Object.defineProperty(globalThis, 'Worker', { configurable: true, value: function Worker() {} })
        Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => JSON.parse(JSON.stringify(value)) })
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = tryEvaluateNativeModule('var total = input * 2; var missing;', { input: 4 })
            const frame = document.querySelector('iframe')!
            jest.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
            window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'ready', allowed: true } }))
            window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'result', value: [{ name: 'total', value: 8 }, { name: 'missing', value: undefined }] } }))
            const result = await pending
            await new Promise(resolve => setTimeout(resolve, 60))

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result).toEqual([{ name: 'total', value: 8 }])
        } finally {
            Object.defineProperty(globalThis, 'Worker', { configurable: true, value: originalWorker })
            Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: originalClone })
        }
    })
    it('selects referenced inputs and rejects dynamic and legacy code', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const context = { item: { value: 3 }, unused: [1, 2] }

        // ============================================================================
        // ACT
        // ============================================================================
        const selected = nativeLayoutInputs('return { total: item.value }; // unused', context)
        const dynamic = nativeLayoutInputs('return { total: item[key] };', context)
        const legacy = nativeLayoutInputs('var total = item.value;', context)
        const escape = nativeLayoutInputs('return { total: item.constructor };', context)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected).toEqual({ item: context.item })
        expect(dynamic).toBeUndefined()
        expect(legacy).toBeUndefined()
        expect(escape).toBeUndefined()
    })

    it('accepts audited indexed built-ins while rechecking changed source and inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sources = [hunt, globals, skills, loot, hunterItems, inventory, variables, refined].map(layout => layout.formulaJavaScript)
        const source = 'return { total: input.value };'
        const original = { input: { value: 1 } }
        const updated = { input: { value: 2 } }

        // ============================================================================
        // ACT
        // ============================================================================
        const eligibility = sources.map(code => nativeLayoutInputs(code, Object.fromEntries([...overviewJavaScriptUsage(code).names].map(name => [name.split('.')[0], undefined]))))
        const first = nativeLayoutInputs(source, original)
        const second = nativeLayoutInputs(source, updated)
        const changedSource = nativeLayoutInputs('return { total: input[key] };', updated)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(eligibility.every(value => value !== undefined)).toBe(true)
        // The Trader formula uses Object.create and therefore takes the restricted interpreter path.
        expect(nativeLayoutInputs(traderAuction.formulaJavaScript, {})).toBeUndefined()
        expect(first).toEqual(original)
        expect(second).toEqual(updated)
        expect(changedSource).toBeUndefined()
    })

    it('falls back for inputs that are not ordinary data', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const inputs = [{ input: new Date() }, { input: { get value() { return 1 } } }, { input: () => 1 }]

        // ============================================================================
        // ACT
        // ============================================================================
        const selected = inputs.map(context => nativeLayoutInputs('return { total: input };', context))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected).toEqual([undefined, undefined, undefined])
    })

    it('matches interpreter results for representative built-in inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const empty = { history: [] }
        const cases: [string, Record<string, any>][] = [
            [globals.formulaJavaScript, { gameLogEvents: { globalEvents: [] }, accountStatus: { accountAvatar: '' }, raw: [] }],
            [skills.formulaJavaScript, { gameLogSummary: { skillGains: [] } }],
            [loot.formulaJavaScript, { lootMode: 'solo', lootView: 'list', gameLogSummary: { lootTotals: [], killGroups: [], teamSummary: {} } }],
            [hunt.formulaJavaScript, { currentInventory: { snapshotTime: 1 }, inventoryChanges: { available: true, incomplete: false, huntingDeltaNoMarkup: 5, huntingDeltaWithMarkup: 6 }, inventorySessionSettings: { showMarkup: false }, gameLogSummary: { lootTotals: [] }, gameLogStats: { statistics: { damageInflicted: empty, targetDodgedAttack: empty, targetEvadedAttack: empty, lootStats: empty, killsStats: { history: [{ time: 10 }, { time: 1 }] } } }, baseDPP: '2.8', fixedDPP: '' }],
            [hunterItems.formulaJavaScript, { hunterExpanded: '1', hunterTree: '1', hunterMu: '1', hunterFilter: 'o', hunterItems: { selectedOutput: { available: true, incomplete: false, huntingDeltaNoMarkup: 3, huntingDeltaWithMarkup: 4, auctionChanges: [], huntingDiff: [{ key: 1, n: 'Loot', q: '2', v: '3', c: '' }, { key: 2, n: 'Tool', q: '-1', v: '-1', c: '' }] }, selectedError: '' }, inventorySettings: { markupSettings: { Loot: { value: '150', unit: '%' } } }, inventorySessionSettings: { peds: [] } }],
            [inventory.formulaJavaScript, { currentInventory: { itemRows: [{ name: 'Iron', container: 'Storage', quantity: 12, value: 1.2 }] }, inventorySearch: 'ir' }],
            [variables.formulaJavaScript, { streamVariables: { example: 7, other: 'hello' }, streamVariableMetadata: {}, variablesSearch: 'example', variablesWidthSource: undefined, variablesWidthName: undefined, variablesWidthValue: undefined, variablesWidthSchema: undefined, variablesWidthDescription: undefined, variablesExpanded: undefined }],
            [refined.formulaJavaScript, { inventorySettings: { markupSettings: { 'Force Nexus': { value: '105', unit: '%' } } } }],
        ]

        // ============================================================================
        // ACT
        // ============================================================================
        const results = cases.map(([code, context]) => {
            const inputs = nativeLayoutInputs(code, context)
            expect(inputs).toBeDefined()
            const copy = Object.fromEntries(Object.entries(inputs!).map(([key, value]) => [key, deserialize(serialize(value))]))
            const native = new Function(...Object.keys(copy), code)(...Object.values(copy))
            const interpreter = Object.fromEntries(executeLayoutJavaScript(code, context).map(item => [item.name, item.value]))
            delete native.now
            delete interpreter.now
            return { native, interpreter }
        })

        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const { native, interpreter } of results) expect(native).toEqual(interpreter)
    })

    it('falls back before running code that may access the host', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sources = ['return { x: fetch("https://example.invalid") };', 'return { x: indexedDB };', 'return { x: self };', 'return { x: ({}).constructor };', 'return { x: WebSocket };', 'return { x: importScripts };', 'return { x: Object.getOwnPropertyDescriptor(Object, "constructor") };', 'return { x: ({}).__proto__ };']

        // ============================================================================
        // ACT
        // ============================================================================
        const selected = sources.map(source => nativeLayoutInputs(source, {}))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected.every(value => value === undefined)).toBe(true)
    })

    it('uses a sandboxed opaque iframe and sends isolated inputs after the probe', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalWorker = globalThis.Worker
        const originalClone = globalThis.structuredClone
        Object.defineProperty(globalThis, 'Worker', { configurable: true, value: function Worker() {} })
        Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => JSON.parse(JSON.stringify(value)) })
        const input = { value: 3 }

        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = tryEvaluateNativeLayout('return { total: item.value };', { item: input })
            const frame = document.querySelector('iframe')!
            const send = jest.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})
            window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'ready', allowed: true } }))
            const request = send.mock.calls[0][0]
            request.inputs.item.value = 9
            window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'result', value: [{ name: 'total', value: 3 }] } }))
            const result = await pending
            await new Promise(resolve => setTimeout(resolve, 60))

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
            expect(frame.srcdoc).toContain("connect-src 'none'")
            expect(frame.srcdoc).toContain("default-src 'none'")
            expect(input.value).toBe(3)
            expect(result).toEqual([{ name: 'total', value: 3 }])
            expect(frame.isConnected).toBe(false)
        } finally {
            Object.defineProperty(globalThis, 'Worker', { configurable: true, value: originalWorker })
            Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: originalClone })
        }
    })

    it('cancels a pending worker and removes its iframe', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalWorker = globalThis.Worker
        const originalClone = globalThis.structuredClone
        Object.defineProperty(globalThis, 'Worker', { configurable: true, value: function Worker() {} })
        Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => JSON.parse(JSON.stringify(value)) })
        const controller = new AbortController()
        try {
            const pending = tryEvaluateNativeLayout('return { result: 1 };', {}, { signal: controller.signal })
            const frame = document.querySelector('iframe')!

            // ============================================================================
            // ACT
            // ============================================================================
            controller.abort()

            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
            await new Promise(resolve => setTimeout(resolve, 60))
            expect(frame.isConnected).toBe(false)
        } finally {
            Object.defineProperty(globalThis, 'Worker', { configurable: true, value: originalWorker })
            Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: originalClone })
        }
    })

    it('reports an execution timeout and stops the sandbox', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalWorker = globalThis.Worker
        const originalClone = globalThis.structuredClone
        Object.defineProperty(globalThis, 'Worker', { configurable: true, value: function Worker() {} })
        Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => JSON.parse(JSON.stringify(value)) })
        try {
            const pending = tryEvaluateNativeLayout('while (true) {} return {};', {}, { timeoutMs: 10 })
            const frame = document.querySelector('iframe')!
            const send = jest.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {})

            // ============================================================================
            // ACT
            // ============================================================================
            window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'ready', allowed: true } }))

            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(pending).rejects.toThrow('Layout execution time limit exceeded')
            expect(send).toHaveBeenCalledWith({ type: 'stop' }, '*')
            await new Promise(resolve => setTimeout(resolve, 60))
            expect(frame.isConnected).toBe(false)
        } finally {
            Object.defineProperty(globalThis, 'Worker', { configurable: true, value: originalWorker })
            Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: originalClone })
        }
    })

    it('falls back when the sandbox cannot prove its restrictions', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalWorker = globalThis.Worker
        const originalClone = globalThis.structuredClone
        Object.defineProperty(globalThis, 'Worker', { configurable: true, value: function Worker() {} })
        Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => JSON.parse(JSON.stringify(value)) })
        try {
            const pending = tryEvaluateNativeLayout('return { result: 1 };', {})
            const frame = document.querySelector('iframe')!

            // ============================================================================
            // ACT
            // ============================================================================
            window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, data: { type: 'ready', allowed: false } }))

            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(pending).resolves.toBeUndefined()
            await new Promise(resolve => setTimeout(resolve, 60))
            expect(frame.isConnected).toBe(false)
        } finally {
            Object.defineProperty(globalThis, 'Worker', { configurable: true, value: originalWorker })
            Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: originalClone })
        }
    })
})


it('audits only the unchanged Trader Owned Items formula and leaves its shared inputs untouched', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const context = {
        traderInventory: { available: true, owned: [{ n: 'Ore', q: '2', v: '4.00', c: 'CARRIED', hidden: { name: false, any: false } }], auction: [], favorites: ['Ore', 'Missing'] },
        traderSource: { options: { reserve: true }, hidden: { name: [], container: [], value: -1 } },
        traderItemMetadata: { Ore: { markup: { value: '110', unit: '%' }, notes: 'Keep' } },
        ownedFavorites: '1', ownedTree: '1', ownedMu: '1',
    }
    const before = JSON.parse(JSON.stringify(context))
    const freeze = (value: any): void => { if (!value || typeof value !== 'object' || Object.isFrozen(value)) return; Object.values(value).forEach(freeze); Object.freeze(value) }
    freeze(context)
    // ============================================================================
    // ACT
    // ============================================================================
    const output = new Function(...Object.keys(context), '"use strict";\n' + traderOwned.formulaJavaScript)(...Object.values(context))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(isAuditedDirectLayout(traderOwned.formulaJavaScript)).toBe(true)
    expect(isAuditedDirectLayout(traderOwned.formulaJavaScript + '\ntraderInventory.owned.pop();')).toBe(false)
    expect(context).toEqual(before)
    expect(output.ownedView.rows.map((row: any) => row.n)).toEqual(expect.arrayContaining(['Ore', 'Missing']))
})

it('audits the unchanged chooser and history without modifying their shared inputs', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const context = {
        layoutNavigation: { canManage: true, layouts: [{ id: 'one', name: 'One', roles: ['hunter'] }], favorites: { hunter: ['one'] }, roles: ['hunter'], trash: [{ name: 'Old' }] },
        activeOverlayRole: 'hunter', chooserSearch: '', chooserView: '',
        inventoryHistory: [
            { meta: { date: 1, total: 2 }, itemlist: [{ n: 'Ore', q: '1', v: '2.00', c: 'A' }, { n: 'Ore', q: '1', v: '2.00', c: 'B' }] },
            { meta: { date: 2, total: 5 }, itemlist: [{ n: 'Ore', q: '2', v: '4.00', c: 'A' }, { n: 'Ore', q: '1', v: '2.00', c: 'C' }] },
        ], inventorySessionBoundary: 1, historyExpanded: '0',
    }
    const before = JSON.parse(JSON.stringify(context))
    const freeze = (value: any): void => { if (!value || typeof value !== 'object' || Object.isFrozen(value)) return; Object.values(value).forEach(freeze); Object.freeze(value) }
    freeze(context)
    // ============================================================================
    // ACT
    // ============================================================================
    const chooser = new Function(...Object.keys(context), '"use strict";\n' + STANDARD_CHOOSER_FORMULA)(...Object.values(context))
    const historyResult = new Function(...Object.keys(context), '"use strict";\n' + history.formulaJavaScript)(...Object.values(context))
    // ============================================================================
    // ASSERT
    // ============================================================================
    for (const source of [STANDARD_CHOOSER_FORMULA, history.formulaJavaScript]) {
        expect(isAuditedDirectLayout(source)).toBe(true)
        expect(isAuditedDirectLayout(source + '\ninventoryHistory.pop();')).toBe(false)
    }
    expect(chooser.chooserData.rows).toHaveLength(1)
    expect(historyResult.historyView.rows).toHaveLength(2)
    expect(context).toEqual(before)
})

it('audits the bundled Blueprint formula without mutating or exposing inventory objects', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const context = {
        inventoryHistory: [{ meta: { date: 10 }, itemlist: [
            { id: '1', n: 'Widget Blueprint', q: '2', v: '1', c: 'CARRIED', r: '0' },
            { id: '2', n: 'Ore', q: '10', v: '2', c: 'CARRIED', r: '0' },
        ] }],
        crafterSource: { catalog: ['Widget Blueprint'], favorites: ['Widget Blueprint'], blueprints: { 'Widget Blueprint': { web: { blueprint: { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', quantity: 2 }] } } } } } } },
        traderItemMetadata: { Ore: { markup: { value: '110', unit: '%' } } },
        crafterSelected: 'Widget Blueprint', crafterScope: 'all', crafterEdit: 'yes', crafterPlanet: 'all',
    }
    const before = JSON.parse(JSON.stringify(context))
    const inventoryObjects = new Set<object>()
    const freeze = (value: any, inventory = false): void => {
        if (!value || typeof value !== 'object' || Object.isFrozen(value)) return
        if (inventory) inventoryObjects.add(value)
        Object.values(value).forEach(child => freeze(child, inventory))
        Object.freeze(value)
    }
    freeze(context.inventoryHistory, true); freeze(context)
    // ============================================================================
    // ACT
    // ============================================================================
    const result = new Function(...Object.keys(context), '"use strict";\n' + crafter.formulaJavaScript)(...Object.values(context))
    const outputObjects = new Set<object>()
    const collect = (value: any): void => { if (!value || typeof value !== 'object' || outputObjects.has(value)) return; outputObjects.add(value); Object.values(value).forEach(collect) }
    collect(result)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(isAuditedDirectLayout(crafter.formulaJavaScript)).toBe(true)
    expect(isAuditedDirectLayout(crafter.formulaJavaScript + '\ninventoryHistory[0].itemlist.pop();')).toBe(false)
    expect(context).toEqual(before)
    expect([...inventoryObjects].some(value => outputObjects.has(value))).toBe(false)
    expect(result.crafterRows).toHaveLength(1)
    expect(result.crafterMaterials).toHaveLength(1)
})
