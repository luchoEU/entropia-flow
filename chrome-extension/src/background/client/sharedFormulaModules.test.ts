import { dataSnapshot, isolateLayoutSourceContext, evaluateSharedModules as evaluateRawModules, evaluateSharedModulesAsync as evaluateRawModulesAsync } from './sharedFormulaModules'
import { SharedFormulaModule } from '../../stream/data'
import { initialSharedModules, DEFAULT_LAYOUT_VERSIONS_MODULE } from '../../stream/defaultFormulaModules'
import { getDifference } from '../../view/application/helpers/diff'
import { executeFormulaJavaScript, executeFormulaJavaScriptAsync, executeLayoutJavaScript, executeDirectJavaScript } from './formulaJavaScript'
import { DEFAULT_INVENTORY_FORMULA } from '../../stream/defaultInventoryFormula'
import { DEFAULT_TRADER_INVENTORY_MODULE } from '../../stream/defaultTraderInventoryModule'
import { deserialize, serialize } from 'v8'
import { Worker as NodeWorker } from 'worker_threads'
import { GameLogVariablesBuilder } from './gameLogVariablesBuilder'
import { emptyGameLogData } from './gameLogData'
import * as nativeEvaluator from './nativeLayoutEvaluator'
import huntLayout from '../../view/application/helpers/layout/hunt.entropiaflow.layout.json'
import lootLayout from '../../view/application/helpers/layout/loot.entropiaflow.layout.json'

test('revokes owned inventory reuse if history is exposed during an evaluation yield', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2.00', c: 'CARRIED' }] }]
    const context = { inventoryHistory: history, traderSource: { favorites: [], options: {}, hidden: {} } }
    const cache = new Map(), stages: string[] = []
    let owned = true
    const options: any = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, verifiedOwnedHistory: () => owned, inventoryOwnershipCurrent: () => owned, trackedInventoryRevision: 'same', trackedHistoryRevision: 'same', timing: (stage: string) => stages.push(stage), yieldBeforeDirect: async () => { owned = false; history[0].itemlist[0].q = '2' } }
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateRawModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], context as any, cache, undefined, options)
        history[0].itemlist[0].q = '3'
        options.yieldBeforeDirect = async () => {}
        stages.length = 0
        const second = await evaluateRawModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], context as any, cache, undefined, options)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((first.outputs.traderInventory as any).owned[0].q).toBe('2')
        expect((second.outputs.traderInventory as any).owned[0].q).toBe('3')
        expect(stages).toContain('module.direct.trader.history-fingerprint')
    } finally { if (!original) delete (globalThis as any).structuredClone }
})

test('yields before an unowned cache fingerprint and observes mutations and cancellation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2.00', c: 'CARRIED' }] }]
    const context = { inventoryHistory: history, traderSource: { favorites: [], options: {}, hidden: {} } }
    const cache = new Map(), stages: string[] = []
    let yields = 0
    const options: any = { directEvaluation: true, directCacheSafe: false, trustedPlainContext: true, trackedInventoryRevision: 'same', trackedHistoryRevision: 'same', yieldBeforeDirect: async () => {}, yieldBeforeFingerprint: async () => { yields++ }, timing: (stage: string) => stages.push(stage) }
    try {
        await evaluateRawModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], context as any, cache, undefined, options)
        options.yieldBeforeFingerprint = async () => { yields++; history[0].itemlist[0].q = '3' }
        stages.length = 0
        // ============================================================================
        // ACT
        // ============================================================================
        const changed = await evaluateRawModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], context as any, cache, undefined, options)
        const controller = new AbortController()
        options.signal = controller.signal
        options.yieldBeforeFingerprint = async () => { controller.abort() }
        const cancelled = evaluateRawModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], context as any, cache, undefined, options)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(yields).toBe(2)
        expect((changed.outputs.traderInventory as any).owned[0].q).toBe('3')
        expect(stages).not.toContain('module.direct.cache.hit')
        await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    } finally { if (!original) delete (globalThis as any).structuredClone }
})

test('does not cache an unowned inventory result under the fingerprint from before a yield', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2.00', c: 'CARRIED' }] }]
    const context = { inventoryHistory: history, traderSource: { favorites: [], options: {}, hidden: {} } }
    const cache = new Map()
    const options: any = { directEvaluation: true, directCacheSafe: false, trustedPlainContext: true, trackedInventoryRevision: 'same', trackedHistoryRevision: 'same', yieldBeforeDirect: async () => { history[0].itemlist[0].q = '2' } }
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateRawModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], context as any, cache, undefined, options)
        history[0].itemlist[0].q = '1'
        options.yieldBeforeDirect = async () => {}
        const second = await evaluateRawModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], context as any, cache, undefined, options)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((first.outputs.traderInventory as any).owned[0].q).toBe('2')
        expect((second.outputs.traderInventory as any).owned[0].q).toBe('1')
    } finally { if (!original) delete (globalThis as any).structuredClone }
})

test('avoids validating a verified owned history on each inventory revision', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const history = Array.from({ length: 19 }, (_, date) => ({ meta: { date }, itemlist: Array.from({ length: 2763 }, (_, i) => ({ n: `Item ${i}`, q: '1', v: '1.00', c: 'CARRIED' })) }))
    const stages: string[] = []
    const cache = new Map()
    const options: any = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, verifiedOwnedHistory: true, trackedInventoryRevision: 'first', trackedHistoryRevision: 'first', timing: (stage: string) => stages.push(stage) }
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await evaluateRawModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], { inventoryHistory: history, traderSource: { favorites: [], options: {}, hidden: {} } } as any, cache, undefined, options)
        history[18].itemlist[0].q = '7'
        options.trackedInventoryRevision = 'second'
        options.trackedHistoryRevision = 'second'
        const result = await evaluateRawModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], { inventoryHistory: history, traderSource: { favorites: [], options: {}, hidden: {} } } as any, cache, undefined, options)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stages).not.toContain('module.direct.history-validation')
        expect(result.errors).toEqual({})
        expect((result.outputs.traderInventory as any).owned).toHaveLength(2763)
        expect((result.outputs.traderInventory as any).owned.find((row: any) => row.n === 'Item 0').q).toBe('7')
    } finally { if (!original) delete (globalThis as any).structuredClone }
}, 30000)

test('avoids copying unrelated sources for audited modules while isolating custom code', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const definitions = Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`layout-${index}`, { htmlTemplate: 'x'.repeat(12000), state: { nested: { value: index } } }]))
    const layoutSources = { definitions }
    const gameLogSource = { events: Array.from({ length: 5000 }, (_, index) => ({ time: index, data: {} })) }
    const context = { layoutSources, gameLogSource } as any
    // ============================================================================
    // ACT
    // ============================================================================
    const audited = isolateLayoutSourceContext(context, DEFAULT_LAYOUT_VERSIONS_MODULE.source, true)
    const inventory = isolateLayoutSourceContext(context, DEFAULT_INVENTORY_FORMULA, true)
    const custom = isolateLayoutSourceContext(context, 'layoutSources.definitions["layout-0"].state.nested.value = 9;', true)
    const conservative = isolateLayoutSourceContext(context, DEFAULT_LAYOUT_VERSIONS_MODULE.source)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(audited.layoutSources).toBe(layoutSources)
    expect(audited.gameLogSource).toBe(gameLogSource)
    expect(inventory.layoutSources).toBe(layoutSources)
    expect(inventory.gameLogSource).toBe(gameLogSource)
    expect(conservative.layoutSources).not.toBe(layoutSources)
    expect(conservative.gameLogSource).not.toBe(gameLogSource)
    expect(custom.layoutSources).not.toBe(layoutSources)
    expect((custom.layoutSources as any).definitions['layout-0'].state.nested).not.toBe(definitions['layout-0'].state.nested)
})

test('does not copy large inputs for words that appear only in comments', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const context = { layoutSources: { definitions: {} }, streamSourceRecords: {}, variablesCatalog: {}, gameLogSource: { events: [{ time: 1 }] }, raw: [{ time: 1 }] } as any
    const comments = [
        '// Explicitly expose the values provided by this built-in layout.\nreturn {}',
        '/* gameLogSource, raw, layoutSources,\n streamSourceRecords and variablesCatalog */ return {}',
    ]
    const executable = [
        'return { value: this.gameLogSource }',
        'const url = "http://example.test"; return { value: this.gameLogSource }',
        'const open = "/*"; const value = this.gameLogSource; const close = "*/"; return { value }',
        'return { // this\n value: gameLogSource }',
        'this is not JavaScript // gameLogSource',
    ]
    // ============================================================================
    // ACT
    // ============================================================================
    const untouched = comments.map(source => isolateLayoutSourceContext(context, source))
    const copied = executable.map(source => isolateLayoutSourceContext(context, source))
    const bundled = [huntLayout, lootLayout].map(layout => isolateLayoutSourceContext(context, layout.formulaJavaScript))
    // ============================================================================
    // ASSERT
    // ============================================================================
    for (const result of [...untouched, ...bundled]) expect(result).toBe(context)
    for (const result of copied) expect(result.gameLogSource).not.toBe(context.gameLogSource)
})

jest.mock('js-interpreter/lib/js-interpreter.js?worker-source', () =>
    require('fs').readFileSync(require.resolve('js-interpreter/lib/js-interpreter.js'), 'utf8'), { virtual: true })

function installInventoryWorker(onPost?: (value: any) => void): () => void {
    const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
    const originalBlob = Object.getOwnPropertyDescriptor(globalThis, 'Blob')
    const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    class TestBlob { constructor(public parts: string[]) {} }
    class TestWorker {
        private worker: NodeWorker
        onmessage?: (event: { data: any }) => void
        onerror?: () => void
        constructor(source: string) {
            this.worker = new NodeWorker(`const { parentPort } = require('worker_threads');
                globalThis.postMessage = value => parentPort.postMessage(value);
                ${source}
                parentPort.on('message', data => onmessage({ data }));`, { eval: true })
            this.worker.on('message', data => this.onmessage?.({ data }))
            this.worker.on('error', () => this.onerror?.())
        }
        postMessage(value: unknown) { onPost?.(value); this.worker.postMessage(value) }
        terminate() { void this.worker.terminate() }
    }
    Object.defineProperty(globalThis, 'Worker', { configurable: true, value: TestWorker })
    Object.defineProperty(globalThis, 'Blob', { configurable: true, value: TestBlob })
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: (blob: TestBlob) => blob.parts.join('') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => {} })
    return () => {
        for (const [target, name, descriptor] of [[globalThis, 'Worker', originalWorker], [globalThis, 'Blob', originalBlob],
            [URL, 'createObjectURL', originalCreate], [URL, 'revokeObjectURL', originalRevoke]] as const) {
            if (descriptor) Object.defineProperty(target, name, descriptor)
            else delete (target as any)[name]
        }
    }
}

// Older comparison fixtures describe markup directly; adapt them to the raw
// settings input and include the real bundled settings dependency.
function inventoryFixture(modules: SharedFormulaModule[], common: any): [SharedFormulaModule[], any] {
    if (!modules.some(module => module.dependencies.includes('inventorySettings'))) return [modules, common]
    const withSettings = modules.some(module => module.id === 'inventorySettings') ? modules : [...modules, initialSharedModules().find(module => module.id === 'inventorySettings')!]
    if (!Object.prototype.hasOwnProperty.call(common, 'inventoryMarkups') || Object.prototype.hasOwnProperty.call(common, 'traderItemMetadata')) return [withSettings, common]
    const metadata = Object.fromEntries(Object.entries(common.inventoryMarkups ?? {}).map(([name, value]: [string, any]) => [name, { markup: value, ...(value?.kValue !== undefined ? { refined: { kValue: value.kValue } } : {}) }]))
    const next = Object.defineProperties({}, Object.getOwnPropertyDescriptors(common))
    Object.defineProperty(next, 'traderItemMetadata', { value: metadata, enumerable: true, configurable: true, writable: true })
    return [withSettings, next]
}
const evaluateSharedModules: typeof evaluateRawModules = (modules, common) => {
    const [prepared, input] = inventoryFixture(modules, common)
    return evaluateRawModules(prepared, input)
}
const evaluateSharedModulesAsync: typeof evaluateRawModulesAsync = (modules, common, ...rest) => {
    const [prepared, input] = inventoryFixture(modules, common)
    return evaluateRawModulesAsync(prepared, input, ...rest)
}

describe('shared formula modules', () => {
    it('yields between modules when the current work slice exceeds its budget', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = [{ id: 'first', name: 'First', dependencies: [], source: 'var result = 1;' }, { id: 'second', name: 'Second', dependencies: ['first'], source: 'var result = first.result + 1;' }]
        const events: string[] = []
        let now = 0
        const clock = jest.spyOn(performance, 'now').mockImplementation(() => now)
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await evaluateSharedModulesAsync(modules, {}, undefined, undefined, {
                directEvaluation: true,
                yieldBetweenModules: async () => { events.push('yield'); },
                timing: (stage: string) => { if (stage === 'module.0.total') { events.push('first'); now = 20 } if (stage === 'module.1.total') events.push('second') },
            } as any)
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(events).toEqual(['first', 'yield', 'second'])
            expect(result.errors).toEqual({})
            expect((result.outputs.second as any).result).toBe(2)
        } finally { clock.mockRestore() }
    })
    it('stops module evaluation if cancellation occurs during a scheduling yield', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = [{ id: 'first', name: 'First', dependencies: [], source: 'var result = 1;' }, { id: 'second', name: 'Second', dependencies: [], source: 'var result = 2;' }]
        const controller = new AbortController(), stages: string[] = []
        let now = 0
        const clock = jest.spyOn(performance, 'now').mockImplementation(() => now)
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = evaluateSharedModulesAsync(modules, {}, undefined, undefined, {
                directEvaluation: true, signal: controller.signal,
                yieldBetweenModules: async () => { controller.abort() },
                timing: (stage: string) => { stages.push(stage); if (stage === 'module.0.total') now = 20 },
            })
            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
            expect(stages).not.toContain('module.1.total')
        } finally { clock.mockRestore() }
    })
    it('validates a shared unusual game-log source once across audited modules', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = initialSharedModules().filter(item => ['gameLogEvents', 'gameLogStats', 'gameLogSummary'].includes(item.id))
        const events = Array.from({ length: 5000 }, (_, index) => ({ time: index, data: {}, value: index === 0 ? NaN : index }))
        const source = { checkpoint: {}, events, resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const stages: string[] = []
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await evaluateSharedModulesAsync(modules, { gameLogSource: source }, undefined, undefined, { directEvaluation: true, trustedPlainContext: true, directCacheSafe: true, timing: stage => stages.push(stage) })
            const untrustedStages: string[] = []
            await evaluateSharedModulesAsync(modules, { gameLogSource: source }, undefined, undefined, { directEvaluation: true, timing: stage => untrustedStages.push(stage) })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.errors).toEqual({})
            expect(stages.filter(stage => /^module\.game-log(?:-stats|-summary)?\.validate$/.test(stage))).toHaveLength(1)
            expect(untrustedStages.filter(stage => /^module\.game-log(?:-stats|-summary)?\.validate$/.test(stage))).toHaveLength(3)
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })

    it('derives retained raw lines from a checkpoint and subsequent events', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'gameLogEvents')!
        const checkpoint = { raw: [{ serial: -1, data: {} }, { serial: -2, data: {} }] }
        const events = Array.from({ length: 1001 }, (_, serial) => ({ serial, data: {} }))
        // ============================================================================
        // ACT
        // ============================================================================
        const short = evaluateSharedModules([module], { gameLogSource: { checkpoint, events: events.slice(0, 2) } })
        const long = await evaluateSharedModulesAsync([module], { gameLogSource: { checkpoint, events } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((short.outputs.gameLogEvents as any).recentLines.map((line: any) => line.serial)).toEqual([1, 0, -1, -2])
        expect((long.outputs.gameLogEvents as any).recentLines).toHaveLength(1000)
        expect((long.outputs.gameLogEvents as any).recentLines[0].serial).toBe(1000)
        expect((long.outputs.gameLogEvents as any).recentLines[999].serial).toBe(1)
    })
    it('yields and cancels native game-log replay between event batches', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'gameLogEvents')!
        const source = { checkpoint: {}, events: Array.from({ length: 1024 }, (_, index) => ({ time: index, data: {} })), resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
        const controller = new AbortController()
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const stages: string[] = []
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const pending = evaluateSharedModulesAsync([module], { gameLogSource: source }, undefined, undefined, { signal: controller.signal, timing: stage => stages.push(stage) })
            queueMicrotask(() => controller.abort())
            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
            expect(stages).toContain('module.game-log.validate')
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })
    it.each(['gameLogEvents', 'gameLogStats', 'gameLogSummary'])('replays long %s inputs equivalently across yield boundaries', async id => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === id)!
        const source = { checkpoint: {}, events: Array.from({ length: 600 }, (_, index) => ({ time: index * 2000, data: { loot: { name: 'Ore', quantity: 1, value: 0.5 } } })), resetPositions: [300], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }
        const calculators: Record<string, (source: any) => unknown> = {
            gameLogEvents: require('../../stream/defaultFormulaModules').calculateBundledGameLogEvents,
            gameLogStats: require('../../stream/defaultGameLogStatsModule').calculateBundledGameLogStats,
            gameLogSummary: require('../../stream/defaultGameLogSummaryModule').calculateBundledGameLogSummary,
        }
        const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const stages: string[] = []
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await evaluateSharedModulesAsync([module], { gameLogSource: source }, undefined, undefined, { timing: stage => stages.push(stage) })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.errors).toEqual({})
            expect(result.outputs[id]).toEqual(calculators[id](source))
            expect(stages).toContain(id === 'gameLogEvents' ? 'module.game-log.native' : id === 'gameLogStats' ? 'module.game-log-stats.native' : 'module.game-log-summary.native')
        } finally { if (!original) delete (globalThis as any).structuredClone }
    })
    it.each([false, true])('resolves the selected Hunter module and errors in async mode %s', async asyncMode => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const hunter = initialSharedModules().find(module => module.id === 'hunterItems')!
        const custom = { id: 'chosen', name: 'Chosen', dependencies: [], source: 'var rows = [1, 2];' }
        const modules = [hunter, custom]
        const evaluate = async (items: SharedFormulaModule[], selected: string) => asyncMode ? evaluateSharedModulesAsync(items, { hunterInventoryModuleId: selected }) : evaluateSharedModules(items, { hunterInventoryModuleId: selected })
        // ============================================================================
        // ACT
        // ============================================================================
        const found = await evaluate(modules, 'chosen')
        const missing = await evaluate(modules, 'missing')
        const failed = await evaluate([hunter, { ...custom, source: 'throw new Error("broken");' }], 'chosen')
        const self = await evaluate(modules, 'hunterItems')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(found.outputs.hunterItems).toMatchObject({ selectedOutput: { rows: [1, 2] }, selectedError: '' })
        expect((missing.outputs.hunterItems as any).selectedError).toContain('missing or disabled')
        expect((failed.outputs.hunterItems as any).selectedError).toContain('broken')
        expect((self.outputs.hunterItems as any).selectedError).toContain('cannot select itself')
    })
    it('isolates selected module output from an edited Hunter projection', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const hunter = { ...initialSharedModules().find(module => module.id === 'hunterItems')!, source: 'sharedModuleOutputs.chosen.rows.push(3); var selectedOutput = sharedModuleOutputs.chosen;' }
        const selected = { id: 'chosen', name: 'Chosen', dependencies: [], source: 'var rows = [1, 2];' }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules([hunter, selected], { hunterInventoryModuleId: 'chosen' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.outputs.chosen).toEqual({ rows: [1, 2] })
        expect(result.outputs.hunterItems).toMatchObject({ selectedOutput: { rows: [1, 2, 3] } })
    })
    it.each(['standalone', 'extension'])('derives source availability in %s mode with native and editable Trader evaluation', async mode => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const inputs: any = { inventoryHistory: [{ itemlist: [] }], traderItemMetadata: {}, streamSourceMode: mode, traderSourceAttempted: true }
        // ============================================================================
        // ACT
        // ============================================================================
        const interpreted = evaluateSharedModules([DEFAULT_TRADER_INVENTORY_MODULE], inputs)
        const native = await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], inputs, undefined, undefined, { trustedPlainContext: true })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(native.errors).toEqual({})
        expect(native.outputs.traderInventory).toEqual(interpreted.outputs.traderInventory)
        expect((native.outputs.traderInventory as any).sourceError).toContain(mode === 'extension' ? 'Trader dashboard' : 'could not be loaded')
    })
    it('invalidates Trader availability when host mode changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const cache = new Map()
        const inputs: any = { inventoryHistory: [{ itemlist: [] }], traderItemMetadata: {}, streamSourceMode: 'standalone', traderSourceAttempted: true }
        const options = { trustedPlainContext: true, trackedInventoryRevision: 'same' }
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], inputs, cache, undefined, options)
        const second = await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], { ...inputs, streamSourceMode: 'extension' }, cache, undefined, options)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((first.outputs.traderInventory as any).sourceError).toContain('could not be loaded')
        expect((second.outputs.traderInventory as any).sourceError).toContain('Trader dashboard')
    })
    it('updates the inventory availability message when the host mode changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = initialSharedModules().filter(module => ['inventoryChanges', 'inventorySettings'].includes(module.id))
        const cache = new Map()
        const inputs: any = { inventoryHistory: [], inventorySessionBoundary: 0, inventorySessionSettings: {}, traderItemMetadata: {}, streamSourceMode: 'standalone' }
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync(modules, inputs, cache, undefined, { trustedPlainContext: true, trackedInventoryRevision: 'same', directEvaluation: true, directCacheSafe: true })
        const second = await evaluateSharedModulesAsync(modules, { ...inputs, streamSourceMode: 'extension' }, cache, undefined, { trustedPlainContext: true, trackedInventoryRevision: 'same', directEvaluation: true, directCacheSafe: true })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((first.outputs.inventoryChanges as any).inventorySourceError).toContain('Sign in')
        expect((second.outputs.inventoryChanges as any).inventorySourceError).toContain('Connect the extension')
    })
    it('supplies former availability names to user modules without replacing explicit values', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = initialSharedModules().filter(module => ['inventoryChanges', 'inventorySettings', 'traderInventory'].includes(module.id))
        modules.push({ id: 'custom', name: 'Custom', dependencies: [], source: 'var inventoryMessage = typeof inventorySourceError === "undefined" ? "none" : inventorySourceError; var traderMessage = typeof traderSourceError === "undefined" ? "none" : traderSourceError;' })
        const inputs: any = { inventoryHistory: [], inventorySessionBoundary: 0, inventorySessionSettings: {}, traderItemMetadata: {}, streamSourceMode: 'extension', traderSourceAttempted: true }
        // ============================================================================
        // ACT
        // ============================================================================
        const unavailable = evaluateSharedModules(modules, inputs)
        const explicit = evaluateSharedModules(modules, { ...inputs, inventorySourceError: 'mine', traderSourceError: 'my trader message' })
        const available = evaluateSharedModules(modules, { ...inputs, inventoryHistory: [{ itemlist: [] }], traderSource: { favorites: [], options: {}, hidden: {} } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((unavailable.outputs.custom as any).inventoryMessage).toContain('Connect the extension')
        expect((unavailable.outputs.custom as any).traderMessage).toContain('Trader dashboard')
        expect(explicit.outputs.custom).toMatchObject({ inventoryMessage: 'mine', traderMessage: 'my trader message' })
        expect(available.outputs.custom).toMatchObject({ inventoryMessage: 'none', traderMessage: 'none' })
    })
    it('exposes the formatted session delta and its presentation under inventoryChanges', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const item = (value: string) => ({ n: 'Ore', q: '1', v: value, c: 'CARRIED' })
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [item('1')] }, { meta: { date: 2 }, itemlist: [item('2')] }], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules([module], input as any)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ delta: '1.00', deltaBackColor: 'green', deltaWord: 'Profit' })
    })
    it('yields to pending work before an uncached direct inventory calculation and honors cancellation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const input = { inventoryHistory: [], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const controller = new AbortController()
        let release!: () => void, entered!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        const yielding = new Promise<void>(resolve => { entered = resolve })
        const stages: string[] = []
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = evaluateSharedModulesAsync([module], input as any, new Map(), undefined, {
            directEvaluation: true, trustedPlainContext: true, signal: controller.signal,
            yieldBeforeDirect: async () => { entered(); await gate }, timing: stage => stages.push(stage),
        })
        await yielding
        controller.abort(); release()
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        expect(stages).not.toContain('module.inventory.function.sessionChanges')
    })
    it('bounds high-frequency direct profiling without changing formula results', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const code = 'function inner(n) { return n + 1; } var total = 0; for (var i = 0; i < 100; i++) total += inner(i);';
        const samples: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const expected = executeDirectJavaScript(code, {}, false);
        const actual = executeDirectJavaScript(code, {}, false, { names: ['inner'], record: name => samples.push(name), maxSamples: { inner: 8 } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected);
        expect(samples).toHaveLength(8);
    });
    const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    beforeAll(() => {
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, writable: true, value: (value: unknown) => deserialize(serialize(value)) })
    })
    afterAll(() => { if (!originalClone) delete (globalThis as any).structuredClone })
    it('directly evaluates layout returns and module exports against live inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const context = { input: 4, items: [{ value: 1 }] }

        // ============================================================================
        // ACT
        // ============================================================================
        const layout = executeDirectJavaScript('items[0].value = 3; return { total: input * 2 };', context, true)
        const module = executeDirectJavaScript('var total = input * 2; function helper() { return 1; }', context, false)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout).toEqual([{ name: 'total', value: 8 }])
        expect(module).toEqual([{ name: 'total', value: 8 }])
        expect(context.items[0].value).toBe(3)
    })
    it('directly evaluates shared modules in dependency order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [
            { id: 'first', name: 'First', dependencies: [], source: 'var total = input * 2;' },
            { id: 'second', name: 'Second', dependencies: ['first'], source: 'var result = first.total + 1;' },
        ]

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await evaluateSharedModulesAsync(modules, { input: 4 }, undefined, undefined, { directEvaluation: true })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.outputs).toEqual({ first: { total: 8 }, second: { result: 9 } })
        expect(result.errors).toEqual({})
    })
    it('reuses direct bundled module results only while tracked inputs remain unchanged', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = DEFAULT_TRADER_INVENTORY_MODULE
        const input = { inventoryHistory: [{ itemlist: [{ n: 'Ore', q: '1', v: '2.00', c: 'CARRIED' }] }], traderSource: { favorites: [], options: {}, hidden: {} }, traderItemMetadata: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }
        const first = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        const firstStages = [...stages]
        stages.length = 0

        // ============================================================================
        // ACT
        // ============================================================================
        const repeated = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        const hitStages = [...stages]
        const changedInput = { ...input, traderSource: { ...input.traderSource, favorites: ['Ore'] } }
        const changed = await evaluateSharedModulesAsync([module], changedInput as any, cache, undefined, options)
        const revisedInput = { ...input, inventoryHistory: [{ itemlist: [] }] }
        const revised = await evaluateSharedModulesAsync([module], revisedInput as any, cache, undefined, { ...options, trackedInventoryRevision: 'rev-2' })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(repeated).toEqual(first)
        expect(firstStages).toContain('module.trader.native')
        expect(hitStages).toContain('module.direct.cache.hit')
        expect(hitStages).not.toContain('module.direct')
        expect(changed).toEqual(evaluateSharedModules([module], changedInput as any))
        expect(revised).toEqual(evaluateSharedModules([module], revisedInput as any))
    }, 30000)
    it('profiles direct inventory comparisons and invalidates them when the inventory revision changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const entry = (date: number, quantity: string) => ({ meta: { date }, itemlist: [{ n: 'Ore', q: quantity, v: '2.00', c: 'CARRIED' }] })
        const input = { inventoryHistory: [entry(1, '1'), entry(2, '2')], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }

        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        const firstStages = [...stages]; stages.length = 0
        const repeated = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        const repeatedStages = [...stages]; stages.length = 0
        const changedInput = { ...input, inventoryHistory: [entry(1, '1'), entry(2, '3')] }
        const changed = await evaluateSharedModulesAsync([module], changedInput as any, cache, undefined, { ...options, trackedInventoryRevision: 'rev-2' })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(firstStages).toContain('module.inventory.function.sessionChanges')
        expect(firstStages).toContain('module.inventory.function.getDifference')
        expect(repeatedStages).toContain('module.direct.cache.hit')
        expect(repeated).toEqual(first)
        expect(changed).toEqual(evaluateSharedModules([module], changedInput as any))
    }, 30000)
    it('matches inventory differences without invoking the full matcher for single-sided items', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const item = (name: string, value: string) => ({ n: name, q: '1', v: value, c: 'CARRIED' })
        const input = {
            inventoryHistory: [
                { meta: { date: 1 }, itemlist: [item('Removed', '1.00'), item('Same', '2.00')] },
                { meta: { date: 2 }, itemlist: [item('Added', '3.00'), item('Same', '2.00')] },
            ],
            inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {},
        }
        const stages: string[] = []
        const expected = evaluateSharedModules([module], input as any)
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await evaluateSharedModulesAsync([module], input as any, new Map(), undefined, {
            directEvaluation: true, directCacheSafe: false, trustedPlainContext: true, timing: stage => stages.push(stage),
        })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
        expect(stages).toContain('module.inventory.function.getDifference')
        expect(stages).not.toContain('module.inventory.function.legacyDifference.sample')
    }, 30000)
    it('matches the full matcher for one-sided groups with multiple stacks', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const item = (name: string, q: string, value: string, c: string) => ({ n: name, q, v: value, c })
        const input = { inventoryHistory: [
            { meta: { date: 1 }, itemlist: [item('Removed', '3', '0.00', 'A'), item('Removed', '1', '2.00', 'B')] },
            { meta: { date: 2 }, itemlist: [item('Added', '3', '1.00', 'A'), item('Added', '1', '0.00', 'B')] },
        ], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const stages: string[] = []
        const expected = evaluateSharedModules([module], input as any)
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await evaluateSharedModulesAsync([module], input as any, new Map(), undefined, {
            directEvaluation: true, directCacheSafe: false, trustedPlainContext: true, timing: stage => stages.push(stage),
        })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
        expect(stages).toContain('module.inventory.function.getDifference')
        expect(stages).not.toContain('module.inventory.function.legacyDifference.sample')
    }, 30000)
    it('skips the full matcher for unchanged multi-stack groups without changing results', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const stacks = [{ n: 'Ammo', q: '1', v: '0.10', c: 'A' }, { n: 'Ammo', q: '4', v: '0.40', c: 'B' }]
        const input = { inventoryHistory: [
            { meta: { date: 1 }, itemlist: stacks.map(item => ({ ...item })) },
            { meta: { date: 2 }, itemlist: stacks.map(item => ({ ...item })) },
        ], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const stages: string[] = []
        const expected = evaluateSharedModules([module], input as any)
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await evaluateSharedModulesAsync([module], input as any, new Map(), undefined, {
            directEvaluation: true, directCacheSafe: false, trustedPlainContext: true, timing: stage => stages.push(stage),
        })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
        expect(stages).toContain('module.inventory.function.getDifference')
        expect(stages).not.toContain('module.inventory.function.legacyDifference.sample')
    }, 30000)
    it('retains the full matcher for reordered or accessor-backed multi-stack groups', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const row = (q: string, c: string) => ({ n: 'Ammo', q, v: '1.00', c })
        const original = [row('1', 'A'), row('2', 'B')]
        const reordered = [row('2', 'B'), row('1', 'A')]
        const accessor = row('1', 'A')
        Object.defineProperty(accessor, 'q', { enumerable: true, get: () => '1' })
        const inputs = [reordered, [accessor, row('2', 'B')]].map(itemlist => ({
            inventoryHistory: [{ meta: { date: 1 }, itemlist: original }, { meta: { date: 2 }, itemlist }],
            inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {},
        }))
        // ============================================================================
        // ACT
        // ============================================================================
        const stages: string[][] = []
        const actual = await Promise.all(inputs.map(async input => {
            const samples: string[] = []; stages.push(samples)
            return evaluateSharedModulesAsync([module], input as any, new Map(), undefined, {
                directEvaluation: true, directCacheSafe: false, trustedPlainContext: true, timing: stage => samples.push(stage),
            })
        }))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(inputs.map(input => evaluateSharedModules([module], input as any)))
        expect(stages.every(samples => samples.includes('module.inventory.function.legacyDifference.sample'))).toBe(true)
    }, 30000)
    it('does not reuse direct results when a relevant input is unverified', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = DEFAULT_TRADER_INVENTORY_MODULE
        const input = { inventoryHistory: [{ itemlist: [] }], traderSource: { favorites: [], options: { unverified: () => 1 }, hidden: {} }, traderItemMetadata: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }

        // ============================================================================
        // ACT
        // ============================================================================
        await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        stages.length = 0
        await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stages).toContain('module.direct')
        expect(stages).not.toContain('module.direct.cache.hit')
    })
    it.each(['inventoryChanges', 'traderInventory'])('validates only referenced inputs for direct %s caching', async id => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = id === 'traderInventory' ? DEFAULT_TRADER_INVENTORY_MODULE : initialSharedModules().find(item => item.id === id)!
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [] }], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {}, traderSource: { favorites: [], options: {}, hidden: {} }, traderItemMetadata: {}, unrelated: () => 1 }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }
        const first = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        stages.length = 0

        // ============================================================================
        // ACT
        // ============================================================================
        const repeated = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(repeated).toEqual(first)
        expect(stages).toContain('module.direct.cache.hit')
    }, 30000)
    it('reuses validated inventory when only trader favorites change', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { inventoryHistory: [{ itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'AUCTION' }] }], traderSource: { favorites: [], options: {}, hidden: {} }, traderItemMetadata: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }
        await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], input as any, cache, undefined, options)
        stages.length = 0

        // ============================================================================
        // ACT
        // ============================================================================
        const changed = await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], { ...input, traderSource: { ...input.traderSource, favorites: ['Ore'] } } as any, cache, undefined, options)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((changed.outputs.traderInventory as any).favorites).toEqual(['Ore'])
        expect(stages).toContain('module.direct.cache.history.hit')
    })
    it('uses the native trader calculation for validated audited inputs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { inventoryHistory: [{ itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'AUCTION' }] }], traderSource: { favorites: ['Ore'], options: {}, hidden: {} }, traderItemMetadata: {} }
        const expected = evaluateSharedModules([DEFAULT_TRADER_INVENTORY_MODULE], input as any)
        const stages: string[] = []
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], input as any, new Map(), undefined, { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: stage => stages.push(stage) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
        expect(stages).toContain('module.trader.native')
    })
    it('preserves hidden criteria evaluated after aggregation and before reserve', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const metadata = { Product: { reserveAmount: '5', web: { item: { data: { value: { value: 1 } } }, usage: { data: { value: { refinings: [{ product: { name: 'Product' }, ingredients: [{ name: 'Ingredient' }] }] } } } } } }
        const input = { inventoryHistory: [{ itemlist: [{ id: '1', n: 'Product', q: '4', v: '4.00', c: 'CARRIED' }, { id: '2', n: 'Ingredient', q: '2', v: '2.00', c: 'CARRIED' }] }], traderSource: { favorites: [], options: { reserve: true, aggregateRefined: true }, hidden: { show: true, name: [], container: ['OTHER'], value: 5 } }, traderItemMetadata: metadata }
        // ============================================================================
        // ACT
        // ============================================================================
        const interpreted = evaluateSharedModules([DEFAULT_TRADER_INVENTORY_MODULE], input as any)
        const native = await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], input as any, new Map(), undefined, { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(native).toEqual(interpreted)
        expect((native.outputs.traderInventory as any).owned).toEqual([expect.objectContaining({ n: 'Product ← Ingredient', v: '1.00', hidden: { name: false, container: false, value: false, any: false } })])
    })
    it.each([
        { inventoryHistory: [], traderSource: { favorites: [], options: {}, hidden: {} }, traderItemMetadata: {}, inventorySourceError: 'Inventory unavailable' },
        { inventoryHistory: [{ itemlist: [] }], traderSource: null, traderItemMetadata: {}, traderSourceError: 'Favorites unavailable' },
        { inventoryHistory: [{ itemlist: [{ id: '1', n: 'Ore', q: '2', v: '2.00', c: 'CARRIED' }, { id: '2', n: 'Ore', q: '1', v: '1.00', c: 'AUCTION' }, { id: '3', n: 'Product', q: '1', v: '4.00', c: 'CARRIED' }, { id: '4', n: 'Ingredient', q: '1', v: '2.00', c: 'CARRIED' }] }], traderSource: { favorites: ['Ore'], options: { reserve: true, auction: true, aggregateRefined: true }, hidden: { show: false, name: [], container: ['AUCTION'], value: -1 } }, traderItemMetadata: { Product: { reserveAmount: '1', web: { item: { data: { value: { value: 1 } } }, usage: { data: { value: { refinings: [{ product: { name: 'Product' }, ingredients: [{ name: 'Ingredient' }] }] } } } } } } },
    ])('matches the editable Trader formula for representative native inputs', async input => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const expected = evaluateSharedModules([DEFAULT_TRADER_INVENTORY_MODULE], input as any)
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], input as any, new Map(), undefined, { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
    })
    it('revalidates inventory after its tracked revision changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { inventoryHistory: [{ itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'AUCTION' }] }], traderSource: { favorites: [], options: {}, hidden: {} }, traderItemMetadata: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }
        await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], input as any, cache, undefined, options)
        stages.length = 0
        // ============================================================================
        // ACT
        // ============================================================================
        const changed = await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], { ...input, inventoryHistory: [{ itemlist: [{ n: 'Oil', q: '3', v: '4', c: 'AUCTION' }] }] } as any, cache, undefined, { ...options, trackedInventoryRevision: 'rev-2' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((changed.outputs.traderInventory as any).auction[0].n).toBe('Oil')
        expect(stages).not.toContain('module.direct.cache.history.hit')
    })
    it('reuses history validation for a hunting markup change without changing calculated values', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }] }], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'state-1', trackedHistoryRevision: 'history-1', timing: (stage: string) => stages.push(stage) }
        await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        stages.length = 0
        const changed = { ...input, inventoryMarkups: { Ore: { value: '120', unit: '%' } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await evaluateSharedModulesAsync([module], changed as any, cache, undefined, { ...options, trackedInventoryRevision: 'state-2' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual(evaluateSharedModules([module], changed as any))
        expect(stages).toContain('module.direct.cache.history.hit')
    })
    it('compacts unchanged inventory groups for audited direct calculations without changing results', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const item = (n: string, q: string) => ({ n, q, v: q, c: 'CARRIED' })
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [item('Stable', '3'), item('Ore', '1')] }, { meta: { date: 2 }, itemlist: [item('Stable', '3'), item('Ore', '2')] }], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const expected = evaluateSharedModules([module], input as any)
        const stages: string[] = []
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await evaluateSharedModulesAsync([module], input as any, new Map(), undefined, { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'state-1', trackedHistoryRevision: 'history-1', timing: stage => stages.push(stage) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
        expect(stages).toContain('module.direct.inventory.compact')
    })
    it('reuses compacted history for settings changes and rebuilds it when inventory changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const row = (n: string, q: string) => ({ n, q, v: q, c: 'CARRIED' })
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [row('Stable', '3'), row('Ore', '1')] }, { meta: { date: 2 }, itemlist: [row('Stable', '3'), row('Ore', '2')] }], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'state-1', trackedHistoryRevision: 'history-1', timing: (stage: string) => stages.push(stage) }
        await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        const changedSettings = { ...input, inventorySessionSettings: { blacklist: ['Ore'] } }
        stages.length = 0
        // ============================================================================
        // ACT
        // ============================================================================
        const settingsResult = await evaluateSharedModulesAsync([module], changedSettings as any, cache, undefined, { ...options, trackedInventoryRevision: 'state-2' })
        const reused = stages.includes('module.direct.inventory.compact.hit')
        stages.length = 0
        const changedHistory = { ...changedSettings, inventoryHistory: [...input.inventoryHistory, { meta: { date: 3 }, itemlist: [row('Stable', '3'), row('Ore', '4')] }] }
        const historyResult = await evaluateSharedModulesAsync([module], changedHistory as any, cache, undefined, { ...options, trackedInventoryRevision: 'state-3', trackedHistoryRevision: 'history-2' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(settingsResult).toEqual(evaluateSharedModules([module], changedSettings as any))
        expect(reused).toBe(true)
        expect(historyResult).toEqual(evaluateSharedModules([module], changedHistory as any))
        expect(stages).toContain('module.direct.inventory.compact')
        expect(stages).not.toContain('module.direct.inventory.compact.hit')
    })
    it('invalidates owned inventory results when session settings mutate without a revision', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const row = (q: string) => ({ n: 'Ore', q, v: q, c: 'CARRIED' })
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [row('1')] }, { meta: { date: 2 }, itemlist: [row('2')] }], inventorySessionBoundary: 1, inventorySessionSettings: { blacklist: [] as string[] }, inventoryMarkups: {} }
        const cache = new Map()
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, verifiedOwnedHistory: true, trackedInventoryRevision: 'same', trackedHistoryRevision: 'same' }
        await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        // ============================================================================
        // ACT
        // ============================================================================
        input.inventorySessionSettings.blacklist.push('Ore')
        const changed = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(changed).toEqual(evaluateSharedModules([module], input as any))
        expect((changed.outputs.inventoryChanges as any).sessionDiff[0].e).toBe(true)
    })

    it('does not cache session settings changed during an owned evaluation yield', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const row = (q: string) => ({ n: 'Ore', q, v: q, c: 'CARRIED' })
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [row('1')] }, { meta: { date: 2 }, itemlist: [row('2')] }], inventorySessionBoundary: 1, inventorySessionSettings: { blacklist: [] as string[] }, inventoryMarkups: {} }
        const cache = new Map()
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, verifiedOwnedHistory: true, trackedInventoryRevision: 'same', trackedHistoryRevision: 'same', yieldBeforeDirect: async () => { input.inventorySessionSettings.blacklist.push('Ore') } }
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        input.inventorySessionSettings.blacklist.length = 0
        const second = await evaluateSharedModulesAsync([module], input as any, cache, undefined, { ...options, yieldBeforeDirect: async () => {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((first.outputs.inventoryChanges as any).sessionDiff[0].e).toBe(true)
        expect(second).toEqual(evaluateSharedModules([module], input as any))
    })

    it('reuses unchanged verified inventory comparisons across revisions and revokes them for exposed history', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const row = (n: string, q: string) => ({ n, q, v: q, c: 'CARRIED' })
        const entry = (date: number, quantity: string) => ({ meta: { date }, itemlist: [row('Stable', '3'), row('Ore', quantity)] })
        const history = [entry(1, '1'), entry(2, '2'), entry(3, '3')]
        const input = { inventoryHistory: history, inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, verifiedOwnedHistory: true, trackedInventoryRevision: 'state-1', trackedHistoryRevision: 'history-1', timing: (stage: string) => stages.push(stage) }
        await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        const appended = { ...input, inventoryHistory: [...history, entry(4, '4')] }
        stages.length = 0
        // ============================================================================
        // ACT
        // ============================================================================
        const next = await evaluateSharedModulesAsync([module], appended as any, cache, undefined, { ...options, trackedInventoryRevision: 'state-2', trackedHistoryRevision: 'history-2' })
        const ownedStages = [...stages]
        history[1].itemlist[1].q = '8'
        stages.length = 0
        const exposed = await evaluateSharedModulesAsync([module], appended as any, cache, undefined, { ...options, verifiedOwnedHistory: false, directCacheSafe: false, trackedInventoryRevision: 'state-3', trackedHistoryRevision: 'history-3' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(next).toEqual(evaluateSharedModules([module], { ...input, inventoryHistory: [entry(1, '1'), entry(2, '2'), entry(3, '3'), entry(4, '4')] } as any))
        expect(ownedStages).toContain('module.direct.inventory.comparison.hit')
        expect(exposed).toEqual(evaluateSharedModules([module], appended as any))
        expect(stages).not.toContain('module.direct.inventory.comparison.hit')
    })

    it('reuses inventory comparisons when only inclusion changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const row = (n: string, q: string) => ({ n, q, v: q, c: 'CARRIED' })
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [row('Ore', '1')] }, { meta: { date: 2 }, itemlist: [row('Ore', '2')] }], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'state-1', trackedHistoryRevision: 'history-1', timing: (stage: string) => stages.push(stage) }
        const initial = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        ;(initial.outputs.inventoryChanges as any).sessionDiff[0].q = '999'
        stages.length = 0
        const changed = { ...input, inventorySessionSettings: { blacklist: ['Ore'] } }
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await evaluateSharedModulesAsync([module], changed as any, cache, undefined, { ...options, trackedInventoryRevision: 'state-2' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(evaluateSharedModules([module], changed as any))
        expect(stages).toContain('module.direct.inventory.comparison.hit')
    })
    it('does not reuse compacted history when an unaudited module can mutate it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const mutator: SharedFormulaModule = { id: 'mutator', name: 'Mutator', dependencies: [], source: 'inventoryHistory[1].itemlist.push({ n: "Ore", q: "1", v: "1", c: "CARRIED" });' }
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [] as any[] }, { meta: { date: 2 }, itemlist: [] as any[] }], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'same', trackedHistoryRevision: 'same', timing: (stage: string) => stages.push(stage) }
        await evaluateSharedModulesAsync([module, mutator], input as any, cache, undefined, options)
        const expected = evaluateSharedModules([module], input as any)
        stages.length = 0
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await evaluateSharedModulesAsync([module, mutator], input as any, cache, undefined, options)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual.outputs.inventoryChanges).toEqual(expected.outputs.inventoryChanges)
        expect(stages).not.toContain('module.direct.inventory.compact.hit')
        expect(stages).not.toContain('module.direct.inventory.comparison.hit')
    })
    it('does not reuse validation for unsafe inventory at a new revision', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { inventoryHistory: [{ itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'AUCTION' }] }], traderSource: { favorites: [], options: {}, hidden: {} }, traderItemMetadata: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }
        await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], input as any, cache, undefined, options)
        const unsafe = { ...input, inventoryHistory: [{ itemlist: [{ ...input.inventoryHistory[0].itemlist[0], extra: () => 1 }] }] }
        const revised = { ...options, trackedInventoryRevision: 'rev-2' }
        await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], unsafe as any, cache, undefined, revised)
        stages.length = 0
        // ============================================================================
        // ACT
        // ============================================================================
        await evaluateSharedModulesAsync([DEFAULT_TRADER_INVENTORY_MODULE], { ...unsafe, traderSource: { ...unsafe.traderSource, favorites: ['Ore'] } } as any, cache, undefined, revised)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stages).not.toContain('module.direct.cache.history.hit')
    })
    it('does not cache when inventory data used by the calculation is unsafe', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = initialSharedModules().find(item => item.id === 'inventoryChanges')!
        const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '1', c: 'CARRIED', extra: () => 1 }] }], inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }
        await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        stages.length = 0

        // ============================================================================
        // ACT
        // ============================================================================
        await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stages).toContain('module.direct')
        expect(stages).not.toContain('module.direct.cache.hit')
    })
    it('does not reuse results when a custom module can mutate inventory without a revision', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const trader = DEFAULT_TRADER_INVENTORY_MODULE
        const mutator: SharedFormulaModule = { id: 'mutator', name: 'Mutator', dependencies: [], source: "inventoryHistory[0].itemlist.push({ n: 'Ore', q: '1', v: '2', c: 'CARRIED' });" }
        const input = { inventoryHistory: [{ itemlist: [] as any[] }], traderSource: { favorites: [], options: {}, hidden: {} }, traderItemMetadata: {} }
        const cache = new Map(), stages: string[] = []
        const options = { directEvaluation: true, directCacheSafe: true, trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }
        await evaluateSharedModulesAsync([trader, mutator], input as any, cache, undefined, options)
        stages.length = 0

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await evaluateSharedModulesAsync([trader, mutator], input as any, cache, undefined, options)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stages).not.toContain('module.direct.cache.hit')
        expect((result.outputs.traderInventory as any).owned).toHaveLength(1)
    })
    it('directly evaluates bundled modules with representative inventory data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = initialSharedModules()
        const context = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2.00', c: 'CARRIED' }] }], inventorySessionBoundary: 0, inventorySessionSettings: {}, inventoryMarkups: {}, traderSource: { favorites: [], options: {}, hidden: {} }, traderItemMetadata: {} }
        const expected = evaluateSharedModules(modules, context as any)

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await evaluateSharedModulesAsync(modules, context as any, undefined, undefined, { directEvaluation: true })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual(expected)
    })
    it('exposes native module exports to dependent modules', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [
            { id: 'first', name: 'First', dependencies: [], source: 'var total = input * 2;' },
            { id: 'second', name: 'Second', dependencies: ['first'], source: 'var result = first.total + 1;' },
        ]
        const native = jest.spyOn(nativeEvaluator, 'tryEvaluateNativeModule')
            .mockResolvedValueOnce([{ name: 'total', value: 8 }])
            .mockResolvedValueOnce([{ name: 'result', value: 9 }])
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await evaluateSharedModulesAsync(modules, { input: 4 })

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.outputs).toEqual({ first: { total: 8 }, second: { result: 9 } })
            expect(native.mock.calls[1][1]).toMatchObject({ first: { total: 8 } })
        } finally { native.mockRestore() }
    })
    it('accelerates the unchanged Trader module and invalidates its cache on input changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = DEFAULT_TRADER_INVENTORY_MODULE
        const context = { inventoryHistory: [{ itemlist: [{ id: 'a', n: 'Ore', q: '1', v: '2.00', c: 'AUCTION' }, { id: 'b', n: 'Oil', q: '2', v: '4.00', c: 'CARRIED' }] }], traderSource: { favorites: ['Oil'], options: { reserve: false, auction: false, aggregateRefined: false }, hidden: { show: false, name: [], container: [], value: -1 } }, traderItemMetadata: {} }
        const cache = new Map(), stages: string[] = []
        const options = { trustedPlainContext: true, timing: (stage: string) => stages.push(stage) }
        const inputs = [context, { ...context, traderSource: { ...context.traderSource, favorites: ['Ore'] } }, { ...context, inventoryHistory: [{ itemlist: [] }] }, { ...context, traderItemMetadata: { Oil: { reserveAmount: '1' } } }, { ...context, inventoryHistory: [], inventorySourceError: 'missing' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const results = []
        for (const input of inputs) results.push(await evaluateSharedModulesAsync([module], input as any, cache, undefined, options))
        stages.length = 0
        const repeated = await evaluateSharedModulesAsync([module], inputs[inputs.length - 1] as any, cache, undefined, options)
        const hit = [...stages]
        stages.length = 0
        const edited = { ...module, source: module.source + '\nvar changed = true;' }
        const changed = await evaluateSharedModulesAsync([edited], context as any, cache, undefined, options)
        // ============================================================================
        // ASSERT
        // ============================================================================
        inputs.forEach((input, index) => expect(results[index]).toEqual(evaluateSharedModules([module], input as any)))
        expect(repeated).toEqual(results[results.length - 1])
        expect(hit).toContain('module.trader.cache.hit')
        expect(stages).not.toContain('module.trader.native')
        expect((changed.outputs.traderInventory as any).changed).toBe(true)
    }, 30000)
    it('reuses validated Trader inventory revisions without rescanning the full stream context', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = DEFAULT_TRADER_INVENTORY_MODULE
        const input = { inventoryHistory: [{ itemlist: [{ n: 'Ore', q: '1', v: '2.00', c: 'CARRIED' }] }], traderSource: { favorites: [], options: {}, hidden: {} }, traderItemMetadata: {} }
        const cache = new Map(), stages: string[] = []
        const options = { trustedPlainContext: true, trackedInventoryRevision: 'rev-1', timing: (stage: string) => stages.push(stage) }
        const initial = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        stages.length = 0

        // ============================================================================
        // ACT
        // ============================================================================
        const repeated = await evaluateSharedModulesAsync([module], input as any, cache, undefined, options)
        const repeatedStages = [...stages]
        const changed = await evaluateSharedModulesAsync([module], { ...input, traderSource: { ...input.traderSource, favorites: ['Ore'] } } as any, cache, undefined, options)
        const revised = await evaluateSharedModulesAsync([module], { ...input, inventoryHistory: [{ itemlist: [] }] } as any, cache, undefined, { ...options, trackedInventoryRevision: 'rev-2' })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(repeated).toEqual(initial)
        expect(repeatedStages).toContain('module.trader.tracked-hit')
        expect(repeatedStages).not.toContain('module.trader.validate')
        expect(changed).toEqual(evaluateSharedModules([module], { ...input, traderSource: { ...input.traderSource, favorites: ['Ore'] } } as any))
        expect(revised).toEqual(evaluateSharedModules([module], { ...input, inventoryHistory: [{ itemlist: [] }] } as any))
    }, 30000)
    it('accelerates without runtime code generation and preserves undefined output fields', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = DEFAULT_TRADER_INVENTORY_MODULE
        const context = { inventoryHistory: [{ itemlist: [{ id: 'p', n: 'Product', q: '1', v: '4.00', c: 'CARRIED' }, { id: 'i', n: 'Ingredient', q: '1', v: '2.00', c: 'CARRIED' }] }], traderSource: { favorites: [], options: { reserve: false, auction: false, aggregateRefined: true }, hidden: { show: true, name: [], container: [], value: -1 } }, traderItemMetadata: { Product: { web: { item: { data: { value: { value: 1 } } }, usage: { data: { value: { refinings: [{ product: { name: 'Product' }, ingredients: [{ name: 'Ingredient' }] }] } } } } } } }
        const expected = evaluateSharedModules([module], context as any)
        const oldFunction = globalThis.Function
        const stages: string[] = []
        const cache = new Map()
        try {
            ;(globalThis as any).Function = () => { throw new Error('blocked by CSP') }
            // ============================================================================
            // ACT
            // ============================================================================
            const actual = await evaluateSharedModulesAsync([module], context as any, cache, undefined, { trustedPlainContext: true, timing: stage => stages.push(stage) })
            const repeated = await evaluateSharedModulesAsync([module], context as any, cache, undefined, { trustedPlainContext: true, timing: stage => stages.push(stage) })
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(stages).toContain('module.trader.native')
            expect(stages).toContain('module.trader.cache.hit')
            expect(actual).toEqual(expected)
            expect(repeated).toEqual(expected)
            expect(Object.prototype.hasOwnProperty.call((actual.outputs.traderInventory as any).owned[0], 'r')).toBe(true)
        } finally { globalThis.Function = oldFunction }
    }, 30000)
    it('reuses unchanged snapshot comparisons and matches a full calculation after changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const restoreWorker = installInventoryWorker()
        const cache = new Map()
        const row = (n: string, q: string, v: string, c: string) => ({ n, q, v, c })
        const first = { meta: { date: 1 }, itemlist: [row('Ore', '1', '1.00', 'CARRIED'), row('Ore', '2', '2.00', 'STORAGE'), row('PED Card', '1', '10.00', 'CARRIED'), row('Oil', '2', '2.00', 'AUCTION')] }
        const second = { meta: { date: 2 }, itemlist: [row('Ore', '2', '2.00', 'CARRIED'), row('Ore', '1', '1.00', 'STORAGE'), row('PED Card', '1', '12.00', 'CARRIED'), row('Oil', '1', '1.00', 'AUCTION')] }
        const third = { meta: { date: 3 }, itemlist: [row('Ore', '3', '3.00', 'CARRIED'), row('Ore', '1', '1.00', 'STORAGE'), row('PED Card', '1', '14.00', 'CARRIED'), row('Oil', '0', '0.00', 'AUCTION')] }
        const settings = { blacklist: [], permanentBlacklist: [], peds: [], showMarkup: false }
        const base = { inventoryHistory: [first, second], inventorySessionBoundary: 1, inventorySessionSettings: settings, inventoryMarkups: {} }
        const stages: string[] = []
        const options = { trustedPlainContext: true, timing: (stage: string) => stages.push(stage) }
        const modules = initialSharedModules()
        try {
            await evaluateSharedModulesAsync(modules, base, cache, undefined, options)
            stages.length = 0

            // ============================================================================
            // ACT
            // ============================================================================
            const appended = { ...base, inventoryHistory: [first, second, third] }
            const incremental = await evaluateSharedModulesAsync(modules, appended, cache, undefined, options)
            const reuseStages = [...stages]
            const variants = [
                { ...appended, inventorySessionBoundary: 2 },
                { ...appended, inventorySessionSettings: { ...settings, blacklist: ['Ore'] }, inventoryMarkups: { Ore: { value: '120', unit: '%' } } },
                { ...appended, inventoryHistory: [first, { meta: { date: 2 }, itemlist: null }, third] },
                { ...appended, inventoryHistory: [first, { ...second, meta: { date: 1 } }, third] },
                { ...appended, inventoryHistory: [first, { ...second, itemlist: [row('Ore', '9', '9.00', 'CARRIED')] }, third] },
            ]
            const comparisons = []
            for (const context of variants) comparisons.push({ actual: await evaluateSharedModulesAsync(modules, context as any, cache, undefined, options), expected: evaluateSharedModules(modules, context as any) })

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(incremental).toEqual(evaluateSharedModules(modules, appended))
            expect(reuseStages).toContain('module.comparison.hit')
            expect(reuseStages).toContain('module.comparison.miss')
            for (const comparison of comparisons) expect(comparison.actual).toEqual(comparison.expected)
        } finally { restoreWorker() }
    }, 30000)
    it('uses tracked inventory revisions only after validation and invalidates on changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const cache = new Map()
        const snapshots = [
            { meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '1', c: 'CARRIED' }] },
            { meta: { date: 2 }, itemlist: [{ n: 'Ore', q: '2', v: '2', c: 'CARRIED' }] }
        ]
        const context = { inventoryHistory: snapshots, inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const samples: string[] = []
        const options = { trustedPlainContext: true, trackedInventoryRevision: 'revision-1', timing: (stage: string) => samples.push(stage) }
        const first = await evaluateSharedModulesAsync(initialSharedModules(), context, cache, undefined, options)
        samples.length = 0

        // ============================================================================
        // ACT
        // ============================================================================
        const repeated = await evaluateSharedModulesAsync(initialSharedModules(), { ...context, unrelated: ['new event'] }, cache, undefined, options)
        const fastStages = [...samples]
        samples.length = 0
        const changedContext = { ...context, inventorySessionBoundary: 2 }
        const changed = await evaluateSharedModulesAsync(initialSharedModules(), changedContext, cache, undefined, { ...options, trackedInventoryRevision: 'revision-2' })
        const expected = await evaluateSharedModulesAsync(initialSharedModules(), changedContext, new Map(), undefined, { trustedPlainContext: true })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(repeated).toEqual(first)
        expect(fastStages).toContain('module.cache.tracked-hit')
        expect(fastStages).not.toContain('module.cache.context-check')
        expect(samples).toContain('module.cache.context-check')
        expect(changed).toEqual(expected)
    })

    it('does not use tracked reuse when the initial context cannot be validated', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const cache = new Map()
        const context = { inventoryHistory: [], inventorySessionBoundary: 0, inventorySessionSettings: {}, inventoryMarkups: {}, unsafe: { get value() { return 1 } } }
        const samples: string[] = []
        const options = { trustedPlainContext: true, trackedInventoryRevision: 'same', timing: (stage: string) => samples.push(stage) }

        // ============================================================================
        // ACT
        // ============================================================================
        await evaluateSharedModulesAsync(initialSharedModules(), context, cache, undefined, options)
        samples.length = 0
        await evaluateSharedModulesAsync(initialSharedModules(), context, cache, undefined, options)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(samples).toContain('module.cache.context-check')
        expect(samples).not.toContain('module.cache.tracked-hit')
    })
    it('measures cache validation and loading without changing cached results', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const cache = new Map()
        const context = { inventoryHistory: [], inventorySessionBoundary: 0, inventorySessionSettings: {}, inventoryMarkups: {} }
        const options = { trustedPlainContext: true }
        const first = await evaluateSharedModulesAsync(initialSharedModules(), context, cache, undefined, options)
        const samples: { stage: string, duration: number }[] = []
        const original = globalThis.structuredClone
        const clone = jest.spyOn(globalThis, 'structuredClone').mockImplementation((value: any) => {
            const end = performance.now() + 15
            while (performance.now() < end) {}
            return original(value)
        })

        // ============================================================================
        // ACT
        // ============================================================================
        let second: Awaited<ReturnType<typeof evaluateSharedModulesAsync>>
        try { second = await evaluateSharedModulesAsync(initialSharedModules(), context, cache, undefined, { ...options, timing: (stage, duration) => samples.push({ stage, duration }) }) }
        finally { clone.mockRestore() }

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(second).toEqual(first)
        expect(samples.find(sample => sample.stage === 'module.cache.context-check')!.duration).toBeGreaterThanOrEqual(15)
        expect(samples.map(sample => sample.stage)).toEqual(expect.arrayContaining(['module.cache.input-check', 'module.cache.key', 'module.cache.load', 'module.cache.hit']))
    })
    it('lets a standalone calculation finish without an elapsed-time deadline', async () => {
        // ARRANGE
        const restoreWorker = installInventoryWorker()
        const modules: SharedFormulaModule[] = [{ id: 'result', name: 'Result', dependencies: [], source: 'var value = 42;' }]
        // ACT
        let result
        try { result = await evaluateSharedModulesAsync(modules, {}, new Map(), undefined, { trustedPlainContext: true, timeoutMs: Infinity }) }
        finally { restoreWorker() }
        // ASSERT
        expect(result.errors).toEqual({})
        expect(result.outputs.result).toMatchObject({ value: 42 })
    })
    it('uses the worker for a large inventory when game-log globals contain optional fields and shared events', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const event = { time: 1, player: 'Player', name: 'Item', value: 1, type: 'Loot', isHoF: false, isATH: false, location: undefined }
        const gameLog = { ...emptyGameLogData(), global: [event], raw: [{ time: 1, data: { global: event } }] }
        const builder = new GameLogVariablesBuilder({ getGameLog: () => gameLog, getSourceSnapshot: () => ({ checkpoint: gameLog, events: [], resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } }), subscribeOnChanged: () => {} } as any)
        const gameVariables = Object.fromEntries((await builder.getVariables({} as any)).map(variable => [variable.name, variable.value]))
        const items = Array.from({ length: 2750 }, (_, index) => ({ n: `Item ${index}`, q: '1', v: '1.00', c: 'CARRIED' }))
        const inventoryHistory = Array.from({ length: 15 }, (_, index) => ({ meta: { date: index + 1 },
            itemlist: items.map((item, itemIndex) => itemIndex === 0 ? { ...item, q: String(index + 1), v: `${index + 1}.00` } : { ...item }) }))
        const context = { ...gameVariables, inventoryHistory, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {},
            deltaNoMarkup: '0.00', deltaWithMarkup: '0.00' }
        let firstSnapshotSize = 0
        const restoreWorker = installInventoryWorker(value => { firstSnapshotSize = value.context.inventoryHistory[0].itemlist.length })
        const workerCreation = jest.spyOn(URL, 'createObjectURL')

        // ============================================================================
        // ACT
        // ============================================================================
        let result, workerStarts
        try {
            result = await evaluateSharedModulesAsync(initialSharedModules().filter(module => module.id === 'inventoryChanges'), context, new Map(), undefined, { trustedPlainContext: true })
            workerStarts = workerCreation.mock.calls.length
        } finally { workerCreation.mockRestore(); restoreWorker() }

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((gameVariables.gameLogSource as any).checkpoint.raw[0].data.global).toBe((gameVariables.gameLogSource as any).checkpoint.global[0])
        expect((gameVariables.gameLogSource as any).checkpoint.global[0]).toHaveProperty('location', undefined)
        expect({ error: result.errors.inventoryChanges, workerStarts }).toEqual({ error: undefined, workerStarts: 2 })
        expect(firstSnapshotSize).toBe(1)
        expect(result.outputs.inventoryChanges).toMatchObject({ available: true, incomplete: false, huntingDeltaNoMarkup: 14 })
    }, 30000)
    it('runs a user-owned formula in the worker with interpreter isolation and equivalent results', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [{ id: 'custom', name: 'Custom', dependencies: [],
            source: "var total = 0; for (var i = 0; i < input; i++) total += i; var hostAccess = typeof fetch;" }]
        const context = { input: 1000 }
        const restoreWorker = installInventoryWorker()

        // ============================================================================
        // ACT
        // ============================================================================
        let actual
        try { actual = await evaluateSharedModulesAsync(modules, context, new Map(), undefined, { trustedPlainContext: true }) }
        finally { restoreWorker() }
        const expected = evaluateSharedModules(modules, context)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
        expect(actual.outputs.custom).toMatchObject({ total: 499500, hostAccess: 'undefined' })
    })
    it('bounds and cancels a bundled inventory worker', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const context = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [] }], inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} }
        const restoreWorker = installInventoryWorker()
        const controller = new AbortController()

        // ============================================================================
        // ACT
        // ============================================================================
        let timed, cancelled
        try {
            timed = await evaluateSharedModulesAsync(initialSharedModules(), context, new Map(), undefined, { trustedPlainContext: true, timeoutMs: 1 })
            const pending = evaluateSharedModulesAsync(initialSharedModules(), context, new Map(), undefined, { trustedPlainContext: true, signal: controller.signal })
            controller.abort()
            cancelled = await pending.catch(error => error)
        } finally { restoreWorker() }

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(timed.errors.inventoryChanges).toContain('Module execution time limit exceeded')
        expect(cancelled.name).toBe('AbortError')
    })
    it('matches the interpreter for inventory sales, exclusions, markup and changed inputs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const row = (n: string, q: string, v: string, c: string) => ({ n, q, v, c })
        const context = { inventoryHistory: [
            { meta: { date: 1 }, itemlist: [row('Stable', '1', '1.00', 'CARRIED'), row('Stack', '1', '1.00', 'CARRIED'), row('Stack', '2', '2.00', 'STORAGE'), row('Ore', '1', '2.00', 'AUCTION'), row('PED Card', '1', '10.00', 'CARRIED')] },
            { meta: { date: 2 }, itemlist: [row('Stable', '1', '1.00', 'CARRIED'), row('Stack', '1', '1.00', 'CARRIED'), row('Stack', '2', '2.00', 'STORAGE'), row('PED Card', '1', '15.00', 'CARRIED'), row('Loot', '1', '3.00', 'CARRIED')] },
            { meta: { date: 3 }, itemlist: [row('Stable', '1', '1.00', 'CARRIED'), row('Stack', '1', '1.00', 'CARRIED'), row('Stack', '2', '2.00', 'STORAGE'), row('PED Card', '1', '14.00', 'CARRIED'), row('Loot', '2', '6.00', 'CARRIED')] }
        ], inventorySessionBoundary: 1, inventorySessionSettings: { blacklist: ['Loot'], permanentBlacklist: [], peds: [{ value: 2 }] },
        inventoryMarkups: { Loot: { unit: '%', value: '120' } }, deltaNoMarkup: '0.00', deltaWithMarkup: '0.00' }
        const restoreWorker = installInventoryWorker()

        // ============================================================================
        // ACT
        // ============================================================================
        let actual, changed
        const cache = new Map()
        try {
            actual = await evaluateSharedModulesAsync(initialSharedModules(), context, cache, undefined, { trustedPlainContext: true })
            changed = await evaluateSharedModulesAsync(initialSharedModules(), { ...context, inventorySessionBoundary: 2 }, cache, undefined, { trustedPlainContext: true })
        }
        finally { restoreWorker() }
        const expected = evaluateSharedModules(initialSharedModules(), context)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
        expect(changed).toEqual(evaluateSharedModules(initialSharedModules(), { ...context, inventorySessionBoundary: 2 }))
        expect(context.inventoryHistory[0].itemlist).toHaveLength(5)
    }, 30000)
    it('evaluates a large hunting inventory on first load and after an update within the module time limit', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        // Mirrors the observed 15 snapshots of approximately 2,750 items, using synthetic data.
        const items = Array.from({ length: 2750 }, (_, index) => ({
            id: String(index), n: `Item ${String(index).padStart(4, '0')}`, q: '1', v: '1.00', c: 'CARRIED'
        }))
        const inventoryHistory = Array.from({ length: 15 }, (_, index) => ({
            meta: { date: index + 1 },
            itemlist: items.map((item, itemIndex) => itemIndex === 0 ? { ...item, q: String(index + 1), v: `${index + 1}.00` } : { ...item })
        }))
        const context = { inventoryHistory, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} }
        const cache = new Map()
        const restoreWorker = installInventoryWorker()

        // ============================================================================
        // ACT
        // ============================================================================
        let first, changed
        try {
            first = await evaluateSharedModulesAsync(initialSharedModules(), context, cache, undefined, { trustedPlainContext: true })
            changed = await evaluateSharedModulesAsync(initialSharedModules(), { ...context, inventorySessionBoundary: 2 }, cache, undefined, { trustedPlainContext: true })
        } finally { restoreWorker() }

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.errors).toEqual({})
        expect(first.outputs.inventoryChanges).toMatchObject({ available: true, incomplete: false, huntingDeltaNoMarkup: 14 })
        expect(changed.errors).toEqual({})
        expect(changed.outputs.inventoryChanges).toMatchObject({ available: true, incomplete: false, huntingDeltaNoMarkup: 13 })
    }, 45000)
    it('reuses an inventory module whose parsed program differs only in string escapes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = DEFAULT_INVENTORY_FORMULA.replace(/\\u2b62/gi, '\u2b62').replace(/\\u27f9/gi, '\u27f9')
        const modules: SharedFormulaModule[] = [{ id: 'inventoryChanges', name: 'Inventory', dependencies: ['inventorySettings'], source }]
        const cache = new Map()
        const trace = jest.fn()
        const items = Array.from({ length: 128 }, (_, index) => ({ n: `Ore ${String(index).padStart(3, '0')}`, q: '1', v: '1.00', c: 'Carried' }))
        const context = { inventoryHistory: [
            { meta: { date: 1 }, itemlist: items },
            { meta: { date: 2 }, itemlist: items.map((item, index) => index === 0 ? { ...item, q: '2', v: '2.00' } : { ...item }) }
        ], inventorySessionBoundary: 1, inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} }

        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync(modules, context, cache, trace, { trustedPlainContext: true })
        const repeated = await evaluateSharedModulesAsync(modules, context, cache, trace, { trustedPlainContext: true })
        const changedInput = await evaluateSharedModulesAsync(modules, { ...context, inventorySessionBoundary: 2 }, cache, trace, { trustedPlainContext: true })
        const changedSource = await evaluateSharedModulesAsync([{ ...modules[0], source: source + '\nvar marker = 7;' }], context, cache, trace, { trustedPlainContext: true })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(source).not.toBe(DEFAULT_INVENTORY_FORMULA)
        expect(first.errors).toEqual({})
        expect(first.outputs.inventoryChanges).toMatchObject({ available: true, deltaNoMarkup: 1 })
        expect(repeated.outputs.inventoryChanges).toEqual(first.outputs.inventoryChanges)
        expect(changedInput.outputs.inventoryChanges).not.toBe(first.outputs.inventoryChanges)
        expect(changedSource.outputs.inventoryChanges).not.toBe(first.outputs.inventoryChanges)
        expect(trace.mock.calls.filter(([event, index]) => event === 'start' && index === 0)).toHaveLength(3)
    })
    it('does not reuse inventory output when the context shadows an exported global', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = initialSharedModules()
        const cache = new Map()
        const trace = jest.fn()
        const context = { inventoryHistory: [
            { meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '1.00', c: 'Carried' }] }
        ], inventorySessionBoundary: 1, inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} }

        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync(modules, context, cache, trace, { trustedPlainContext: true })
        const shadowed = await evaluateSharedModulesAsync(modules, { ...context, available: true }, cache, trace, { trustedPlainContext: true })
        const expected = evaluateSharedModules(modules, { ...context, available: true })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.outputs.inventoryChanges).toHaveProperty('available', true)
        expect(shadowed.outputs).toEqual(expected.outputs)
        expect(trace.mock.calls.filter(([event, index]) => event === 'start' && index === 0)).toHaveLength(2)
    })
    it('fingerprints ordinary data while rejecting unsafe properties and values', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let getterCalls = 0
        const getter = Object.defineProperty({}, 'value', { enumerable: true, get: () => { getterCalls++; return 1 } })
        const hidden = Object.defineProperty({}, 'value', { enumerable: false, value: 1 })
        const symbol = { [Symbol('hidden')]: 1 }
        const sparse = Array(2); sparse[1] = 1
        const reference = { n: 1 }
        const cycle: any = {}; cycle.self = cycle
        const proxy = new Proxy({ value: 1 }, {})
        const ordinary = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '2' }] }]
        // ============================================================================
        // ACT
        // ============================================================================
        const encoded = dataSnapshot(ordinary)
        const invalid = [getter, hidden, symbol, sparse, { x: -0 }, { x: Infinity }, cycle, proxy, [reference, reference]].map(value => dataSnapshot(value))
        const sharedWorker = dataSnapshot([reference, reference], true)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(encoded).toEqual(JSON.stringify(ordinary))
        expect(invalid).toEqual(Array(invalid.length).fill(undefined))
        expect(sharedWorker).toEqual('[{"n":1},{"n":1}]')
        expect(getterCalls).toBe(0)
    })
    it('reports fingerprint stages without changing the result when diagnostics fail', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '2' }] }]
        const stages: string[] = []
        // ============================================================================
        // ACT
        // ============================================================================
        const recorded = dataSnapshot(input, false, phase => { stages.push(phase) })
        const failed = dataSnapshot(input, false, () => { throw new Error('diagnostic unavailable') })
        const rejectedStages: string[] = []
        const rejected = dataSnapshot({ value: -0 }, false, phase => { rejectedStages.push(phase) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(recorded).toEqual(JSON.stringify(input))
        expect(failed).toEqual(recorded)
        expect(stages).toEqual(['validation', 'clone', 'serialization'])
        expect(rejected).toBeUndefined()
        expect(rejectedStages).toEqual(['rejected'])
    })
    it('demonstrates that snapshot validation can invoke a proxy trap', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let inspections = 0
        const proxy = new Proxy({ value: 1 }, { ownKeys(target) { inspections++; return Reflect.ownKeys(target) } })
        // ============================================================================
        // ACT
        // ============================================================================
        dataSnapshot({ extra: proxy })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(inspections).toBeGreaterThan(0)
    })
    it('does not inspect untrusted proxy contexts for inventory reuse', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let inspections = 0
        const extra = new Proxy({ value: 1 }, { ownKeys(target) { inspections++; return Reflect.ownKeys(target) } })
        const context = { inventoryHistory: [], inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {}, extra }

        // ============================================================================
        // ACT
        // ============================================================================
        await evaluateSharedModulesAsync(initialSharedModules(), context)
        const withoutCache = inspections
        inspections = 0
        await evaluateSharedModulesAsync(initialSharedModules(), context, new Map())

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(inspections).toBe(withoutCache)
    })
    it('does not skip context getters when loading a dynamically scoped inventory module', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let reads = 0
        const context = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [] }], inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {},
            extra: { get value() { reads++; return 1 } } }
        const trace = jest.fn()
        const cache = new Map()

        // ============================================================================
        // ACT
        // ============================================================================
        await evaluateSharedModulesAsync(initialSharedModules(), context, cache, trace)
        const afterFirst = reads
        await evaluateSharedModulesAsync(initialSharedModules(), context, cache, trace)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(afterFirst).toBeGreaterThan(0)
        expect(reads).toBeGreaterThan(afterFirst)
        expect(trace.mock.calls.filter(([event, index]) => event === 'start' && index === 0)).toHaveLength(2)
    })
    it('reuses deterministic custom calculations only while the complete context and source remain unchanged', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const source = 'var total = 0; for (var i = 0; i < values.length; i++) total += values[i];'
        const modules: SharedFormulaModule[] = [{ id: 'custom', name: 'Custom', dependencies: [], source }]
        const cache = new Map()
        const trace = jest.fn()
        const context = { values: [1, 2, 3], clock: 1 }

        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync(modules, context, cache, trace)
        ;(first.outputs.custom as any).total = 999
        const repeated = await evaluateSharedModulesAsync(modules, context, cache, trace)
        const changed = await evaluateSharedModulesAsync(modules, { ...context, values: [1, 2, 4] }, cache, trace)
        const changedSource = await evaluateSharedModulesAsync([{ ...modules[0], source: source + ' total++;' }], context, cache, trace)
        const unrelatedChanged = await evaluateSharedModulesAsync(modules, { ...context, clock: 2 }, cache, trace)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(repeated.outputs.custom).toMatchObject({ total: 6 })
        expect(changed.outputs.custom).toMatchObject({ total: 7 })
        expect(changedSource.outputs.custom).toMatchObject({ total: 7 })
        expect(unrelatedChanged.outputs.custom).toMatchObject({ total: 6 })
        expect(trace.mock.calls.filter(([event]) => event === 'start')).toHaveLength(4)
    })

    it('does not cache time, random, dynamic globals, or non-data context values', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const examples = [
            { source: 'var result = Date.now();', context: {} },
            { source: 'var result = Math.random();', context: {} },
            { source: 'var result = this.value;', context: { value: 1 } },
            { source: 'var result = value;', context: { value: new Date(0) } },
            { source: 'var result = value.x;', context: { value: new Proxy({ x: 1 }, {}) } },
            { source: 'var result = value.x;', context: { value: { get x() { return 1 } } } },
        ]
        const counts: number[] = []

        // ============================================================================
        // ACT
        // ============================================================================
        for (const { source, context } of examples) {
            const cache = new Map()
            const trace = jest.fn()
            const modules: SharedFormulaModule[] = [{ id: 'custom', name: 'Custom', dependencies: [], source }]
            await evaluateSharedModulesAsync(modules, context as any, cache, trace)
            await evaluateSharedModulesAsync(modules, context as any, cache, trace)
            counts.push(trace.mock.calls.filter(([event]) => event === 'start').length)
        }

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(counts).toEqual([2, 2, 2, 2, 2, 2])
    })
    it('records bounded module phase timings even when a diagnostic callback fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const samples: Array<{ stage: string, duration: number }> = []

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await executeFormulaJavaScriptAsync('var total = 0; for (var i = 0; i < 2000; i++) total += i;', {}, 1000000, {
            timing: (stage, duration) => { samples.push({ stage, duration }); if (stage === 'module.setup') throw new Error('diagnostic failure') }
        })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'total', value: 1999000 })]))
        expect(samples.map(sample => sample.stage)).toEqual(['module.setup', 'module.execute', 'module.yield', 'module.export'])
        expect(samples.every(sample => Number.isFinite(sample.duration) && sample.duration >= 0)).toBe(true)
    })
    it('uses message tasks to yield a custom module without a timer delay for each batch', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = Object.getOwnPropertyDescriptor(globalThis, 'MessageChannel')
        const schedule = globalThis.setTimeout.bind(globalThis)
        let messages = 0
        class TestChannel {
            port1 = { onmessage: null as null | (() => void), close() {} }
            port2 = { postMessage: () => { messages++; schedule(() => this.port1.onmessage?.(), 0) }, close() {} }
        }
        Object.defineProperty(globalThis, 'MessageChannel', { configurable: true, writable: true, value: TestChannel })
        const modules: SharedFormulaModule[] = [{ id: 'custom', name: 'Custom', dependencies: [], source: 'var total = 0; for (var i = 0; i < 2000; i++) total += i;' }]
        const timer = jest.spyOn(globalThis, 'setTimeout')

        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await evaluateSharedModulesAsync(modules, {})

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.errors).toEqual({})
            expect(result.outputs.custom).toMatchObject({ total: 1999000 })
            expect(messages).toBeGreaterThan(0)
            expect(timer).not.toHaveBeenCalled()
        } finally {
            timer.mockRestore()
            if (original) Object.defineProperty(globalThis, 'MessageChannel', original)
            else delete (globalThis as any).MessageChannel
        }
    })
    it('observes cancellation after a message task yields', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = Object.getOwnPropertyDescriptor(globalThis, 'MessageChannel')
        const schedule = globalThis.setTimeout.bind(globalThis)
        const controller = new AbortController()
        class TestChannel {
            port1 = { onmessage: null as null | (() => void), close() {} }
            port2 = { postMessage: () => schedule(() => { controller.abort(); this.port1.onmessage?.() }, 0), close() {} }
        }
        Object.defineProperty(globalThis, 'MessageChannel', { configurable: true, writable: true, value: TestChannel })
        const modules: SharedFormulaModule[] = [{ id: 'slow', name: 'Slow', dependencies: [], source: 'var n = 0; while (true) n++;' }]

        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = evaluateSharedModulesAsync(modules, {}, undefined, undefined, { signal: controller.signal })

            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(result).rejects.toMatchObject({ name: 'AbortError' })
        } finally {
            if (original) Object.defineProperty(globalThis, 'MessageChannel', original)
            else delete (globalThis as any).MessageChannel
        }
    })
    it('uses a timer fallback when message channels are unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = Object.getOwnPropertyDescriptor(globalThis, 'MessageChannel')
        Object.defineProperty(globalThis, 'MessageChannel', { configurable: true, writable: true, value: undefined })
        const timer = jest.spyOn(globalThis, 'setTimeout')
        const modules: SharedFormulaModule[] = [{ id: 'custom', name: 'Custom', dependencies: [], source: 'var n = 0; for (var i = 0; i < 2000; i++) n++;' }]

        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await evaluateSharedModulesAsync(modules, {})

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.errors).toEqual({})
            expect(result.outputs.custom).toMatchObject({ n: 2000 })
            expect(timer).toHaveBeenCalled()
        } finally {
            timer.mockRestore()
            if (original) Object.defineProperty(globalThis, 'MessageChannel', original)
            else delete (globalThis as any).MessageChannel
        }
    })
    it('bounds a slow module while allowing unrelated modules to finish', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [
            { id: 'slow', name: 'Slow', dependencies: [], source: 'var n = 0; while (true) n++;' },
            { id: 'fast', name: 'Fast', dependencies: [], source: 'var result = 42;' },
        ]

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await evaluateSharedModulesAsync(modules, {}, undefined, undefined, { timeoutMs: 200 })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors.slow).toMatch(/time limit/i)
        expect(result.outputs.fast).toEqual({ result: 42 })
    })
    it('cancels an in-progress module evaluation without treating it as a module error', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const controller = new AbortController()
        const modules: SharedFormulaModule[] = [{ id: 'slow', name: 'Slow', dependencies: [], source: 'var n = 0; while (true) n++;' }]

        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModulesAsync(modules, {}, undefined, undefined, { signal: controller.signal })
        setTimeout(() => controller.abort(), 0)

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    })
    it('avoids loading unused stream values while preserving dynamic global access', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const readHistory = jest.fn(() => [{ name: 'Ore' }])
        const context = { input: 4, get inventoryHistory() { return readHistory() } }
        // ============================================================================
        // ACT
        // ============================================================================
        const direct = executeFormulaJavaScript('var result = input + 1;', context)
        const readsAfterDirect = readHistory.mock.calls.length
        const dynamic = executeFormulaJavaScript("var count = eval('inventory' + 'History').length;", context)
        const escaped = executeFormulaJavaScript('var count = \\u0069nventoryHistory.length;', context)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(direct).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'result', value: 5 })]))
        expect(readsAfterDirect).toBe(0)
        expect(dynamic).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'count', value: 1 })]))
        expect(escaped).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'count', value: 1 })]))
        expect(readHistory).toHaveBeenCalled()
    })
    it('selects layout inputs by references rather than comments, strings, or shadowed names', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const unused = jest.fn(() => [{ large: true }])
        const context = { input: 4, get inventoryHistory() { return unused() } }
        const code = 'function helper(inventoryHistory) { return inventoryHistory; } // inventoryHistory\nconst text = "inventoryHistory"; return { result: input + helper(1) };'

        // ============================================================================
        // ACT
        // ============================================================================
        const first = executeLayoutJavaScript(code, context)
        const changed = executeLayoutJavaScript('return { result: inventoryHistory.length };', context)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first).toEqual([{ name: 'result', value: 5 }])
        expect(changed).toEqual([{ name: 'result', value: 1 }])
        expect(unused).toHaveBeenCalledTimes(1)
    })
    it('preserves existing globals read and updated by legacy layouts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const context = { counter: 4 }

        // ============================================================================
        // ACT
        // ============================================================================
        const result = executeLayoutJavaScript('counter = counter + 1;', context)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual(expect.arrayContaining([{ name: 'counter', value: 5 }]))
    })
    it('does not load unrelated large inputs for built-in layouts with indexed access', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const globals = require('../../view/application/helpers/layout/globals.entropiaflow.layout.json')
        const readUnused = jest.fn(() => [{ large: true }])
        const context = { gameLogEvents: { globalEvents: [{ player: 'Ada', name: 'Mob', value: 23, time: 1 }] }, accountStatus: { accountAvatar: '' }, raw: [], get unrelatedInventory() { return readUnused() } }

        // ============================================================================
        // ACT
        // ============================================================================
        const result = executeLayoutJavaScript(globals.formulaJavaScript, context)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readUnused).not.toHaveBeenCalled()
        expect(result).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'list', value: [expect.objectContaining({ player: 'Ada', value: 23 })] })]))
        expect(context.gameLogEvents.globalEvents).toEqual([{ player: 'Ada', name: 'Mob', value: 23, time: 1 }])
    })
    it('yields to browser events during a long calculation and preserves its result', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [{ id: 'slow', name: 'Slow', dependencies: [],
            source: 'var total = 0; for (var i = 0; i < 20000; i++) total += i;' }]
        let eventRan = false
        setTimeout(() => { eventRan = true }, 0)
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await evaluateSharedModulesAsync(modules, {})
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(eventRan).toBe(true)
        expect(result).toEqual(evaluateSharedModules(modules, {}))
    }, 30000)

    it('reuses the default inventory result until its inputs change', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules = initialSharedModules()
        const cache = new Map()
        const history = [
            { meta: { date: 1 }, itemlist: [{ id: '1', n: 'Ore', q: '1', v: '1.00', c: 'CARRIED' }] },
            { meta: { date: 2 }, itemlist: [{ id: '1', n: 'Ore', q: '2', v: '2.00', c: 'CARRIED' }] }
        ]
        const common = { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [], showMarkup: false }, inventoryMarkups: {}, clock: 1 }
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync(modules, common, cache, undefined, { trustedPlainContext: true })
        const unchanged = await evaluateSharedModulesAsync(modules, { ...common, clock: 2 }, cache, undefined, { trustedPlainContext: true })
        const changed = await evaluateSharedModulesAsync(modules, { ...common, inventorySessionBoundary: 2 }, cache, undefined, { trustedPlainContext: true })
        const excluded = await evaluateSharedModulesAsync(modules, { ...common,
            inventorySessionSettings: { ...common.inventorySessionSettings, blacklist: ['Ore'] } }, cache, undefined, { trustedPlainContext: true })
        const markedUp = await evaluateSharedModulesAsync(modules, { ...common,
            inventoryMarkups: { Ore: { value: '200', unit: '%' } } }, cache, undefined, { trustedPlainContext: true })
        const changedHistory = await evaluateSharedModulesAsync(modules, { ...common, inventoryHistory: [history[0],
            { ...history[1], itemlist: [{ ...history[1].itemlist[0], q: '3', v: '3.00' }] }] }, cache, undefined, { trustedPlainContext: true })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(unchanged.outputs.inventoryChanges).toEqual(first.outputs.inventoryChanges)
        expect(changed.outputs.inventoryChanges).not.toBe(first.outputs.inventoryChanges)
        expect(changed.outputs.inventoryChanges).toMatchObject({ deltaNoMarkup: 0 })
        expect(excluded.outputs.inventoryChanges).toMatchObject({ deltaNoMarkup: 0 })
        expect(markedUp.outputs.inventoryChanges).toMatchObject({ deltaWithMarkup: 2 })
        expect(changedHistory.outputs.inventoryChanges).toMatchObject({ deltaNoMarkup: 2 })
    })

    it('reuses the default result for safe aliased images and unavailable inventory inputs', async () => {
        // ARRANGE
        const cache = new Map()
        const images = { logo: 'logo' }
        const common = { inventoryHistory: [], inventorySessionBoundary: undefined, inventorySessionSettings: undefined, inventoryMarkups: undefined, img: images, image: images, clock: 1 }
        const calls: string[] = []
        const trace = (event: string, index: number) => { if (index === 0) calls.push(event) }
        // ACT
        const first = await evaluateSharedModulesAsync(initialSharedModules(), common, cache, trace, { trustedPlainContext: true })
        const second = await evaluateSharedModulesAsync(initialSharedModules(), { ...common, clock: 2 }, cache, trace, { trustedPlainContext: true })
        const nullInput = await evaluateSharedModulesAsync(initialSharedModules(), { ...common, inventorySessionBoundary: null }, cache, trace, { trustedPlainContext: true })
        // ASSERT
        expect(second).toEqual(first)
        expect(calls.filter(event => event === 'start')).toHaveLength(2)
        expect(nullInput).toEqual(await evaluateSharedModulesAsync(initialSharedModules(), { ...common, inventorySessionBoundary: null }))
    })

    it('ignores log-only entry contents in the inventory cache while preserving their positions', async () => {
        // ARRANGE
        const cache = new Map()
        const entry = (date: number) => ({ meta: { date }, log: { class: 'info', message: 'No data' } })
        const snapshot = (date: number, quantity: string) => ({ meta: { date }, itemlist: [{ id: '1', n: 'Ore', q: quantity, v: quantity, c: 'CARRIED' }] })
        const history = [snapshot(1, '1'), entry(2), snapshot(3, '2')]
        const common = { inventoryHistory: history, inventorySessionBoundary: 1, inventorySessionSettings: {}, inventoryMarkups: {} }
        const calls: string[] = []
        const trace = (event: string, index: number) => { if (index === 0) calls.push(event) }
        // ACT
        const first = await evaluateSharedModulesAsync(initialSharedModules(), common, cache, trace, { trustedPlainContext: true })
        const changedLog = await evaluateSharedModulesAsync(initialSharedModules(), { ...common, inventoryHistory: [history[0], entry(99), history[2]] }, cache, trace, { trustedPlainContext: true })
        const removedLog = await evaluateSharedModulesAsync(initialSharedModules(), { ...common, inventoryHistory: [history[0], history[2]] }, cache, trace, { trustedPlainContext: true })
        // ASSERT
        expect(changedLog).toEqual(first)
        expect(calls.filter(event => event === 'start')).toHaveLength(2)
        expect(removedLog).toEqual(await evaluateSharedModulesAsync(initialSharedModules(), { ...common, inventoryHistory: [history[0], history[2]] }))
    })

    it('keeps evaluations of the same source isolated across inputs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [{ id: 'calc', name: 'Calculation', dependencies: [],
            source: 'var total = input; for (var i = 0; i < 10000; i++) total += 1;' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const [first, second] = await Promise.all([
            evaluateSharedModulesAsync(modules, { input: 1 }),
            evaluateSharedModulesAsync(modules, { input: 5 })
        ])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.outputs.calc).toMatchObject({ total: 10001 })
        expect(second.outputs.calc).toMatchObject({ total: 10005 })
    })
    it('evaluates dependencies before dependents and isolates failures', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const module = (id: string, source: string, dependencies: string[] = [], enabled = true): SharedFormulaModule => ({ id, name: id, source, dependencies, enabled })
        const modules = [
            module('dependent', 'var output = { value: base.value + 1 };', ['base']),
            module('base', 'var output = { value: input };'),
            module('missing', 'var output = {};', ['absent']),
            module('disabled', 'var value = 4;', [], false),
            module('needsDisabled', 'var value = disabled.value + 1;', ['disabled']),
            module('cycleA', 'var output = {};', ['cycleB']),
            module('cycleB', 'var output = {};', ['cycleA']),
            module('broken', 'throw new Error("bad source");'),
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(modules, { input: 4 })
        const asynchronous = await evaluateSharedModulesAsync(modules, { input: 4 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.outputs.dependent).toEqual({ value: 5 })
        expect(result.errors.missing).toContain('missing module absent')
        expect(result.outputs.disabled).toEqual({ value: 4 })
        expect(result.outputs.needsDisabled).toEqual({ value: 5 })
        expect(result.errors.cycleA).toContain('Cyclic')
        expect(result.errors.cycleB).toContain('Cyclic')
        expect(result.errors.broken).toContain('bad source')
        expect(asynchronous).toEqual(result)
    })
    it('exports root variables using the same rules as layout JavaScript', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [
            { id: 'base', name: 'Base', enabled: true, dependencies: [], source: 'const value = input * 2; var rows = [{ n: value }]; function internal() { return 1; } var __private = 7;' },
            { id: 'dependent', name: 'Dependent', enabled: true, dependencies: ['base'], source: 'var result = base.value + 1;' }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(modules, { input: 3 })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.base).toEqual({ value: 6, rows: [{ n: 6 }] })
        expect(result.outputs.dependent).toEqual({ result: 7 })
    })

    it('does not inject hidden helpers into shared formulas', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const modules: SharedFormulaModule[] = [{ id: 'check', name: 'Check', enabled: true, dependencies: [],
            source: 'var output = { item: typeof item, param: typeof param, inventory: typeof inventorySessionChanges, updates: typeof inventoryUpdateComparisons };' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(modules, {})
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.outputs.check).toEqual({ item: 'undefined', param: 'undefined', inventory: 'undefined', updates: 'undefined' })
    })

    it('runs the default inventory module from common stream inputs', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history = [
            { meta: { date: 1 }, itemlist: [{ id: 'ore', n: 'Ore', q: '1', v: '1.00', c: 'CARRIED' }] },
            { meta: { date: 2 }, itemlist: [{ id: 'ore', n: 'Ore', q: '2', v: '2.00', c: 'CARRIED' }] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [], showMarkup: false }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ available: true, deltaNoMarkup: 1,
            deltaItems: [{ name: 'Ore', quantity: 1, value: 1, excluded: false }] })
        expect(result.outputs.inventoryChanges).not.toHaveProperty('output')
        expect(result.outputs.inventoryChanges).not.toHaveProperty('patterns')
        expect(result.outputs.inventoryChanges).not.toHaveProperty('__inventoryResult')
    })

    it('derives mixed auction updates, exclusions, markup, and incomplete history inside the formula', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c = 'CARRIED') => ({ id: n, n, q, v, c })
        const history = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '2.00', 'AUCTION'), item('PED Card', '1', '10.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', '15.00'), item('Loot', '1', '3.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', '14.00'), item('Loot', '1', '3.00')] }
        ]
        const input = { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [], showMarkup: true },
            inventoryMarkups: { Loot: { value: '200', unit: '%' } } }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), input)
        const gap = evaluateSharedModules(initialSharedModules(), { ...input, inventoryHistory: [history[0], { meta: { date: 2 } }, history[1]] })
        const excluded = evaluateSharedModules(initialSharedModules(), { ...input, inventorySessionSettings: { ...input.inventorySessionSettings, blacklist: ['Loot'] } })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ available: true, incomplete: false,
            huntingDeltaNoMarkup: 2, huntingDeltaWithMarkup: 5,
            auctionChanges: [{ historyIndex: 1, pedChange: 5, items: [expect.objectContaining({ n: 'Ore' })] }] })
        expect(gap.outputs.inventoryChanges).toMatchObject({ incomplete: true, auctionChanges: [] })
        expect(excluded.outputs.inventoryChanges).toMatchObject({ huntingDeltaNoMarkup: -1, huntingDiff: [expect.objectContaining({ n: 'Loot', e: true }), expect.objectContaining({ n: 'PED Card', e: false })] })
    })

    it.each([['10.00', 0], ['8.00', -2], ['15.00', 5]])('assigns the full PED change for a sale (%s)', (newPed, expected) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c = 'CARRIED') => ({ id: n, n, q, v, c })
        const history = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '1.00', 'AUCTION'), item('PED Card', '1', '10.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', newPed)] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ auctionChanges: [{ pedChange: expected }], huntingDeltaNoMarkup: 0 })
    })

    it('uses the legacy difference for transfers and does not treat them as sales', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c: string) => ({ id: n, n, q, v, c })
        const before = { meta: { date: 1 }, itemlist: [item('Ore', '1', '1.00', 'AUCTION')] }
        const after = { meta: { date: 2 }, itemlist: [item('Ore', '1', '1.00', 'CARRIED')] }
        const expected = getDifference(after, before)!
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: [before, after], inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ auctionChanges: [], sessionDiff: expected, huntingDeltaNoMarkup: 0 })
    })

    it('compares a realistic inventory without exhausting the formula execution limit', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const items = Array.from({ length: 1000 }, (_, index) => ({ id: String(index), n: `Item ${index}`, q: '1', v: '1.00', c: 'CARRIED' }))
        const newer = [...items.map((item, index) => index === 0 ? { ...item, q: '2', v: '2.00' } : item), { id: 'new', n: 'New item', q: '1', v: '1.00', c: 'CARRIED' }]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: [{ meta: { date: 1 }, itemlist: items }, { meta: { date: 2 }, itemlist: newer }],
            inventorySessionBoundary: 1, inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ huntingDeltaNoMarkup: 2 })
    }, 30000)

    it('calculates a session with multiple large inventory updates', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const items = Array.from({ length: 3000 }, (_, index) => ({ id: String(index), n: `Item ${index}`, q: '1', v: '1.00', c: 'CARRIED' }))
        const history = Array.from({ length: 14 }, (_, index) => ({ meta: { date: index + 1 }, itemlist: items.map((item, itemIndex) => itemIndex === 0 ? { ...item, q: String(index + 1), v: `${index + 1}.00` } : item) }))

        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ available: true, huntingDeltaNoMarkup: 13 })
    }, 60000)

    it('matches legacy comparison for duplicate item stacks and transfers', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (id: string, n: string, q: string, v: string, c: string) => ({ id, n, q, v, c })
        const before = { meta: { date: 1 }, itemlist: [item('1', 'Ore', '10', '1.00', 'AUCTION'), item('2', 'Ore', '20', '2.00', 'STORAGE')] }
        const after = { meta: { date: 2 }, itemlist: [item('1', 'Ore', '10', '1.00', 'CARRIED'), item('2', 'Ore', '20', '2.00', 'STORAGE')] }
        const expected = getDifference(after, before)!
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: [before, after], inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ auctionChanges: [], sessionDiff: expected })
    })

    it('matches legacy item differences across changing duplicate stacks', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let seed = 12345
        const random = (max: number) => { seed = (seed * 16807) % 2147483647; return seed % max }
        const names = ['Ore', 'Oil', 'Ammo']
        const containers = ['AUCTION', 'CARRIED', 'STORAGE']
        const snapshot = (date: number) => ({ meta: { date }, itemlist: Array.from({ length: 7 }, (_, index) => {
            const quantity = random(4) + 1
            return { id: String(index), n: names[random(names.length)], q: String(quantity), v: (quantity * 0.1).toFixed(2), c: containers[random(containers.length)] }
        }) })
        const cases = Array.from({ length: 12 }, () => [snapshot(1), snapshot(2)])
        // ============================================================================
        // ACT
        // ============================================================================
        const results = cases.map(([before, after]) => ({ expected: getDifference(after, before) ?? [],
            result: evaluateSharedModules(initialSharedModules(), { inventoryHistory: [before, after], inventorySessionBoundary: 1,
                inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} }) }))
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const { expected, result } of results) {
            expect(result.errors).toEqual({})
            expect((result.outputs.inventoryChanges as any).sessionDiff.map(({ key, n, q, v, c }: any) => ({ key, n, q, v, c }))).toEqual(expected)
        }
    }, 30000)

    it('groups multiple auction sales with a single PED Card change', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const item = (n: string, q: string, v: string, c = 'CARRIED') => ({ id: n, n, q, v, c })
        const history = [
            { meta: { date: 1 }, itemlist: [item('Ore', '1', '2.00', 'AUCTION'), item('Oil', '1', '1.00', 'AUCTION'), item('PED Card', '1', '10.00')] },
            { meta: { date: 2 }, itemlist: [item('PED Card', '1', '15.00'), item('Loot', '1', '3.00')] }
        ]
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules(initialSharedModules(), { inventoryHistory: history, inventorySessionBoundary: 1,
            inventorySessionSettings: { blacklist: [], permanentBlacklist: [], peds: [] }, inventoryMarkups: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.inventoryChanges).toMatchObject({ huntingDeltaNoMarkup: 3, auctionChanges: [{ pedChange: 5,
            items: [expect.objectContaining({ n: 'Oil' }), expect.objectContaining({ n: 'Ore' })] }] })
    })

})

it('preserves legacy game-log inputs for edited modules without replacing user values', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const modules: SharedFormulaModule[] = [
        { id: 'custom', name: 'Custom', dependencies: [], source: 'var total = loot[0].value + killsStats.count;' },
        { id: 'gameLogSummary', name: 'Summary', dependencies: [], source: 'var summarySourceAvailable = true; var lootTotals = [{value: 5}];' },
        { id: 'gameLogStats', name: 'Statistics', dependencies: [], source: 'var statsSourceAvailable = true; var statistics = {killsStats: {count: 2}};' },
    ]
    const context = { gameLogSource: { checkpoint: {}, events: [] } } as any
    // ============================================================================
    // ACT
    // ============================================================================
    const synchronous = evaluateSharedModules(modules, context)
    const asynchronous = await evaluateSharedModulesAsync(modules, context)
    const userValue = evaluateSharedModules(modules, { ...context, loot: [{ value: 9 }] })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(synchronous.errors).toEqual({})
    expect(asynchronous.errors).toEqual({})
    expect(synchronous.outputs.custom).toEqual({ total: 7 })
    expect(asynchronous.outputs.custom).toEqual({ total: 7 })
    expect(userValue.outputs.custom).toEqual({ total: 11 })
    expect(context).not.toHaveProperty('loot')
})

it.each([false, true])('isolates legacy inputs from their module output in direct mode %s', async direct => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const modules: SharedFormulaModule[] = [
        { id: 'user', name: 'User', dependencies: [], source: 'loot[0].value = 99; var changed = loot[0].value;' },
        { id: 'gameLogSummary', name: 'Summary', dependencies: [], source: 'var summarySourceAvailable = true; var lootTotals = [{value: 5}];' },
    ]
    const context = { gameLogSource: { checkpoint: {}, events: [] } } as any
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await evaluateSharedModulesAsync(modules, context, undefined, undefined, { directEvaluation: direct })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.errors).toEqual({})
    expect(result.outputs.user).toMatchObject({ changed: 99 })
    expect((result.outputs.gameLogSummary as any).lootTotals).toEqual([{ value: 5 }])
})
