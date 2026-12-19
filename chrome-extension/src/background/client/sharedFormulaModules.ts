import { SharedFormulaModule, StreamRenderObject } from '../../stream/data'
import { executeFormulaJavaScript, executeFormulaJavaScriptAsync, executeDirectJavaScript, hasCacheableFormulaSyntax, hasSameProgram, transpileFormulaJavaScript, withoutComments } from './formulaJavaScript'
import { tryEvaluateNativeModule } from './nativeLayoutEvaluator'
import { DEFAULT_INVENTORY_FORMULA, LEGACY_INVENTORY_FORMULA } from '../../stream/defaultInventoryFormula'
import { calculateBundledTrader, DEFAULT_TRADER_INVENTORY_MODULE } from '../../stream/defaultTraderInventoryModule'
import { replayBundledGameLogEvents, calculateBundledLayoutNavigation, isBundledLayoutNavigationInput, DEFAULT_CRAFTER_STATUS_MODULE, DEFAULT_HUNTER_ITEMS_MODULE, DEFAULT_LAYOUT_NAVIGATION_MODULE, DEFAULT_LAYOUT_VERSIONS_MODULE, DEFAULT_OVERLAY_APPEARANCE_MODULE, DEFAULT_VARIABLES_CATALOG_MODULE, DEFAULT_ACCOUNT_STATUS_MODULE, DEFAULT_CURRENT_INVENTORY_MODULE, DEFAULT_GAME_LOG_EVENTS_MODULE, DEFAULT_INVENTORY_SETTINGS_MODULE } from '../../stream/defaultFormulaModules'
import { commonVariableRows } from '../../stream/data'
import { replayBundledGameLogStats, DEFAULT_GAME_LOG_STATS_MODULE } from '../../stream/defaultGameLogStatsModule'
import { replayBundledGameLogSummary, DEFAULT_GAME_LOG_SUMMARY_MODULE } from '../../stream/defaultGameLogSummaryModule'
import { overviewJavaScriptUsage } from '../../stream/layoutJavaScriptUsage'
import { gameLogStatsKeys } from './gameLogData'
import { layoutVersionDiff } from '../../stream/layoutVersionDiff'
import variablesLayout from '../../view/application/helpers/layout/variables.entropiaflow.layout.json'
import { isTrustedGameLogSource } from './gameLogVariablesBuilder'

type ComparisonCache = { source: string; locale: string; entries: [string, unknown][] }
export type SharedFormulaCache = Map<string, { key: string, value: any, trackedKey?: string }>
const comparisonCaches = new WeakMap<SharedFormulaCache, Map<string, ComparisonCache>>()
// These caches are used only for audited sources with trusted, tracked inventory.
const validatedInventoryRevisions = new WeakMap<SharedFormulaCache, string>()
const compactedInventory = new WeakMap<SharedFormulaCache, { revision: string, history: StreamRenderObject[string] }>()
type DirectComparisonCache = { revision: string, locale: string, owned: boolean, entries: WeakMap<object, WeakMap<object, unknown>>, count: number, bytes: number }
const directComparisons = new WeakMap<SharedFormulaCache, DirectComparisonCache>()
const compactOriginalItems = new WeakMap<object, object>()
function yieldToPendingEvents(): Promise<void> {
    if (typeof MessageChannel === 'undefined') return new Promise(resolve => setTimeout(resolve, 0))
    return new Promise(resolve => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve() }
        channel.port2.postMessage(null)
    })
}
async function runNativeReplay<T>(replay: Generator<void, T, unknown>, signal?: AbortSignal): Promise<T> {
    while (true) {
        if (signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
        const result = replay.next()
        if (result.done) return result.value
        await yieldToPendingEvents()
    }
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
    'available', 'error', 'sessionDiff', 'deltaItems', 'delta', 'deltaBackColor', 'deltaWord', 'deltaNoMarkup', 'deltaWithMarkup', 'huntingDiff',
    'huntingDeltaNoMarkup', 'huntingDeltaWithMarkup', 'updates', 'auctionChanges', 'incomplete', 'inventorySourceError', '__sourceHasInventory', 'streamSourceMode',
    '__assign', '__spreadArray', '__inventoryResult', '__inventoryMarkups', '__nativeInventoryDifference', 'Object', 'Array', 'String', 'Number', 'Math', 'JSON',
    'isNaN', 'isFinite', 'parseInt', 'parseFloat', 'undefined', 'NaN', 'Infinity', 'this', 'window', 'self',
    'globalThis', 'Function', 'eval', 'constructor', '__proto__', 'prototype'
]
const directInventoryInputs = ['inventoryHistory', 'inventorySessionBoundary', 'inventorySessionSettings', 'inventorySettings', ...inventoryGlobals]
const directTraderInputs = ['inventoryHistory', 'traderSource', 'traderItemMetadata', 'inventorySourceError', 'traderSourceError', 'streamSourceMode', 'traderSourceAttempted']

// These common values are overwritten by the bundled module's exports; they
// are not read by its comparison logic, but must still participate in caching.
const inventoryOptimizationGlobals = inventoryGlobals.filter(name => name !== 'deltaNoMarkup' && name !== 'deltaWithMarkup' && name !== 'streamSourceMode')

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
    return { ...context, inventoryHistory: history.map((entry: any) => {
        if (!entry || entry.log !== undefined || !Array.isArray(entry.itemlist)) return entry
        const compacted = { ...entry, itemlist: entry.itemlist.filter((row: any) => !stable.has(row.n)) }
        compactOriginalItems.set(compacted, entry.itemlist)
        return compacted
    }) }
}

/** Encode only ordinary acyclic data without getters, hidden properties, or lossy numbers. */
export function dataSnapshot(value: unknown, forWorker = false, timing?: (phase: string, duration: number) => void): string | undefined {
    const start = timing ? performance.now() : 0
    let recorded = false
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
        const validated = timing ? performance.now() : 0
        const cloned = structuredClone(value)
        const cloneFinished = timing ? performance.now() : 0
        const result = JSON.stringify(cloned)
        if (timing) try {
            const serialized = performance.now()
            recorded = true
            timing('validation', validated - start)
            timing('clone', cloneFinished - validated)
            timing('serialization', serialized - cloneFinished)
        } catch { /* Optional diagnostics cannot affect snapshot eligibility. */ }
        return result
    } catch { return undefined }
    finally { if (timing && !recorded) try { timing('rejected', performance.now() - start) } catch { /* Optional diagnostics. */ } }
}

export const legacyDerivedBindings: Record<string, { module: string; key: string }> = {
    crafterSourceError: { module: 'crafterStatus', key: 'sourceError' },
    raw: { module: 'gameLogEvents', key: 'recentLines' },
    variableRows: { module: 'variablesCatalog', key: 'rows' }, streamVariables: { module: 'variablesCatalog', key: 'values' }, streamVariableMetadata: { module: 'variablesCatalog', key: 'metadata' },
    hunterItemsOutput: { module: 'hunterItems', key: 'selectedOutput' }, hunterItemsError: { module: 'hunterItems', key: 'selectedError' },
    inventorySourceError: { module: 'inventoryChanges', key: 'inventorySourceError' }, traderSourceError: { module: 'traderInventory', key: 'sourceError' },
    traderAuction: { module: 'traderInventory', key: 'legacyAuction' }, traderAuctionError: { module: 'traderInventory', key: 'legacyAuctionError' },
    layoutNavigation: { module: 'layoutNavigation', key: '__self' },
    backDark: { module: 'overlayAppearance', key: 'backDark' }, logoUrl: { module: 'overlayAppearance', key: 'logoUrl' },
    delta: { module: 'inventoryChanges', key: 'delta' }, deltaNoMarkup: { module: 'inventoryChanges', key: 'deltaNoMarkup' }, deltaWithMarkup: { module: 'inventoryChanges', key: 'deltaWithMarkup' }, deltaBackColor: { module: 'inventoryChanges', key: 'deltaBackColor' }, deltaWord: { module: 'inventoryChanges', key: 'deltaWord' },
    inventoryTime: { module: 'currentInventory', key: 'snapshotTime' }, items: { module: 'currentInventory', key: 'itemRows' }, inventoryAvatarName: { module: 'currentInventory', key: 'snapshotAvatar' },
    inventoryMarkups: { module: 'inventorySettings', key: 'markupSettings' }, message: { module: 'accountStatus', key: 'statusMessage' }, avatar: { module: 'accountStatus', key: 'accountAvatar' },
    loot: { module: 'gameLogSummary', key: 'lootTotals' }, kills: { module: 'gameLogSummary', key: 'killGroups' },
    team: { module: 'gameLogSummary', key: 'teamSummary' }, tier: { module: 'gameLogSummary', key: 'tierLevels' }, skill: { module: 'gameLogSummary', key: 'skillGains' },
    global: { module: 'gameLogEvents', key: 'globalEvents' }, trade: { module: 'gameLogEvents', key: 'tradeEvents' }, event: { module: 'gameLogEvents', key: 'systemEvents' }, enhancerBroken: { module: 'gameLogEvents', key: 'brokenEnhancers' },
}
for (const name of gameLogStatsKeys) legacyDerivedBindings[name] = { module: 'gameLogStats', key: name }

function neededLegacyInputs(module: SharedFormulaModule, common: StreamRenderObject): Array<[string, { module: string; key: string }]> {
    const untouched = [DEFAULT_TRADER_INVENTORY_MODULE.source, DEFAULT_ACCOUNT_STATUS_MODULE.source, DEFAULT_CURRENT_INVENTORY_MODULE.source, DEFAULT_INVENTORY_SETTINGS_MODULE.source, DEFAULT_GAME_LOG_EVENTS_MODULE.source, DEFAULT_GAME_LOG_STATS_MODULE.source, DEFAULT_GAME_LOG_SUMMARY_MODULE.source, DEFAULT_LAYOUT_NAVIGATION_MODULE.source, DEFAULT_OVERLAY_APPEARANCE_MODULE.source, DEFAULT_LAYOUT_VERSIONS_MODULE.source, DEFAULT_HUNTER_ITEMS_MODULE.source, DEFAULT_VARIABLES_CATALOG_MODULE.source, DEFAULT_CRAFTER_STATUS_MODULE.source]
    if (untouched.includes(module.source)) return []
    const roots = module.source === DEFAULT_INVENTORY_FORMULA ? new Set<string>() : new Set([...overviewJavaScriptUsage(module.source).names].map(name => name.split('.')[0]))
    const bindings: Array<[string, { module: string; key: string }]> = Object.entries(legacyDerivedBindings)
    if (Object.prototype.hasOwnProperty.call(common, 'layoutVersionSource')) bindings.push(['layoutVersionData', { module: 'layoutVersions', key: '__self' }])
    return bindings.filter(([name, binding]) => {
        if (!roots.has(name) || binding.module === module.id || Object.prototype.hasOwnProperty.call(common, name) || module.dependencies.includes(name)) return false
        if (binding.module === 'layoutVersions') return true
        if (binding.module === 'hunterItems') return true
        if (binding.module === 'crafterStatus') return Object.prototype.hasOwnProperty.call(common, 'crafterSourceAttempted')
        if (binding.module === 'variablesCatalog') return Object.prototype.hasOwnProperty.call(common, 'streamSourceRecords')
        if (binding.module === 'traderInventory') return Object.prototype.hasOwnProperty.call(common, 'inventoryHistory')
        if (binding.module === 'overlayAppearance') return Object.prototype.hasOwnProperty.call(common, 'overlayBackgroundType')
        if (binding.module === 'layoutNavigation') return Object.prototype.hasOwnProperty.call(common, 'layoutSources')
        if (binding.module.startsWith('gameLog')) return !!common.gameLogSource
        if (binding.module === 'inventorySettings') return Object.prototype.hasOwnProperty.call(common, 'traderItemMetadata')
        if (binding.module === 'currentInventory' || binding.module === 'inventoryChanges') return Object.prototype.hasOwnProperty.call(common, 'inventoryHistory')
        return Object.prototype.hasOwnProperty.call(common, 'accountStatusSource')
    })
}

function optionalTraderInventoryError(module: SharedFormulaModule, name: string): boolean {
    return module.id === 'traderInventory' && name === 'inventorySourceError' && module.source.includes("typeof inventorySourceError === 'string' && inventorySourceError ?")
}

/** Compatibility values must not let user code mutate another module's output. */
export function cloneLegacyValue(value: any, seen = new WeakMap<object, any>()): any {
    if (value === undefined || value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value
    if (typeof value !== 'object') throw new Error('Compatibility value is not plain data')
    if (seen.has(value)) return seen.get(value)
    const array = Array.isArray(value), prototype = Object.getPrototypeOf(value)
    if (array ? !Array.isArray(prototype) : prototype !== null && Object.getPrototypeOf(prototype) !== null) throw new Error('Compatibility value is not plain data')
    if (Object.getOwnPropertySymbols(value).length) throw new Error('Compatibility value is not plain data')
    for (const key in value) if (!Object.prototype.hasOwnProperty.call(value, key)) throw new Error('Compatibility value is not plain data')
    const descriptors = Object.getOwnPropertyDescriptors(value)
    if (array && Object.keys(descriptors).length !== value.length + 1) throw new Error('Compatibility value is not plain data')
    const result: any = array ? [] : Object.create(prototype === null ? null : Object.prototype)
    seen.set(value, result)
    for (const [key, descriptor] of Object.entries(descriptors)) {
        if (array && key === 'length') continue
        if (!descriptor.enumerable || !('value' in descriptor)) throw new Error('Compatibility value is not plain data')
        Object.defineProperty(result, key, { value: cloneLegacyValue(descriptor.value, seen), enumerable: true, configurable: true, writable: true })
    }
    return result
}

/** Keep saved definitions isolated from direct user code and other evaluations. */
export function isolateLayoutSourceContext<T extends StreamRenderObject>(context: T, source: string, trustedAudited = false): T {
    const audited = trustedAudited && (source === DEFAULT_INVENTORY_FORMULA || source === DEFAULT_LAYOUT_VERSIONS_MODULE.source)
    const code = withoutComments(source)
    const dynamic = !audited && /\b(?:globalThis|window|self|this|arguments|eval|Function|constructor)\b/.test(code)
    const layout = Object.prototype.hasOwnProperty.call(context, 'layoutSources') && (dynamic || /\blayoutSources\b/.test(code))
    const records = Object.prototype.hasOwnProperty.call(context, 'streamSourceRecords') && source !== DEFAULT_VARIABLES_CATALOG_MODULE.source && (dynamic || /\bstreamSourceRecords\b/.test(code))
    const catalog = Object.prototype.hasOwnProperty.call(context, 'variablesCatalog') && source !== variablesLayout.formulaJavaScript && (dynamic || /\bvariablesCatalog\b/.test(code))
    const log = Object.prototype.hasOwnProperty.call(context, 'gameLogSource') && ![DEFAULT_GAME_LOG_EVENTS_MODULE.source, DEFAULT_GAME_LOG_STATS_MODULE.source, DEFAULT_GAME_LOG_SUMMARY_MODULE.source].includes(source) && (dynamic || /\bgameLogSource\b/.test(code))
    const raw = Object.prototype.hasOwnProperty.call(context, 'raw') && (dynamic || /\braw\b/.test(code))
    if (!layout && !records && !catalog && !log && !raw) return context
    return { ...context, ...(layout ? { layoutSources: cloneLegacyValue(context.layoutSources) } : {}), ...(records ? { streamSourceRecords: cloneLegacyValue(context.streamSourceRecords) } : {}), ...(catalog ? { variablesCatalog: cloneLegacyValue(context.variablesCatalog) } : {}), ...(log ? { gameLogSource: cloneLegacyValue(context.gameLogSource) } : {}), ...(raw ? { raw: cloneLegacyValue(context.raw) } : {}) }
}

export function legacyOutputValue(name: string, binding: { module: string; key: string }, outputs: StreamRenderObject, layoutProjection = false): any {
    const output: any = outputs[binding.module]
    if (!output) return undefined
    const unavailableSource = layoutProjection
        ? (binding.module === 'gameLogEvents' && output.sourceAvailable === false) || (binding.module === 'gameLogSummary' && output.summarySourceAvailable === false) || (binding.module === 'gameLogStats' && output.statsSourceAvailable === false)
        : output.sourceAvailable === false || output.summarySourceAvailable === false || output.statsSourceAvailable === false
    if (unavailableSource || (binding.module === 'inventoryChanges' && output.available === false && name !== 'inventorySourceError') || (binding.module === 'currentInventory' && output.inventoryAvailable === false && name !== 'inventoryAvatarName')) return undefined
    const value = binding.key === '__self' ? output : binding.module === 'gameLogStats' ? output.statistics?.[binding.key] : output[binding.key]
    if (value === undefined || ((name === 'inventorySourceError' || name === 'traderSourceError' || name === 'crafterSourceError') && value === '')) return undefined
    if (layoutProjection && ((name === 'traderAuction' && !value) || (['traderAuctionError', 'inventorySourceError', 'traderSourceError', 'crafterSourceError'].includes(name) && typeof value !== 'string'))) return undefined
    if (binding.module === 'inventoryChanges' && (name === 'deltaNoMarkup' || name === 'deltaWithMarkup')) return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : undefined
    return value
}

function legacyContext(bindings: Array<[string, { module: string; key: string }]>, outputs: StreamRenderObject): StreamRenderObject {
    const result: StreamRenderObject = {}
    for (const [name, binding] of bindings) {
        const value = legacyOutputValue(name, binding, outputs)
        if (value !== undefined) result[name] = cloneLegacyValue(value)
    }
    return result
}

/** Supply only the selected module's isolated result and execution error. */
function hunterModuleContext(id: string, outputs: StreamRenderObject, errors: Record<string, string>): StreamRenderObject {
    const selected: Record<string, any> = Object.create(null), failures: Record<string, string> = Object.create(null)
    if (id === 'hunterItems') failures[id] = 'Hunter items cannot select itself as its inventory module.'
    else if (errors[id]) failures[id] = errors[id]
    else if (Object.prototype.hasOwnProperty.call(outputs, id)) {
        try { selected[id] = cloneLegacyValue(outputs[id]) } catch { failures[id] = `Hunter module ${id} returned data that cannot be safely shared.` }
    }
    return { sharedModuleOutputs: selected, sharedModuleErrors: failures }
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
        const hunterId = typeof common.hunterInventoryModuleId === 'string' && common.hunterInventoryModuleId ? common.hunterInventoryModuleId : 'inventoryChanges'
        if (id === 'hunterItems' && hunterId !== id && byId.has(hunterId) && !visiting.includes(hunterId)) evaluate(hunterId)
        const legacyBindings = neededLegacyInputs(module, common)
        for (const [name, binding] of legacyBindings) {
            if (optionalTraderInventoryError(module, name) && visiting.includes(binding.module)) continue
            if (!byId.has(binding.module)) { if (!optionalTraderInventoryError(module, name)) errors[id] ??= `Module ${module.name} (${id}) needs ${binding.module} for legacy ${name}. Add the module and migrate the reference.`; continue }
            evaluate(binding.module)
            if (errors[binding.module] && !optionalTraderInventoryError(module, name)) errors[id] ??= `Module ${module.name} (${id}) needs ${binding.module} for legacy ${name}: ${errors[binding.module]}`
        }
        if (!errors[id]) {
            try {
                const hunterContext = id === 'hunterItems' ? hunterModuleContext(hunterId, outputs, errors) : {}
                const context = isolateLayoutSourceContext({ ...common, ...hunterContext, ...legacyContext(legacyBindings, outputs), ...Object.fromEntries(module.dependencies.map(dep => { const value = outputs[dep]; if (module.source === DEFAULT_INVENTORY_FORMULA && dep === 'inventorySettings') { try { return [dep, cloneLegacyValue(value)] } catch { /* Unusual data uses the normal evaluator. */ } } return [dep, value] })) }, module.source)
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
export function areDirectModulesAudited(modules: SharedFormulaModule[]): boolean {
    return modules.every(module => (module.source === DEFAULT_INVENTORY_FORMULA && module.dependencies.length === 1 && module.dependencies[0] === 'inventorySettings') || (module.dependencies.length === 0 && ( module.source === DEFAULT_TRADER_INVENTORY_MODULE.source || module.source === DEFAULT_ACCOUNT_STATUS_MODULE.source || module.source === DEFAULT_CURRENT_INVENTORY_MODULE.source || module.source === DEFAULT_INVENTORY_SETTINGS_MODULE.source || module.source === DEFAULT_GAME_LOG_EVENTS_MODULE.source || module.source === DEFAULT_GAME_LOG_STATS_MODULE.source || module.source === DEFAULT_GAME_LOG_SUMMARY_MODULE.source || module.source === DEFAULT_LAYOUT_NAVIGATION_MODULE.source || module.source === DEFAULT_OVERLAY_APPEARANCE_MODULE.source || module.source === DEFAULT_LAYOUT_VERSIONS_MODULE.source || module.source === DEFAULT_HUNTER_ITEMS_MODULE.source || module.source === DEFAULT_VARIABLES_CATALOG_MODULE.source || module.source === DEFAULT_CRAFTER_STATUS_MODULE.source)))
}

export async function evaluateSharedModulesAsync(modules: SharedFormulaModule[], common: StreamRenderObject, cache?: SharedFormulaCache, trace?: (event: string, index: number) => void, options: { signal?: AbortSignal; timeoutMs?: number; timing?: (stage: string, duration: number) => void; trustedPlainContext?: boolean; trackedInventoryRevision?: string; trackedHistoryRevision?: string; directEvaluation?: boolean; directCacheSafe?: boolean; verifiedOwnedHistory?: boolean | (() => boolean); inventoryOwnershipCurrent?: () => boolean; yieldBeforeDirect?: () => Promise<void>; yieldBeforeFingerprint?: () => Promise<void>; yieldBetweenModules?: () => Promise<void>; requestedModuleIds?: ReadonlySet<string> } = {}): Promise<{ outputs: StreamRenderObject, errors: Record<string, string> }> {
    const outputs: StreamRenderObject = {}
    const errors: Record<string, string> = {}
    const measure = <T>(stage: string, operation: () => T): T => {
        const start = performance.now()
        try { return operation() }
        finally { try { options.timing?.(stage, performance.now() - start) } catch { /* Optional diagnostics. */ } }
    }
    const byId = new Map(modules.map(module => [module.id, module]))
    const directModulesAudited = areDirectModulesAudited(modules)
    const ownershipCurrent = () => { try { return options.inventoryOwnershipCurrent?.() !== false } catch { return false } }
    const directCacheSafe = () => options.directCacheSafe === true && ownershipCurrent()
    const verifiedOwnedHistory = () => {
        try { return (typeof options.verifiedOwnedHistory === 'function' ? options.verifiedOwnedHistory() : options.verifiedOwnedHistory) === true && ownershipCurrent() } catch { return false }
    }
    const validatedLogSources = new WeakMap<object, boolean>()
    const validateLogSource = (value: object, stage: string): boolean => {
        const reusable = options.directEvaluation && options.trustedPlainContext && directCacheSafe() && directModulesAudited
        const cached = reusable ? validatedLogSources.get(value) : undefined
        if (cached !== undefined) return cached
        const valid = measure(stage, () => dataSnapshot(value, true)) !== undefined
        if (reusable) validatedLogSources.set(value, valid)
        return valid
    }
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
        const hunterId = typeof common.hunterInventoryModuleId === 'string' && common.hunterInventoryModuleId ? common.hunterInventoryModuleId : 'inventoryChanges'
        if (id === 'hunterItems' && hunterId !== id && byId.has(hunterId) && !visiting.includes(hunterId)) await evaluate(hunterId)
        const legacyBindings = neededLegacyInputs(module, common)
        for (const [name, binding] of legacyBindings) {
            if (optionalTraderInventoryError(module, name) && visiting.includes(binding.module)) continue
            if (!byId.has(binding.module)) { if (!optionalTraderInventoryError(module, name)) errors[id] ??= `Module ${module.name} (${id}) needs ${binding.module} for legacy ${name}. Add the module and migrate the reference.`; continue }
            await evaluate(binding.module)
            if (errors[binding.module] && !optionalTraderInventoryError(module, name)) errors[id] ??= `Module ${module.name} (${id}) needs ${binding.module} for legacy ${name}: ${errors[binding.module]}`
        }
        if (!errors[id]) {
            try {
                const hunterContext = id === 'hunterItems' ? hunterModuleContext(hunterId, outputs, errors) : {}
                const context = isolateLayoutSourceContext({ ...common, ...hunterContext, ...legacyContext(legacyBindings, outputs), ...Object.fromEntries(module.dependencies.map(dep => { const value = outputs[dep]; if (module.source === DEFAULT_INVENTORY_FORMULA && dep === 'inventorySettings') { try { return [dep, cloneLegacyValue(value)] } catch { /* Unusual data uses the normal evaluator. */ } } return [dep, value] })) }, module.source, options.trustedPlainContext === true && directModulesAudited && directCacheSafe() && verifiedOwnedHistory())
                const catalogSource: any = context.streamSourceRecords
                const catalogDefault = module.dependencies.length === 0 && module.source === DEFAULT_VARIABLES_CATALOG_MODULE.source && catalogSource && typeof catalogSource === 'object' && catalogSource.values && catalogSource.metadata && !['Object', 'JSON', 'available', 'values', 'metadata', 'rows'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                if (catalogDefault && measure('module.variables-catalog.validate', () => dataSnapshot(catalogSource, true)) !== undefined) {
                    try {
                        const isolated = structuredClone(catalogSource)
                        outputs[id] = measure('module.variables-catalog.native', () => ({ available: true, values: isolated.values, metadata: isolated.metadata, rows: commonVariableRows(isolated.values) })) as unknown as StreamRenderObject
                        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                        visiting.pop(); done.add(id); return
                    } catch (error) { if (options.signal?.aborted) throw error }
                }
                const versionSource: any = context.layoutVersionSource
                const versionDefault = module.dependencies.length === 0 && module.source === DEFAULT_LAYOUT_VERSIONS_MODULE.source && versionSource && typeof versionSource === 'object' && typeof versionSource.target === 'string' && versionSource.target && !versionSource.error && (!versionSource.history || Array.isArray(versionSource.history.undo) && Array.isArray(versionSource.history.redo)) && !['Array', 'Object', 'JSON', 'Math', 'output'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                if (versionDefault && measure('module.layout-versions.validate', () => dataSnapshot(versionSource, true)) !== undefined) {
                    try {
                        const isolated = structuredClone(versionSource)
                        outputs[id] = measure('module.layout-versions.native', () => layoutVersionDiff(isolated.layout, isolated.history, isolated.first, isolated.second, isolated.cloned)) as unknown as StreamRenderObject
                        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                        visiting.pop(); done.add(id); return
                    } catch (error) { if (options.signal?.aborted) throw error }
                }
                const eventDefault = module.dependencies.length === 0 && module.source === DEFAULT_GAME_LOG_EVENTS_MODULE.source &&
                    context.gameLogSource !== null && typeof context.gameLogSource === 'object' &&
                    !['Array', 'Math', 'sourceAvailable', 'globalEvents', 'tradeEvents', 'systemEvents', 'brokenEnhancers', 'recentLines'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                const trustedLog = isTrustedGameLogSource(context.gameLogSource)
                if (eventDefault && (trustedLog || validateLogSource(context.gameLogSource as object, 'module.game-log.validate'))) {
                    try {
                        const started = performance.now()
                        const value = await runNativeReplay(replayBundledGameLogEvents(trustedLog ? context.gameLogSource : structuredClone(context.gameLogSource)), options.signal)
                        try { options.timing?.('module.game-log.native', performance.now() - started) } catch { /* Optional diagnostics. */ }
                        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                        outputs[id] = (trustedLog ? structuredClone(value) : value) as unknown as StreamRenderObject
                        visiting.pop(); done.add(id); return
                    } catch (error) {
                        if (options.signal?.aborted) throw error
                        // Unusual source shapes retain the interpreter's behavior.
                    }
                }
                const statsDefault = module.dependencies.length === 0 && module.source === DEFAULT_GAME_LOG_STATS_MODULE.source &&
                    context.gameLogSource !== null && typeof context.gameLogSource === 'object' &&
                    !['Array', 'Object', 'JSON', 'isFinite', 'statistics', 'statsSourceAvailable'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                if (statsDefault && (trustedLog || validateLogSource(context.gameLogSource as object, 'module.game-log-stats.validate'))) {
                    try {
                        const started = performance.now()
                        const value = await runNativeReplay(replayBundledGameLogStats(trustedLog ? context.gameLogSource : structuredClone(context.gameLogSource)), options.signal)
                        try { options.timing?.('module.game-log-stats.native', performance.now() - started) } catch { /* Optional diagnostics. */ }
                        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                        outputs[id] = (trustedLog ? structuredClone(value) : value) as unknown as StreamRenderObject
                        visiting.pop(); done.add(id); return
                    } catch (error) {
                        if (options.signal?.aborted) throw error
                        // Unusual source shapes retain the interpreter's behavior.
                    }
                }
                const summaryDefault = module.dependencies.length === 0 && module.source === DEFAULT_GAME_LOG_SUMMARY_MODULE.source &&
                    context.gameLogSource !== null && typeof context.gameLogSource === 'object' &&
                    !['Array', 'Object', 'JSON', 'lootTotals', 'killGroups', 'teamSummary', 'tierLevels', 'skillGains', 'summarySourceAvailable'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                if (summaryDefault && (trustedLog || validateLogSource(context.gameLogSource as object, 'module.game-log-summary.validate'))) {
                    try {
                        const started = performance.now()
                        const value = await runNativeReplay(replayBundledGameLogSummary(trustedLog ? context.gameLogSource : structuredClone(context.gameLogSource)), options.signal)
                        try { options.timing?.('module.game-log-summary.native', performance.now() - started) } catch { /* Optional diagnostics. */ }
                        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                        outputs[id] = (trustedLog ? structuredClone(value) : value) as unknown as StreamRenderObject
                        visiting.pop(); done.add(id); return
                    } catch (error) {
                        if (options.signal?.aborted) throw error
                    }
                }
                const appearanceDefault = module.dependencies.length === 0 && module.source === DEFAULT_OVERLAY_APPEARANCE_MODULE.source &&
                    !['Array', 'output'].some(name => Object.prototype.hasOwnProperty.call(context, name)) &&
                    (context.overlayBackgroundType == null || typeof context.overlayBackgroundType === 'number') &&
                    (context.img == null || (typeof context.img === 'object' && dataSnapshot(context.img, true) !== undefined));
                if (appearanceDefault) {
                    const dark = [1, 2, 3, 4, 5, 7].includes(context.overlayBackgroundType as number);
                    const images: any = context.img ?? {};
                    outputs[id] = { backDark: dark, logoUrl: (dark ? images.logoWhite : images.logoBlack) || '' };
                    visiting.pop(); done.add(id); return;
                }
                const navigationDefault = module.dependencies.length === 0 && module.source === DEFAULT_LAYOUT_NAVIGATION_MODULE.source &&
                    context.layoutSources !== null && typeof context.layoutSources === 'object' && !context.layoutSourcesError &&
                    !['Array', 'Object', 'JSON', 'Error', 'output'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                if (navigationDefault && measure('module.layout-navigation.validate', () => dataSnapshot(context.layoutSources, true)) !== undefined && isBundledLayoutNavigationInput(context.layoutSources)) {
                    try {
                        const value = measure('module.layout-navigation.native', () => calculateBundledLayoutNavigation(structuredClone(context.layoutSources)))
                        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                        outputs[id] = value as unknown as StreamRenderObject
                        visiting.pop(); done.add(id); return
                    } catch (error) {
                        if (options.signal?.aborted) throw error
                    }
                }
                if (options.directEvaluation) {
                    const inventory = options.trustedPlainContext === true && module.dependencies.length === 1 && module.dependencies[0] === 'inventorySettings' && module.source === DEFAULT_INVENTORY_FORMULA
                    const trader = options.trustedPlainContext === true && module.dependencies.length === 0 && module.source === DEFAULT_TRADER_INVENTORY_MODULE.source &&
                        !['available', 'error', 'auction', 'owned', 'favorites', 'legacyAuction', 'legacyAuctionError', 'sourceError', 'Array', 'Object', 'String', 'Number', 'Math', 'parseFloat', 'isNaN'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                    let directKey: string | undefined
                    let directInputsSnapshot: string | undefined
                    const cacheSafeAtStart = directCacheSafe()
                    const verifiedAtStart = verifiedOwnedHistory()
                    let historyRevision = options.trackedHistoryRevision ?? options.trackedInventoryRevision
                    const cacheInputs = () => !cacheSafeAtStart
                        ? Object.fromEntries((inventory ? directInventoryInputs : directTraderInputs).filter(name => name !== 'inventoryHistory' && Object.prototype.hasOwnProperty.call(context, name)).map(name => [name, context[name]]))
                        : inventory
                        ? Object.fromEntries([...inventoryGlobals, 'inventorySettings', 'inventorySessionSettings', 'inventorySessionBoundary'].filter(name => Object.prototype.hasOwnProperty.call(context, name)).map(name => [name, context[name]]))
                        : [context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError, context.streamSourceMode, context.traderSourceAttempted].map(value => value === undefined ? [false] : [true, value])
                    if (cache && directModulesAudited && options.trackedInventoryRevision !== undefined && !cacheSafeAtStart && (inventory || trader)) {
                        await (options.yieldBeforeFingerprint ?? yieldToPendingEvents)()
                        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
                    }
                    try {
                        if (cache && directModulesAudited && options.trackedInventoryRevision !== undefined && (inventory || trader)) {
                            const snapshot = dataSnapshot(cacheInputs())
                            directInputsSnapshot = snapshot
                            // Unreviewed layouts can mutate tracked inputs without updating
                            // their revision. Fingerprint history before using cached work.
                            const history = cacheSafeAtStart ? '' : measure(inventory ? 'module.direct.inventory.history-fingerprint' : 'module.direct.trader.history-fingerprint', () => dataSnapshot(context.inventoryHistory, false, options.timing ? (phase, duration) => options.timing?.(`module.direct.history.${phase}`, duration) : undefined))
                            if (history !== undefined && snapshot !== undefined) {
                                if (!cacheSafeAtStart) historyRevision = history
                                directKey = JSON.stringify(['direct', options.trackedInventoryRevision, history, module.source, snapshot, Intl.Collator().resolvedOptions()])
                            }
                        }
                    } catch { /* Recalculate if input tracking cannot be verified. */ }
                    const previous = directKey === undefined ? undefined : cache?.get(id)
                    if (previous?.trackedKey === directKey && directKey !== undefined) {
                        outputs[id] = structuredClone(previous.value)
                        try { options.timing?.('module.direct.cache.hit', 0) } catch { /* Optional diagnostics. */ }
                        visiting.pop(); done.add(id); return
                    }
                    let validated = directKey !== undefined && measure('module.direct.cache.validate', () => {
                        const names = inventory ? directInventoryInputs : directTraderInputs
                        const revision = historyRevision!
                        const history = context.inventoryHistory
                        const reusable = Array.isArray(history) && validatedInventoryRevisions.get(cache!) === revision
                        if (reusable) {
                            try { options.timing?.('module.direct.cache.history.hit', 0) } catch { /* Optional diagnostics. */ }
                        } else {
                            if (!(verifiedAtStart && options.trustedPlainContext && cacheSafeAtStart && directModulesAudited && Array.isArray(history)) && measure('module.direct.history-validation', () => dataSnapshot(history, true)) === undefined) return undefined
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
                        // A consumer can obtain mutable history during the yield.
                        // Recalculate without owned optimizations or a cache key.
                        if ((cacheSafeAtStart && !directCacheSafe()) || (verifiedAtStart && !verifiedOwnedHistory())) {
                            validated = false
                            directKey = undefined
                        } else if (directKey !== undefined) {
                            // Inputs can change while events run. Never store a
                            // result under a key captured before that change.
                            try {
                                const history = cacheSafeAtStart ? historyRevision : measure(inventory ? 'module.direct.inventory.history-fingerprint' : 'module.direct.trader.history-fingerprint', () => dataSnapshot(context.inventoryHistory, false, options.timing ? (phase, duration) => options.timing?.(`module.direct.history.${phase}`, duration) : undefined))
                                if (history !== historyRevision || dataSnapshot(cacheInputs()) !== directInputsSnapshot) { validated = false; directKey = undefined }
                            } catch { validated = false; directKey = undefined }
                        }
                    }
                    let nativeTrader: unknown
                    if (trader && validated) try {
                        nativeTrader = measure('module.trader.native', () => calculateBundledTrader(context.inventoryHistory, context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError, context.streamSourceMode, context.traderSourceAttempted))
                    } catch { /* Preserve direct evaluation for inputs the native path cannot handle. */ }
                    if (nativeTrader !== undefined) outputs[id] = nativeTrader as StreamRenderObject
                    else {
                        let directContext = context
                        if (inventory && validated && cache && !inventoryOptimizationGlobals.some(name => Object.prototype.hasOwnProperty.call(context, name))) {
                            const revision = historyRevision!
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
                            const revision = historyRevision!
                            const locale = JSON.stringify(Intl.Collator().resolvedOptions())
                            const owned = verifiedOwnedHistory() && directCacheSafe() && options.trustedPlainContext === true && directModulesAudited
                            let memo = directComparisons.get(cache)
                            if (!memo || memo.locale !== locale || memo.owned !== owned || (!owned && memo.revision !== revision)) {
                                memo = { revision, locale, owned, entries: new WeakMap(), count: 0, bytes: 0 }
                                directComparisons.set(cache, memo)
                            }
                            const comparisons = memo
                            // Owned item lists cannot change in place and survive a
                            // revision. Other inputs are scoped to one revision.
                            // Copy rows because session processing annotates them.
                            Object.defineProperty(directContext, '__flowMemoDifference', { configurable: true, value: (current: unknown, previous: unknown, calculate: (a: unknown, b: unknown) => unknown) => {
                                if (!current || !previous || typeof current !== 'object' || typeof previous !== 'object') return calculate(current, previous)
                                const currentKey = owned ? compactOriginalItems.get(current) ?? current : current
                                const previousKey = owned ? compactOriginalItems.get(previous) ?? previous : previous
                                let pair = comparisons.entries.get(currentKey)
                                if (pair?.has(previousKey)) {
                                    try { options.timing?.('module.direct.inventory.comparison.hit', 0) } catch { /* Optional diagnostics. */ }
                                    const saved = pair.get(previousKey) as Record<string, unknown>[] | null
                                    return saved === null ? null : saved.map(row => ({ ...row }))
                                }
                                const result = calculate(current, previous)
                                if (comparisons.count < 64 && (result === null || Array.isArray(result) && result.every(row => row && typeof row === 'object' && Object.values(row).every(value => value === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof value))))) try {
                                    const snapshot = dataSnapshot(result, true)
                                    if (snapshot !== undefined && comparisons.bytes + snapshot.length <= 8 * 1024 * 1024) {
                                        if (!pair) { pair = new WeakMap(); comparisons.entries.set(currentKey, pair) }
                                        pair.set(previousKey, result === null ? null : (result as Record<string, unknown>[]).map(row => ({ ...row }))); comparisons.count++; comparisons.bytes += snapshot.length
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
                    !['available', 'error', 'auction', 'owned', 'favorites', 'legacyAuction', 'legacyAuctionError', 'sourceError', 'Array', 'Object', 'String', 'Number', 'Math', 'parseFloat', 'isNaN'].some(name => Object.prototype.hasOwnProperty.call(context, name))
                if (traderDefault) {
                    const trackedInputs = [context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError, context.streamSourceMode, context.traderSourceAttempted].map(value => value === undefined ? [false] : [true, value])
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
                        const inputs = [context.inventoryHistory, context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError, context.streamSourceMode, context.traderSourceAttempted].map(input)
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
                        const value = measure('module.trader.native', () => calculateBundledTrader(context.inventoryHistory, context.traderSource, context.traderItemMetadata, context.inventorySourceError, context.traderSourceError, context.streamSourceMode, context.traderSourceAttempted))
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
                const defaultFormula = !!cache && options.trustedPlainContext === true && module.dependencies.length === 1 && module.dependencies[0] === 'inventorySettings' && hasSameProgram(module.source, DEFAULT_INVENTORY_FORMULA)
                const globals = defaultFormula ? Object.fromEntries([...inventoryGlobals, 'inventorySettings'].filter(name => Object.prototype.hasOwnProperty.call(context, name)).map(name => [name, context[name]])) : undefined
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
                const bundledSource = [DEFAULT_INVENTORY_FORMULA, DEFAULT_TRADER_INVENTORY_MODULE.source, DEFAULT_ACCOUNT_STATUS_MODULE.source, DEFAULT_CURRENT_INVENTORY_MODULE.source, DEFAULT_INVENTORY_SETTINGS_MODULE.source, DEFAULT_GAME_LOG_EVENTS_MODULE.source, DEFAULT_GAME_LOG_STATS_MODULE.source, DEFAULT_GAME_LOG_SUMMARY_MODULE.source, DEFAULT_LAYOUT_NAVIGATION_MODULE.source, DEFAULT_OVERLAY_APPEARANCE_MODULE.source, DEFAULT_LAYOUT_VERSIONS_MODULE.source, DEFAULT_HUNTER_ITEMS_MODULE.source, DEFAULT_VARIABLES_CATALOG_MODULE.source, DEFAULT_CRAFTER_STATUS_MODULE.source].includes(module.source)
                const customSnapshot = cache && !defaultFormula && (options.trustedPlainContext === true || !bundledSource) && hasCacheableFormulaSyntax(module.source) ? measure('module.cache.custom-check', () => dataSnapshot(context)) : undefined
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
                                input(context.inventorySessionSettings), globals, locale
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
    let sliceStarted = performance.now()
    for (const [index, module] of modules.entries()) {
        if (options.requestedModuleIds && !options.requestedModuleIds.has(module.id)) continue
        if (options.directEvaluation && performance.now() - sliceStarted >= 16) {
            await (options.yieldBetweenModules ?? yieldToPendingEvents)()
            if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
            sliceStarted = performance.now()
        }
        const started = performance.now()
        try { await evaluate(module.id) }
        finally { try { options.timing?.(`module.${index}.total`, performance.now() - started) } catch { /* Optional diagnostics. */ } }
    }
    return { outputs, errors }
}
