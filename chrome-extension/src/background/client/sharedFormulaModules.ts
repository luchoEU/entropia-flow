import { SharedFormulaModule, StreamRenderObject } from '../../stream/data'
import { executeFormulaJavaScript, executeFormulaJavaScriptAsync, executeDirectJavaScript, hasCacheableFormulaSyntax, hasSameProgram, transpileFormulaJavaScript } from './formulaJavaScript'
import { tryEvaluateNativeModule } from './nativeLayoutEvaluator'
import { DEFAULT_INVENTORY_FORMULA, LEGACY_INVENTORY_FORMULA } from '../../stream/defaultInventoryFormula'
import { calculateBundledTrader, DEFAULT_TRADER_INVENTORY_MODULE } from '../../stream/defaultTraderInventoryModule'

type ComparisonCache = { source: string; locale: string; entries: [string, unknown][] }
export type SharedFormulaCache = Map<string, { key: string, value: any, trackedKey?: string }>
const comparisonCaches = new WeakMap<SharedFormulaCache, Map<string, ComparisonCache>>()
// These caches are used only for audited sources with trusted, tracked inventory.
const validatedInventoryRevisions = new WeakMap<SharedFormulaCache, string>()
const compactedInventory = new WeakMap<SharedFormulaCache, { revision: string, history: StreamRenderObject[string] }>()
type DirectComparisonCache = { revision: string, locale: string, entries: WeakMap<object, WeakMap<object, unknown>>, count: number, bytes: number }
const directComparisons = new WeakMap<SharedFormulaCache, DirectComparisonCache>()
function yieldToPendingEvents(): Promise<void> {
    if (typeof MessageChannel === 'undefined') return new Promise(resolve => setTimeout(resolve, 0))
    return new Promise(resolve => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve() }
        channel.port2.postMessage(null)
    })
}
// The one-sided singleton cases produce the same fresh rows as the full matcher.
// Apply this only to the exact bundled source, never to user-edited modules.
const directInventoryFastSource = DEFAULT_INVENTORY_FORMULA.replace(
    '        if (current.length === 1 && prior.length === 1) {',
    `        if (current.length && prior.length === 0) {
            _sortList(current);
            for (var j = 0; j < current.length; j++) result.push(pos(current[j], result.length));
        }
        else if (current.length === 0 && prior.length) {
            _sortList(prior);
            for (var j = 0; j < prior.length; j++) result.push(neg(prior[j], result.length));
        }
        else if (current.length === 1 && prior.length === 1) {`
)
// Identical, ordered primitive stacks sort identically and the full matcher
// would discard each pair. Accessor-backed or unusual rows take the old path.
const directInventoryUnchangedSource = directInventoryFastSource.replace(
    '        if (current.length && prior.length === 0) {',
    `        if (current.length > 1 && current.length === prior.length) {
            var flowSame = true;
            try {
                for (var flowIndex = 0; flowIndex < current.length && flowSame; flowIndex++) {
                    for (var flowField of ['q', 'v', 'c']) {
                        var flowA = Object.getOwnPropertyDescriptor(current[flowIndex], flowField);
                        var flowB = Object.getOwnPropertyDescriptor(prior[flowIndex], flowField);
                        if (!flowA || !flowB || !Object.prototype.hasOwnProperty.call(flowA, 'value') || !Object.prototype.hasOwnProperty.call(flowB, 'value') ||
                            (typeof flowA.value !== 'string' && (flowField === 'c' || typeof flowA.value !== 'number')) || flowA.value !== flowB.value) { flowSame = false; break; }
                    }
                }
            } catch (ignored) { flowSame = false; }
            if (flowSame) continue;
        }
        if (current.length && prior.length === 0) {`
)
const memoInventorySource = (source: string) => source
    .replace('function getDifference(inventory, previous) {', 'function __flowOriginalDifference(inventory, previous) {')
    .replace('function legacyDifference(inventory, previous) {', 'function getDifference(inventory, previous) { return __flowMemoDifference(inventory, previous, __flowOriginalDifference); }\nfunction legacyDifference(inventory, previous) {')
const directInventoryMemoSource = memoInventorySource(directInventoryFastSource)
const directInventoryUnchangedMemoSource = memoInventorySource(directInventoryUnchangedSource)


/** Run user source only inside the same bounded interpreter, isolated in a disposable worker. */
async function executeModuleWorker(code: string, context: StreamRenderObject, options: { signal?: AbortSignal; timeoutMs?: number; timing?: (stage: string, duration: number) => void }, optimizeInventory = false, comparisons?: [string, unknown][]): Promise<{ values: Record<string, unknown>; comparisons?: [string, unknown][] }> {
    const started = performance.now()
    const start = code.indexOf('function getDifference(inventory, previous) {')
    const end = code.indexOf('function legacyDifference(inventory, previous) {', start)
    const optimized = optimizeInventory && start >= 0 && end > start
        ? code.slice(0, start) + 'function getDifference(inventory, previous) { return __nativeInventoryDifference(inventory, previous); }\n' + code.slice(end) : code
    const transformed = transpileFormulaJavaScript(optimized)
    const remaining = (options.timeoutMs ?? 10000) - (performance.now() - started)
    if (remaining <= 0) throw new Error('Module execution time limit exceeded')
    const library: string = require('js-interpreter/lib/js-interpreter.js?worker-source')
    const nativeInventory = optimizeInventory ? LEGACY_INVENTORY_FORMULA.replace('var output = sessionChanges(inventoryHistory, inventorySessionBoundary, inventorySessionSettings, inventoryMarkups);', '') : ''
    const source = `${library}
    ${nativeInventory}
    onmessage = function(event) {
        try {
            var Interpreter = typeof JSInterpreter !== 'undefined' ? JSInterpreter : module.exports;
            var context = event.data.context;
            var inputs = event.data.inputs;
            var memo = new Map(event.data.comparisons || []), memoBytes = 0, hits = 0, misses = 0;
            memo.forEach(function(value, key) { memoBytes += key.length + JSON.stringify(value).length; });
            var interpreter = new Interpreter(event.data.code, function(i, global) {
                if (event.data.optimizeInventory) i.setProperty(global, '__nativeInventoryDifference', i.createNativeFunction(function(a, b) {
                    var current = i.pseudoToNative(a), previous = i.pseudoToNative(b), key, difference;
                    if (event.data.useComparisonCache) {
                        key = JSON.stringify([current && current.itemlist, previous && previous.itemlist]);
                        if (memo.has(key)) { hits++; difference = memo.get(key); memo.delete(key); memo.set(key, difference); return i.nativeToPseudo(difference); }
                    }
                    difference = getDifference(current, previous);
                    if (key !== undefined) {
                        misses++;
                        var size = key.length + JSON.stringify(difference).length;
                        if (size <= 8 * 1024 * 1024) {
                            while (memo.size && (memo.size >= 32 || memoBytes + size > 8 * 1024 * 1024)) {
                                var oldest = memo.keys().next().value;
                                memoBytes -= oldest.length + JSON.stringify(memo.get(oldest)).length;
                                memo.delete(oldest);
                            }
                            memo.set(key, difference); memoBytes += size;
                        }
                    }
                    return i.nativeToPseudo(difference);
                }));
                Object.keys(inputs).forEach(function(key) { i.setProperty(global, key, i.nativeToPseudo(inputs[key])); });
            });
            var steps = 0;
            while (interpreter.step()) if (++steps > 50000000) throw new Error('Execution limit exceeded');
            function equal(a, b) {
                if (a === b) return true;
                if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
                var keys = Object.keys(a);
                return keys.length === Object.keys(b).length && keys.every(function(key) { return equal(a[key], b[key]); });
            }
            var values = {};
            Object.entries(interpreter.globalScope.object.properties).forEach(function(entry) {
                var name = entry[0], value = entry[1];
                if (name.startsWith('__') || name === 'self' || name === 'window' || value === undefined || value && value.class === 'Function') return;
                value = interpreter.pseudoToNative(value);
                if (!equal(context[name], value)) values[name] = value;
            });
            postMessage({ value: values, comparisons: event.data.useComparisonCache ? Array.from(memo) : undefined, hits: hits, misses: misses });
        } catch (error) { postMessage({ error: String(error && error.message || error) }); }
    };`
    let url: string
    let worker: Worker
    try {
        url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
        try { worker = new Worker(url) } finally { URL.revokeObjectURL(url) }
    } catch { throw new Error('Formula worker unavailable') }
    return new Promise((resolve, reject) => {
        let settled = false
        const finish = (error?: Error, value?: { values: Record<string, unknown>; comparisons?: [string, unknown][] }) => {
            if (settled) return
            settled = true
            if (timer !== undefined) clearTimeout(timer)
            options.signal?.removeEventListener('abort', abort)
            worker.terminate()
            if (error) reject(error)
            else resolve(value!)
        }
        const abort = () => finish(new DOMException('Stream calculation cancelled', 'AbortError'))
        const timer = Number.isFinite(remaining) ? setTimeout(() => finish(new Error('Module execution time limit exceeded')), remaining) : undefined
        options.signal?.addEventListener('abort', abort, { once: true })
        worker.onmessage = event => {
            if (performance.now() - started >= (options.timeoutMs ?? 10000)) finish(new Error('Module execution time limit exceeded'))
            else if (event.data.error) finish(new Error(event.data.error))
            else {
                for (let i = 0; i < Math.min(event.data.hits || 0, 10000); i++) try { options.timing?.('module.comparison.hit', 0) } catch { /* Optional diagnostics. */ }
                for (let i = 0; i < Math.min(event.data.misses || 0, 10000); i++) try { options.timing?.('module.comparison.miss', 0) } catch { /* Optional diagnostics. */ }
                finish(undefined, { values: Object.fromEntries(Object.entries(event.data.value).filter(([, value]) => value !== undefined)), comparisons: event.data.comparisons })
            }
        }
        worker.onerror = () => finish(new Error('Formula worker unavailable'))
        if (options.signal?.aborted) abort()
        else {
            const dynamicGlobals = /\b(?:this|window|self|globalThis|eval|Function|constructor)\b|\\u(?:[\da-fA-F]{4}|\{)/.test(code)
            const inputs = dynamicGlobals ? context : Object.fromEntries(Object.keys(context).filter(name => name && code.includes(name)).map(name => [name, context[name]]))
            try { worker.postMessage({ code: transformed, context, inputs, optimizeInventory: optimized !== code, useComparisonCache: comparisons !== undefined && optimized !== code, comparisons }) }
            catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
        }
    })
}

const inventoryGlobals = [
    'available', 'error', 'sessionDiff', 'deltaItems', 'deltaNoMarkup', 'deltaWithMarkup', 'huntingDiff',
    'huntingDeltaNoMarkup', 'huntingDeltaWithMarkup', 'updates', 'auctionChanges', 'incomplete',
    '__assign', '__spreadArray', '__inventoryResult', '__nativeInventoryDifference', 'Object', 'Array', 'String', 'Number', 'Math', 'JSON',
    'isNaN', 'isFinite', 'parseInt', 'parseFloat', 'undefined', 'NaN', 'Infinity', 'this', 'window', 'self',
    'globalThis', 'Function', 'eval', 'constructor', '__proto__', 'prototype'
]
const directInventoryInputs = ['inventoryHistory', 'inventorySessionBoundary', 'inventorySessionSettings', 'inventoryMarkups', ...inventoryGlobals]
const directTraderInputs = ['inventoryHistory', 'traderSource', 'traderItemMetadata', 'inventorySourceError', 'traderSourceError']

// These common values are overwritten by the bundled module's exports; they
// are not read by its comparison logic, but must still participate in caching.
const inventoryOptimizationGlobals = inventoryGlobals.filter(name => name !== 'deltaNoMarkup' && name !== 'deltaWithMarkup')

/** Remove only name groups with identical ordered rows in every snapshot. */
function compactBundledInventory(context: StreamRenderObject): StreamRenderObject | undefined {
    const history = context.inventoryHistory
    if (!Array.isArray(history)) return undefined
    const snapshots = history.filter((entry: any) => entry && entry.log === undefined && Array.isArray(entry.itemlist)) as any[]
    if (!snapshots.length) return undefined
    let stable = new Map<string, any[]>()
    for (let index = 0; index < snapshots.length; index++) {
        const rows = snapshots[index].itemlist
        const current = new Map<string, any[]>()
        for (const row of rows) {
            if (!row || typeof row.n !== 'string' || typeof row.q !== 'string' || typeof row.v !== 'string' || typeof row.c !== 'string') return undefined
            const group = current.get(row.n) ?? []
            group.push(row)
            current.set(row.n, group)
        }
        if (index === 0) stable = current
        else for (const [name, old] of stable) {
            const group = current.get(name)
            if (!group || group.length !== old.length || old.some((row, i) =>
                row.q !== group[i].q || row.v !== group[i].v || row.c !== group[i].c)) stable.delete(name)
        }
    }
    if (!stable.size) return context
    return { ...context, inventoryHistory: history.map((entry: any) =>
        entry && entry.log === undefined && Array.isArray(entry.itemlist)
            ? { ...entry, itemlist: entry.itemlist.filter((row: any) => !stable.has(row.n)) } : entry) }
}

/** Encode only ordinary acyclic data without getters, hidden properties, or lossy numbers. */
export function dataSnapshot(value: unknown, forWorker = false): string | undefined {
    try {
        if (typeof structuredClone !== 'function') return undefined
        const pending = [value]
        const seen = new Set<object>()
        while (pending.length) {
            const item = pending.pop()
            if (forWorker && item === undefined) continue
            if (item === null || typeof item === 'string' || typeof item === 'boolean') continue
            if (typeof item === 'number') { if (!Number.isFinite(item) || Object.is(item, -0)) return undefined; continue }
            if (typeof item !== 'object') return undefined
            if (seen.has(item)) { if (forWorker) continue; return undefined }
            seen.add(item)
            const proto = Object.getPrototypeOf(item)
            const array = Array.isArray(item)
            if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return undefined
            if (Object.getOwnPropertySymbols(item).length) return undefined
            for (const name in item) if (!Object.prototype.hasOwnProperty.call(item, name)) return undefined
            const descriptors = Object.getOwnPropertyDescriptors(item)
            const names = Object.keys(descriptors)
            if (array && (names.length !== item.length + 1 || !names.includes('length'))) return undefined
            for (const name of names) {
                if (array && name === 'length') continue
                if (array && (!/^(0|[1-9]\d*)$/.test(name) || Number(name) >= item.length)) return undefined
                const descriptor = descriptors[name]
                if (!descriptor.enumerable || !('value' in descriptor)) return undefined
                pending.push(descriptor.value)
            }
        }
        // Structured cloning rejects proxies; JSON alone can silently snapshot
        // an object whose values vary between reads.
        return JSON.stringify(structuredClone(value))
    } catch { return undefined }
}

/** Evaluate each module once, isolating failures from unrelated modules. */
export function evaluateSharedModules(modules: SharedFormulaModule[], common: StreamRenderObject): { outputs: StreamRenderObject, errors: Record<string, string> } {
    const outputs: StreamRenderObject = {}
    const errors: Record<string, string> = {}
    const byId = new Map(modules.map(module => [module.id, module]))
    const visiting: string[] = []
    const done = new Set<string>()
    const evaluate = (id: string): void => {
        if (done.has(id)) return
        const module = byId.get(id)
        if (!module) return
        const cycleStart = visiting.indexOf(id)
        if (cycleStart !== -1) {
            const cycle = [...visiting.slice(cycleStart), id].join(' → ')
            for (const member of visiting.slice(cycleStart)) errors[member] = `Cyclic dependencies: ${cycle}`
            return
        }
        if (Object.prototype.hasOwnProperty.call(common, id) || id === 'sharedModuleErrors' || modules.filter(candidate => candidate.id === id).length > 1) {
            errors[id] = `Module ID ${id} conflicts with another module or common variable`
            done.add(id)
            return
        }
        visiting.push(id)
        for (const dependency of module.dependencies) {
            const dep = byId.get(dependency)
            if (!dep) errors[id] = `Module ${module.name} (${id}) requires missing module ${dependency}`
            else {
                evaluate(dependency)
                if (errors[dependency] && !errors[id]) errors[id] = `Module ${module.name} (${id}) depends on ${dependency}: ${errors[dependency]}`
            }
        }
        if (!errors[id]) {
            try {
                const context = { ...common, ...Object.fromEntries(module.dependencies.map(dep => [dep, outputs[dep]])) }
                const variables = executeFormulaJavaScript(module.source, context, 50000000)
                const values = Object.fromEntries(variables.map(variable => [variable.name, variable.value]))
                // Preserve user-owned modules written before root variables became exports.
                const legacy = values.output
                outputs[id] = legacy && typeof legacy === 'object' && !Array.isArray(legacy) ? legacy : values

            } catch (error) {
                errors[id] = `Module ${module.name} (${id}) failed: ${error instanceof Error ? error.message : String(error)}`
            }
        }
        visiting.pop()
        done.add(id)
    }
    modules.forEach(module => evaluate(module.id))
    return { outputs, errors }
}

/** Evaluate modules without monopolizing the background event loop. */
export async function evaluateSharedModulesAsync(modules: SharedFormulaModule[], common: StreamRenderObject, cache?: SharedFormulaCache, trace?: (event: string, index: number) => void, options: { signal?: AbortSignal; timeoutMs?: number; timing?: (stage: string, duration: number) => void; trustedPlainContext?: boolean; trackedInventoryRevision?: string; trackedHistoryRevision?: string; directEvaluation?: boolean; directCacheSafe?: boolean; yieldBeforeDirect?: () => Promise<void> } = {}): Promise<{ outputs: StreamRenderObject, errors: Record<string, string> }> {
    const outputs: StreamRenderObject = {}
    const errors: Record<string, string> = {}
    const measure = <T>(stage: string, operation: () => T): T => {
        const start = performance.now()
        try { return operation() }
        finally { try { options.timing?.(stage, performance.now() - start) } catch { /* Optional diagnostics. */ } }
    }
    const byId = new Map(modules.map(module => [module.id, module]))
    const directModulesAudited = modules.every(module => module.dependencies.length === 0 && (module.source === DEFAULT_INVENTORY_FORMULA || module.source === DEFAULT_TRADER_INVENTORY_MODULE.source))
    const visiting: string[] = []
    const done = new Set<string>()
    const evaluate = async (id: string): Promise<void> => {
        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
        if (done.has(id)) return
        const module = byId.get(id)
        if (!module) return
        const cycleStart = visiting.indexOf(id)
        if (cycleStart !== -1) {
            const cycle = [...visiting.slice(cycleStart), id].join(' → ')
            for (const member of visiting.slice(cycleStart)) errors[member] = `Cyclic dependencies: ${cycle}`
            return
        }
        if (Object.prototype.hasOwnProperty.call(common, id) || id === 'sharedModuleErrors' || modules.filter(candidate => candidate.id === id).length > 1) {
            errors[id] = `Module ID ${id} conflicts with another module or common variable`
            done.add(id)
            return
        }
        visiting.push(id)
        for (const dependency of module.dependencies) {
            if (!byId.has(dependency)) errors[id] = `Module ${module.name} (${id}) requires missing module ${dependency}`
            else {
                await evaluate(dependency)
                if (errors[dependency] && !errors[id]) errors[id] = `Module ${module.name} (${id}) depends on ${dependency}: ${errors[dependency]}`
            }
        }
        if (!errors[id]) {
            try {
                const context = { ...common, ...Object.fromEntries(module.dependencies.map(dep => [dep, outputs[dep]])) }
                if (options.directEvaluation) {
                    const inventory = options.trustedPlainContext === true && module.dependencies.length === 0 && module.source === DEFAULT_INVENTORY_FORMULA
                    const trader = options.trustedPlainContext === true && module.dependencies.length === 0 && module.source === DEFAULT_TRADER_INVENTORY_MODULE.source &&
                        !['available', 'error', 'auction', 'owned', 'favorites', 'Array', 'Object', 'String', 'Number', 'Math', 'parseFloat', 'isNaN'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                    let directKey: string | undefined
                    try {
                        if (cache && options.directCacheSafe && directModulesAudited && options.trackedInventoryRevision !== undefined && (inventory || trader)) {
                            const values = inventory
                                ? Object.fromEntries(inventoryGlobals.filter(name => Object.prototype.hasOwnProperty.call(context, name)).map(name => [name, context[name]]))
                                : [context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError].map(value => value === undefined ? [false] : [true, value])
                            const snapshot = dataSnapshot(values)
                            if (snapshot !== undefined) directKey = JSON.stringify(['direct', options.trackedInventoryRevision, module.source, snapshot, Intl.Collator().resolvedOptions()])
                        }
                    } catch { /* Recalculate if input tracking cannot be verified. */ }
                    const previous = directKey === undefined ? undefined : cache?.get(id)
                    if (previous?.trackedKey === directKey && directKey !== undefined) {
                        outputs[id] = structuredClone(previous.value)
                        try { options.timing?.('module.direct.cache.hit', 0) } catch { /* Optional diagnostics. */ }
                        visiting.pop(); done.add(id); return
                    }
                    const validated = directKey !== undefined && measure('module.direct.cache.validate', () => {
                        const names = inventory ? directInventoryInputs : directTraderInputs
                        const revision = options.trackedHistoryRevision ?? options.trackedInventoryRevision!
                        const history = context.inventoryHistory
                        const reusable = Array.isArray(history) && validatedInventoryRevisions.get(cache!) === revision
                        if (reusable) {
                            try { options.timing?.('module.direct.cache.history.hit', 0) } catch { /* Optional diagnostics. */ }
                        } else {
                            if (dataSnapshot(history, true) === undefined) return undefined
                            if (Array.isArray(history)) validatedInventoryRevisions.set(cache!, revision)
                        }
                        const relevant = Object.fromEntries(names.filter(name => name !== 'inventoryHistory' && Object.prototype.hasOwnProperty.call(context, name)).map(name => [name, context[name]]))
                        return dataSnapshot(relevant, true)
                    }) !== undefined
                    const profile = options.timing && (inventory || trader) ? {
                        names: inventory ? ['sessionChanges', 'getDifference', 'legacyDifference', '_sortList'] : ['join'],
                        maxSamples: inventory ? { legacyDifference: 32, _sortList: 32 } : undefined,
                        record: (name: string, duration: number) => options.timing?.(`module.${inventory ? 'inventory' : 'trader'}.function.${name}${inventory && (name === 'legacyDifference' || name === '_sortList') ? '.sample' : ''}`, duration),
                    } : undefined
                    if (inventory || trader) {
                        await (options.yieldBeforeDirect ?? yieldToPendingEvents)()
                        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                    }
                    let nativeTrader: unknown
                    if (trader && validated) try {
                        nativeTrader = measure('module.trader.native', () => calculateBundledTrader(context.inventoryHistory, context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError))
                    } catch { /* Preserve direct evaluation for inputs the native path cannot handle. */ }
                    if (nativeTrader !== undefined) outputs[id] = nativeTrader as StreamRenderObject
                    else {
                        let directContext = context
                        if (inventory && validated && cache && !inventoryOptimizationGlobals.some(name => Object.prototype.hasOwnProperty.call(context, name))) {
                            const revision = options.trackedHistoryRevision ?? options.trackedInventoryRevision!
                            const previous = compactedInventory.get(cache)
                            if (previous?.revision === revision) {
                                directContext = { ...context, inventoryHistory: previous.history }
                                try { options.timing?.('module.direct.inventory.compact.hit', 0) } catch { /* Optional diagnostics. */ }
                            } else {
                                const compacted = measure('module.direct.inventory.compact', () => compactBundledInventory(context))
                                if (compacted) {
                                    directContext = { ...compacted }
                                    compactedInventory.set(cache, { revision, history: compacted.inventoryHistory })
                                }
                            }
                        }
                        const unchangedStacks = inventory && !Object.prototype.hasOwnProperty.call(context, 'Object')
                        let source = inventory ? unchangedStacks ? directInventoryUnchangedSource : directInventoryFastSource : module.source
                        let cleanup = () => {}
                        if (inventory && validated && cache && directContext !== context && !Object.prototype.hasOwnProperty.call(directContext, '__flowMemoDifference')) {
                            const revision = options.trackedHistoryRevision ?? options.trackedInventoryRevision!
                            const locale = JSON.stringify(Intl.Collator().resolvedOptions())
                            let memo = directComparisons.get(cache)
                            if (!memo || memo.revision !== revision || memo.locale !== locale) {
                                memo = { revision, locale, entries: new WeakMap(), count: 0, bytes: 0 }
                                directComparisons.set(cache, memo)
                            }
                            const comparisons = memo
                            // Snapshot pairs are stable within a tracked revision. Copy
                            // rows on both sides because session processing annotates them.
                            Object.defineProperty(directContext, '__flowMemoDifference', { configurable: true, value: (current: unknown, previous: unknown, calculate: (a: unknown, b: unknown) => unknown) => {
                                if (!current || !previous || typeof current !== 'object' || typeof previous !== 'object') return calculate(current, previous)
                                let pair = comparisons.entries.get(current)
                                if (pair?.has(previous)) {
                                    try { options.timing?.('module.direct.inventory.comparison.hit', 0) } catch { /* Optional diagnostics. */ }
                                    const saved = pair.get(previous) as Record<string, unknown>[] | null
                                    return saved === null ? null : saved.map(row => ({ ...row }))
                                }
                                const result = calculate(current, previous)
                                if (comparisons.count < 64 && (result === null || Array.isArray(result) && result.every(row => row && typeof row === 'object' && Object.values(row).every(value => value === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof value))))) try {
                                    const snapshot = dataSnapshot(result, true)
                                    if (snapshot !== undefined && comparisons.bytes + snapshot.length <= 8 * 1024 * 1024) {
                                        if (!pair) { pair = new WeakMap(); comparisons.entries.set(current, pair) }
                                        pair.set(previous, result === null ? null : (result as Record<string, unknown>[]).map(row => ({ ...row }))); comparisons.count++; comparisons.bytes += snapshot.length
                                    }
                                } catch { /* Uncacheable comparisons are recalculated. */ }
                                return result
                            } })
                            cleanup = () => { delete directContext.__flowMemoDifference }
                            source = unchangedStacks ? directInventoryUnchangedMemoSource : directInventoryMemoSource
                        }
                        let values: Record<string, any>
                        try { values = Object.fromEntries(measure('module.direct', () => executeDirectJavaScript(source, directContext, false, profile)).map(variable => [variable.name, variable.value])) }
                        finally { cleanup() }
                        const legacy = values.output
                        outputs[id] = legacy && typeof legacy === 'object' && !Array.isArray(legacy) ? legacy : values
                    }
                    if (validated && cache && directKey !== undefined && dataSnapshot(outputs[id], true) !== undefined) {
                        try { cache.set(id, { key: 'direct', value: structuredClone(outputs[id]), trackedKey: directKey }) } catch { cache.delete(id) }
                    } else cache?.delete(id)
                    visiting.pop(); done.add(id); return
                }
                const traderDefault = options.trustedPlainContext === true && module.dependencies.length === 0 && module.source === DEFAULT_TRADER_INVENTORY_MODULE.source &&
                    !['available', 'error', 'auction', 'owned', 'favorites', 'Array', 'Object', 'String', 'Number', 'Math', 'parseFloat', 'isNaN'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                if (traderDefault) {
                    const trackedInputs = [context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError].map(value => value === undefined ? [false] : [true, value])
                    const trackedSnapshot = options.trackedInventoryRevision !== undefined && cache ? dataSnapshot(trackedInputs) : undefined
                    let traderTrackedKey: string | undefined
                    try { if (trackedSnapshot !== undefined) traderTrackedKey = JSON.stringify(['trader-tracked', options.trackedInventoryRevision, module.source, trackedSnapshot, Intl.Collator().resolvedOptions()]) } catch { /* Fall back to full validation. */ }
                    const trackedTrader = traderTrackedKey === undefined ? undefined : cache?.get(id)
                    if (trackedTrader && trackedTrader.trackedKey === traderTrackedKey) {
                        outputs[id] = structuredClone(trackedTrader.value)
                        try { options.timing?.('module.trader.tracked-hit', 0) } catch { /* Optional diagnostics. */ }
                        visiting.pop(); done.add(id); return
                    }
                    if (measure('module.trader.validate', () => dataSnapshot(context, true)) !== undefined) {
                    try {
                        const input = (value: unknown) => value === undefined ? [false] : [true, value]
                        const inputs = [context.inventoryHistory, context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError].map(input)
                        // The cache key must distinguish missing properties from
                        // explicitly undefined values in returned auction rows.
                        const snapshot = cache ? measure('module.trader.inputs', () => dataSnapshot(inputs)) : undefined
                        const key = snapshot === undefined ? undefined : JSON.stringify(['trader', module.source, snapshot, Intl.Collator().resolvedOptions()])
                        const cached = key === undefined ? undefined : cache?.get(id)
                        if (cached && cached.key === key) {
                            outputs[id] = structuredClone(cached.value)
                            if (traderTrackedKey !== undefined) cached.trackedKey = traderTrackedKey
                            try { options.timing?.('module.trader.cache.hit', 0) } catch { /* Optional diagnostics. */ }
                            visiting.pop(); done.add(id); return
                        }
                        const value = measure('module.trader.native', () => calculateBundledTrader(context.inventoryHistory, context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError))
                        const saved = dataSnapshot(value, true)
                        if (saved !== undefined) {
                            outputs[id] = structuredClone(value) as StreamRenderObject
                            if (cache && key !== undefined) cache.set(id, { key, value: structuredClone(value), ...(traderTrackedKey !== undefined ? { trackedKey: traderTrackedKey } : {}) })
                            else cache?.delete(id)
                            visiting.pop(); done.add(id); return
                        }
                    } catch { /* Malformed inputs or unsafe values use the interpreter. */ }
                    }
                }
                const defaultFormula = !!cache && options.trustedPlainContext === true && module.dependencies.length === 0 && hasSameProgram(module.source, DEFAULT_INVENTORY_FORMULA)
                const globals = defaultFormula ? Object.fromEntries(inventoryGlobals.filter(name => Object.prototype.hasOwnProperty.call(context, name)).map(name => [name, context[name]])) : undefined
                let trackedKey: string | undefined
                if (defaultFormula && options.trackedInventoryRevision !== undefined) {
                    try {
                        const globalsSnapshot = dataSnapshot(globals)
                        if (globalsSnapshot !== undefined) trackedKey = JSON.stringify([options.trackedInventoryRevision, module.source, globalsSnapshot, Intl.Collator().resolvedOptions()])
                    } catch { /* Unverifiable inputs use the normal validation path. */ }
                }
                const tracked = trackedKey === undefined ? undefined : cache?.get(id)
                if (tracked && tracked.trackedKey === trackedKey) {
                    outputs[id] = measure('module.cache.load', () => JSON.parse(tracked.value))
                    try { options.timing?.('module.cache.tracked-hit', 0) } catch { /* Optional diagnostics. */ }
                    visiting.pop()
                    done.add(id)
                    return
                }
                const customSnapshot = cache && !defaultFormula && hasCacheableFormulaSyntax(module.source) ? measure('module.cache.custom-check', () => dataSnapshot(context)) : undefined
                let inventorySnapshot: string | undefined
                if (cache && defaultFormula) {
                    try {
                        const locale = JSON.stringify(Intl.Collator().resolvedOptions())
                        // Dynamic-global loading converts the entire context. Only skip
                        // that work when conversion cannot invoke getters or host code.
                        const input = (value: unknown) => value === undefined ? [false] : [true, value]
                        if (measure('module.cache.context-check', () => dataSnapshot(context, true)) !== undefined) {
                            // The bundled comparison skips log entries but uses their indexes.
                            // Keep each position while excluding fields it never reads.
                            const history = Array.isArray(context.inventoryHistory)
                                ? context.inventoryHistory.map((entry: any) => entry && entry.log !== undefined ? [false] : [true, entry])
                                : context.inventoryHistory
                            inventorySnapshot = measure('module.cache.input-check', () => dataSnapshot([
                                input(history), input(context.inventorySessionBoundary),
                                input(context.inventorySessionSettings), input(context.inventoryMarkups), globals, locale
                            ]))
                            if (inventorySnapshot === undefined) try { options.timing?.('module.cache.inputs', 0) } catch { /* Optional diagnostics. */ }
                        } else try { options.timing?.('module.cache.context', 0) } catch { /* Optional diagnostics. */ }
                    } catch { /* Skip caching if locale is unavailable. */ }
                }
                const key = measure('module.cache.key', () => cache && defaultFormula && inventorySnapshot !== undefined
                    ? JSON.stringify(['default', inventorySnapshot])
                    : customSnapshot === undefined ? undefined : JSON.stringify(['custom', module.source, module.dependencies, customSnapshot]))
                const cached = key === undefined ? undefined : cache?.get(id)
                if (defaultFormula) {
                    try { options.timing?.(key === undefined ? 'module.cache.unavailable' : cached?.key === key ? 'module.cache.hit' : 'module.cache.miss', 0) } catch { /* Optional diagnostics. */ }
                }
                if (cached && cached.key === key) {
                    outputs[id] = measure('module.cache.load', () => JSON.parse(cached.value))
                    if (trackedKey !== undefined && inventorySnapshot !== undefined) cached.trackedKey = trackedKey
                    visiting.pop()
                    done.add(id)
                    return
                }
                const index = modules.indexOf(module)
                try { trace?.('start', index) } catch { /* Optional diagnostics. */ }
                let values: Record<string, any>
                let nextComparisons: ComparisonCache | undefined
                const workerEligible = () => options.trustedPlainContext === true && typeof Worker !== 'undefined' &&
                    typeof URL.createObjectURL === 'function' && dataSnapshot(context, true) !== undefined
                try {
                    const nativeStarted = performance.now()
                    const native = await tryEvaluateNativeModule(module.source, context, { signal: options.signal, timeoutMs: options.timeoutMs })
                    try { options.timing?.(native === undefined ? 'module.native.fallback' : 'module.native.execute', performance.now() - nativeStarted) } catch { /* Optional diagnostics. */ }
                    if (native !== undefined) {
                        values = Object.fromEntries(native.map(variable => [variable.name, variable.value]))
                    } else if (workerEligible()) {
                        const compacted = module.source === DEFAULT_INVENTORY_FORMULA &&
                            !inventoryOptimizationGlobals.some(name => Object.prototype.hasOwnProperty.call(context, name))
                            ? compactBundledInventory(context) : undefined
                        const optimizeInventory = compacted !== undefined
                        const workerContext = compacted ?? context
                        let locale: string | undefined
                        if (optimizeInventory && key !== undefined && inventorySnapshot !== undefined) {
                            try { locale = JSON.stringify(Intl.Collator().resolvedOptions()) } catch { /* Disable comparison reuse without a stable locale. */ }
                        }
                        const savedComparisons = cache && locale !== undefined ? comparisonCaches.get(cache)?.get(id) : undefined
                        const prior = savedComparisons?.source === module.source && savedComparisons.locale === locale
                            ? savedComparisons.entries : []
                        try {
                            const result = await executeModuleWorker(module.source, workerContext, options, optimizeInventory, locale === undefined ? undefined : prior)
                            values = result.values
                            if (locale !== undefined && result.comparisons) nextComparisons = { source: module.source, locale, entries: result.comparisons }
                        }
                        catch (error) {
                            if (!(error instanceof Error) || error.message !== 'Formula worker unavailable') throw error
                            const variables = await executeFormulaJavaScriptAsync(module.source, context, 50000000, options)
                            values = Object.fromEntries(variables.map(variable => [variable.name, variable.value]))
                        }
                    } else {
                        const variables = await executeFormulaJavaScriptAsync(module.source, context, 50000000, options)
                        values = Object.fromEntries(variables.map(variable => [variable.name, variable.value]))
                    }
                }
                finally { try { trace?.('complete', index) } catch { /* Optional diagnostics. */ } }
                const legacy = values.output
                outputs[id] = legacy && typeof legacy === 'object' && !Array.isArray(legacy) ? legacy : values
                const saved = cache && key !== undefined ? dataSnapshot(outputs[id]) : undefined
                if (defaultFormula && key !== undefined && saved === undefined) {
                    try { options.timing?.('module.cache.output-unavailable', 0) } catch { /* Optional diagnostics. */ }
                }
                if (cache && nextComparisons) {
                    let comparisons = comparisonCaches.get(cache)
                    if (!comparisons) { comparisons = new Map(); comparisonCaches.set(cache, comparisons) }
                    if (!comparisons.has(id) && comparisons.size >= 4) comparisons.delete(comparisons.keys().next().value!)
                    comparisons.set(id, nextComparisons)
                }
                if (cache && key !== undefined && saved !== undefined) cache.set(id, { key, value: saved, ...(inventorySnapshot !== undefined && trackedKey !== undefined ? { trackedKey } : {}) })
                else cache?.delete(id)
            } catch (error) {
                if (options.signal?.aborted) throw error
                try { options.timing?.('module.error', 0) } catch { /* Optional diagnostics. */ }
                errors[id] = `Module ${module.name} (${id}) failed: ${error instanceof Error ? error.message : String(error)}`
            }
        }
        visiting.pop()
        done.add(id)
    }
    for (const [index, module] of modules.entries()) {
        const started = performance.now()
        try { await evaluate(module.id) }
        finally { try { options.timing?.(`module.${index}.total`, performance.now() - started) } catch { /* Optional diagnostics. */ } }
    }
    return { outputs, errors }
}
