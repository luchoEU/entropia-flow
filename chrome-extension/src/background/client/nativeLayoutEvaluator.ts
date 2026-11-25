import * as Babel from '@babel/standalone'
import type { StreamStateVariable } from '../../stream/data'
import { overviewJavaScriptUsage } from '../../stream/layoutJavaScriptUsage'
import huntingLayout from '../../view/application/helpers/layout/hunt.entropiaflow.layout.json'
import globalsLayout from '../../view/application/helpers/layout/globals.entropiaflow.layout.json'
import skillsLayout from '../../view/application/helpers/layout/skills.entropiaflow.layout.json'
import lootLayout from '../../view/application/helpers/layout/loot.entropiaflow.layout.json'
import hunterItemsLayout from '../../view/application/helpers/layout/hunter-items.entropiaflow.layout.json'
import traderAuctionLayout from '../../view/application/helpers/layout/trader-auction.entropiaflow.layout.json'
import traderOwnedLayout from '../../view/application/helpers/layout/trader-owned-items.entropiaflow.layout.json'
import inventoryLayout from '../../view/application/helpers/layout/inventory.entropiaflow.layout.json'
import variablesLayout from '../../view/application/helpers/layout/variables.entropiaflow.layout.json'
import refinedLayout from '../../view/application/helpers/layout/refined.entropiaflow.layout.json'
import historyLayout from '../../view/application/helpers/layout/collector-history.entropiaflow.layout.json'
import crafterLayout from '../../view/application/helpers/layout/crafter-blueprints.entropiaflow.layout.json'
import { STANDARD_CHOOSER_FORMULA } from '../../stream/chooserTemplate'

type NativeOptions = { signal?: AbortSignal; timeoutMs?: number }
const auditedBuiltinLayouts = [huntingLayout.formulaJavaScript, globalsLayout.formulaJavaScript, skillsLayout.formulaJavaScript, lootLayout.formulaJavaScript, hunterItemsLayout.formulaJavaScript, traderAuctionLayout.formulaJavaScript, traderOwnedLayout.formulaJavaScript, inventoryLayout.formulaJavaScript, variablesLayout.formulaJavaScript, refinedLayout.formulaJavaScript]
// These formulas preserve the tracked input objects, but are not necessarily
// eligible for the separate native layout evaluator below.
const cacheSafeBuiltinLayouts = [STANDARD_CHOOSER_FORMULA, historyLayout.formulaJavaScript, crafterLayout.formulaJavaScript]
export function isAuditedDirectLayout(code?: string): boolean { return !code?.trim() || auditedBuiltinLayouts.includes(code) || cacheSafeBuiltinLayouts.includes(code) }
// Only names produced by the owned standalone sources and audited modules are
// accepted here. Unknown roots and dynamic access may expose inventory aliases.
const inventoryPreservingRoots = new Set(['Date', 'Number', 'isFinite', 'parseFloat', 'inventoryChanges', 'inventorySessionSettings', 'inventoryTime', 'damageInflicted', 'killsStats', 'loot', 'lootStats', 'targetDodgedAttack', 'targetEvadedAttack'])
const inventoryPreservingCache = new Map<string, boolean>()
export function isInventoryPreservingCustomLayout(code?: string): boolean {
    if (!code?.trim()) return true
    const cached = inventoryPreservingCache.get(code)
    if (cached !== undefined) return cached
    if (/\b(?:constructor|prototype|__proto__)\b|\\u(?:[\da-fA-F]{4}|\{)/.test(code)) return false
    const usage = overviewJavaScriptUsage(code)
    if (usage.uncertain || ![...usage.names].every(name => inventoryPreservingRoots.has(name.split('.')[0]))) return false
    // Computed access on a local alias is not covered by the free-variable
    // analysis. Reject it as well: it could recover a constructor or global.
    let dynamicAccess = false
    // This generated cleanup loop only tests and deletes properties; it never
    // retrieves a value that could be used to reach a constructor.
    const checkedCode = code.replace(/for\s*\(\s*var\s+__layoutKey\s+in\s+__layoutValues\s*\)\s*\{\s*if\s*\(\s*typeof\s+__layoutValues\s*\[\s*__layoutKey\s*\]\s*===\s*['"]undefined['"]\s*\)\s*delete\s+__layoutValues\s*\[\s*__layoutKey\s*\]\s*;\s*\}/g, '')
    try {
        Babel.transform(checkedCode, { code: false, parserOpts: { allowReturnOutsideFunction: true }, plugins: [() => ({ visitor: {
            MemberExpression(path: any) {
                const property = path.node.property
                if (path.node.computed && property.type !== 'StringLiteral' && property.type !== 'NumericLiteral') dynamicAccess = true
            },
        } })] })
    } catch { return false }
    if (inventoryPreservingCache.size >= 32) inventoryPreservingCache.clear()
    inventoryPreservingCache.set(code, !dynamicAccess)
    return !dynamicAccess
}
const modulePrograms = new Map<string, { wrapped: string; names: string[] } | null>()

/** Only straight-line declarations can satisfy the interpreter's step limit without instrumentation. */
export function prepareNativeModule(code: string, context: Record<string, any>): string | undefined {
    const previous = modulePrograms.get(code)
    if (previous !== undefined) return previous && !previous.names.some(name => Object.prototype.hasOwnProperty.call(context, name)) ? previous.wrapped : undefined
    const remember = (value: { wrapped: string; names: string[] } | null) => {
        if (modulePrograms.size >= 32) modulePrograms.clear()
        modulePrograms.set(code, value)
        return value
    }
    try {
        const ast = Babel.transform(code, { ast: true, code: false }).ast as any
        const body = ast?.program?.body
        if (!Array.isArray(body) || body.length === 0) { remember(null); return undefined }
        const names: string[] = []
        const allowed = new Set(['Identifier', 'NumericLiteral', 'StringLiteral', 'BooleanLiteral', 'NullLiteral', 'BinaryExpression', 'LogicalExpression', 'UnaryExpression', 'ConditionalExpression', 'MemberExpression', 'ArrayExpression', 'ObjectExpression', 'ObjectProperty'])
        const pending: any[] = []
        for (const statement of body) {
            if (statement.type !== 'VariableDeclaration') { remember(null); return undefined }
            for (const declaration of statement.declarations) {
                if (declaration.id.type !== 'Identifier') { remember(null); return undefined }
                names.push(declaration.id.name)
                if (declaration.init) pending.push(declaration.init)
            }
        }
        let count = 0
        while (pending.length) {
            const node = pending.pop()
            if (!node || typeof node !== 'object') continue
            if (Array.isArray(node)) { pending.push(...node); continue }
            if (typeof node.type === 'string' && (!allowed.has(node.type) || ++count > 256)) { remember(null); return undefined }
            if (node.type === 'UnaryExpression' && node.operator === 'delete') { remember(null); return undefined }
            for (const [key, value] of Object.entries(node)) if (!['loc', 'start', 'end', 'extra'].includes(key) && value && typeof value === 'object') pending.push(value)
        }
        const result = remember({ names, wrapped: `${code}\nreturn {${names.map(name => `${JSON.stringify(name)}: ${name}`).join(',')}};` })!
        return names.some(name => Object.prototype.hasOwnProperty.call(context, name)) ? undefined : result.wrapped
    } catch { remember(null); return undefined }
}

export async function tryEvaluateNativeModule(code: string, context: Record<string, any>, options: NativeOptions = {}): Promise<StreamStateVariable[] | undefined> {
    if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
    if (typeof document === 'undefined' || !document.body || typeof Worker === 'undefined' || typeof structuredClone !== 'function') return undefined
    const wrapped = prepareNativeModule(code, context)
    if (!wrapped) return undefined
    const result = await tryEvaluateNativeLayout(wrapped, context, options)
    return result?.filter(variable => variable.value !== undefined && typeof variable.value !== 'function' && !variable.name.startsWith('__') && variable.name !== 'self' && variable.name !== 'window')
}
const intrinsicNames = new Set(['undefined', 'NaN', 'Infinity', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Math', 'JSON', 'Date', 'RegExp', 'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError', 'parseInt', 'parseFloat', 'isFinite', 'isNaN', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent'])
const builtinOptionalInputs = new Map<string, Set<string>>([
    [huntingLayout.formulaJavaScript, new Set(['inventorySettings', 'huntingFixedDPP', 'huntingDPPEditing', 'huntingDPPDraft', 'huntingAutomaticDPP', 'huntingDPPSnapshot'])],
    [globalsLayout.formulaJavaScript, new Set(['gameLogEvents', 'accountStatus', 'pinnedName', 'viewMode'])],
    [skillsLayout.formulaJavaScript, new Set(['gameLogSummary', 'sortKey', 'sortOrder', 'precision', 'percentPrecision'])],
    [lootLayout.formulaJavaScript, new Set(['gameLogSummary', 'lootMode', 'lootView'])],
    [hunterItemsLayout.formulaJavaScript, new Set(['hunterItems', 'inventorySettings', 'inventorySessionSettings', 'hunterExpanded', 'hunterTree', 'hunterMu', 'hunterFilter', 'hunterSort', 'hunterAscending', 'hunterEditName', 'hunterEditUnit', 'hunterEditValue', 'hunterLootedClosed', 'hunterDecayedClosed', 'hunterExcludedClosed'])],
    [traderAuctionLayout.formulaJavaScript, new Set(['traderInventory', 'traderExpanded', 'traderFavorites', 'traderFilter', 'traderSort', 'traderAscending'])],
    [inventoryLayout.formulaJavaScript, new Set(['currentInventory', 'inventorySearch', 'inventorySort'])],
    [variablesLayout.formulaJavaScript, new Set(['variablesCatalog', 'streamVariables', 'streamVariableMetadata', 'variablesSearch', 'variablesSort', 'variablesExpanded', 'variablesWidthSource', 'variablesWidthName', 'variablesWidthValue', 'variablesWidthSchema', 'variablesWidthDescription'])],
    [refinedLayout.formulaJavaScript, new Set(['inventorySettings', 'refinedForceNexus', 'refinedVibrantSweat', 'refinedDilutedSweat', 'refinedSweetstuff', 'refinedFruit', 'refinedMind', 'refinedLight', 'refinedNutrio', 'refinedValueMind', 'refinedValueLight', 'refinedValueNutrio', 'refinedMaterial', 'streamActionError'])],
])

function ordinaryData(value: unknown, seen = new Set<object>()): boolean {
    if (value === null || value === undefined || ['string', 'number', 'boolean'].includes(typeof value)) return true
    if (typeof value !== 'object') return false
    const object = value as object
    if (seen.has(object)) return true
    seen.add(object)
    const prototype = Object.getPrototypeOf(object)
    if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) return false
    if (Object.getOwnPropertySymbols(object).length) return false
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(object))) {
        if (name === '__proto__' || !('value' in descriptor)) return false
        if (!ordinaryData(descriptor.value, seen)) return false
    }
    return true
}

const eligibleSources = new Map<string, Set<string> | null>()

// Only explicit-return layouts without ambient or dynamically resolved globals
// can be passed as function parameters without changing global binding semantics.
function eligibleRoots(code: string): Set<string> | null {
    if (eligibleSources.has(code)) return eligibleSources.get(code)!
    const remember = (result: Set<string> | null) => {
        if (eligibleSources.size >= 32) eligibleSources.clear()
        eligibleSources.set(code, result)
        return result
    }
    const usage = overviewJavaScriptUsage(code)
    // These audited sources use computed properties for data indexing only.
    const indexedBuiltin = auditedBuiltinLayouts.includes(code)
    if (usage.uncertain && !indexedBuiltin) return remember(null)
    let unsafe = false
    let returned = false
    try {
        Babel.transform(code, { code: false, parserOpts: { allowReturnOutsideFunction: true }, plugins: [() => ({ visitor: {
            ReturnStatement(path: any) { if (!path.getFunctionParent()) returned = true },
            ThisExpression() { unsafe = true },
            ReferencedIdentifier(path: any) {
                if (['window', 'self', 'globalThis', 'eval', 'Function', 'constructor', 'fetch', 'WebSocket', 'XMLHttpRequest', 'indexedDB', 'importScripts', 'postMessage', 'Worker', 'SharedWorker', 'navigator', 'location'].includes(path.node.name) && !path.scope.hasBinding(path.node.name, true)) unsafe = true
            },
            MemberExpression(path: any) {
                const prop = path.node.property
                const name = path.node.computed ? prop?.value : prop?.name
                if (['constructor', 'prototype', '__proto__'].includes(name)) unsafe = true
                if (path.node.object?.type === 'Identifier' && path.node.object.name === 'Object' && ['getPrototypeOf', 'setPrototypeOf', 'getOwnPropertyDescriptor', 'getOwnPropertyDescriptors', 'getOwnPropertyNames', 'getOwnPropertySymbols', 'defineProperty', 'defineProperties', 'create'].includes(name)) unsafe = true
                if (path.node.computed && !['StringLiteral', 'NumericLiteral'].includes(prop?.type) && !indexedBuiltin) unsafe = true
            },
            ObjectProperty(path: any) { if (['constructor', 'prototype', '__proto__'].includes(path.node.key?.name ?? path.node.key?.value)) unsafe = true },
            Import() { unsafe = true },
        } })] })
    } catch { return remember(null) }
    if (unsafe || !returned) return remember(null)
    return remember(new Set([...usage.names].map(name => name.split('.')[0])))
}

export function nativeLayoutInputs(code: string, context: Record<string, any>): Record<string, any> | undefined {
    const roots = eligibleRoots(code)
    if (!roots) return undefined
    const optional = builtinOptionalInputs.get(code)
    const inputs: Record<string, any> = {}
    for (const root of roots) {
        if (Object.prototype.hasOwnProperty.call(context, root) || intrinsicNames.has(root)) continue
        if (!optional?.has(root)) return undefined
        inputs[root] = undefined
    }
    for (const name of Object.keys(context)) {
        if (!roots.has(name)) continue
        if (!/^[A-Za-z_$][\w$]*$/.test(name)) return undefined
        try {
            const value = context[name]
            if (!ordinaryData(value)) return undefined
            inputs[name] = value
        } catch { return undefined }
    }
    return inputs
}

// The worker is created inside an opaque-origin sandboxed iframe, not by the
// application. Its inherited CSP denies network and external script loads.
const workerSource = `
(function () {
const send = self.postMessage.bind(self);
let allowed = false;
async function probe() {
  if (self.origin !== 'null' || typeof fetch !== 'function') return false;
  let networkBlocked = false, storageBlocked = false, scriptBlocked = false;
  try { await fetch('data:text/plain,probe'); } catch (_) { networkBlocked = true; }
  try {
    if (typeof indexedDB === 'undefined') storageBlocked = true;
    else await new Promise(resolve => { const r = indexedDB.open('flow-sandbox-probe'); r.onerror = () => { storageBlocked = true; resolve(); }; r.onsuccess = () => { r.result.close(); resolve(); }; });
  } catch (_) { storageBlocked = true; }
  try { importScripts('data:text/javascript,self.__flowProbe=1'); } catch (_) { scriptBlocked = true; }
  return networkBlocked && storageBlocked && scriptBlocked;
}
probe().then(value => { allowed = value; send({ type: 'ready', allowed }); }, () => send({ type: 'ready', allowed: false }));
self.onmessage = function(event) {
  if (!allowed || !event.data || event.data.type !== 'run') return;
  let fn;
  try { fn = new Function(...Object.keys(event.data.inputs), event.data.code); }
  catch (_) { send({ type: 'unavailable' }); return; }
  try {
    const inputs = event.data.inputs;
    const value = fn(...Object.values(inputs));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Layout JavaScript must return an object of template variables.');
    try { send({ type: 'result', value: Object.entries(value).map(([name, value]) => ({ name, value })) }); }
    catch (_) { send({ type: 'unavailable' }); }
  } catch (error) { send({ type: 'error', message: String(error && error.message || error) }); }
};
})();`

const iframeHtml = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'"><script>
let worker;
try {
  const url = URL.createObjectURL(new Blob([${JSON.stringify(workerSource)}], {type:'text/javascript'}));
  worker = new Worker(url); URL.revokeObjectURL(url);
  worker.onmessage = event => parent.postMessage(event.data, '*');
  worker.onerror = () => parent.postMessage({type:'unavailable'}, '*');
} catch (_) { parent.postMessage({type:'unavailable'}, '*'); }
addEventListener('message', event => {
  if (event.source !== parent || !event.data) return;
  if (event.data.type === 'stop') { if (worker) worker.terminate(); return; }
  if (event.data.type === 'run' && worker) worker.postMessage(event.data);
});
</script>`

let nativeUnavailableUntil = 0

/** Returns undefined when the restricted native path is not available. */
export async function tryEvaluateNativeLayout(code: string, context: Record<string, any>, options: NativeOptions = {}): Promise<StreamStateVariable[] | undefined> {
    if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
    if (Date.now() < nativeUnavailableUntil) return undefined
    if (typeof document === 'undefined' || !document.body || typeof Worker === 'undefined' || typeof structuredClone !== 'function') return undefined
    const inputs = nativeLayoutInputs(code, context)
    if (!inputs) return undefined
    let cloned: Record<string, any>
    try {
        // The interpreter converts each root independently; preserve that isolation.
        cloned = Object.fromEntries(Object.entries(inputs).map(([key, value]) => [key, structuredClone(value)]))
    } catch { return undefined }
    return new Promise((resolve, reject) => {
        const frame = document.createElement('iframe')
        frame.hidden = true
        frame.setAttribute('sandbox', 'allow-scripts')
        frame.srcdoc = iframeHtml
        let ready = false
        let settled = false
        let timer: ReturnType<typeof setTimeout>
        const finish = (value?: StreamStateVariable[], error?: Error) => {
            if (settled) return
            settled = true
            // Do not repeatedly pay startup timeouts when CSP or the sandbox is unavailable.
            if (!ready && !error) nativeUnavailableUntil = Date.now() + 30000
            clearTimeout(timer)
            window.removeEventListener('message', receive)
            options.signal?.removeEventListener('abort', abort)
            try { frame.contentWindow?.postMessage({ type: 'stop' }, '*') } catch { /* Frame may already be gone. */ }
            // Give the sandbox event loop time to terminate its worker before
            // removing the document that owns it, including after cancellation.
            setTimeout(() => frame.remove(), 50)
            if (error) reject(error); else resolve(value)
        }
        const abort = () => finish(undefined, new DOMException('Stream calculation cancelled', 'AbortError'))
        const receive = (event: MessageEvent) => {
            if (event.source !== frame.contentWindow || !event.data || typeof event.data !== 'object') return
            if (event.data.type === 'unavailable') return finish()
            if (event.data.type === 'ready' && !ready) {
                if (event.data.allowed !== true) return finish()
                ready = true
                clearTimeout(timer)
                if (Number.isFinite(options.timeoutMs ?? 10000)) timer = setTimeout(() => finish(undefined, new Error('Layout execution time limit exceeded')), options.timeoutMs ?? 10000)
                try { frame.contentWindow?.postMessage({ type: 'run', code, inputs: cloned }, '*') } catch { finish() }
            } else if (ready && event.data.type === 'result' && Array.isArray(event.data.value)) finish(event.data.value)
            else if (ready && event.data.type === 'error') finish(undefined, new Error(String(event.data.message)))
        }
        window.addEventListener('message', receive)
        options.signal?.addEventListener('abort', abort, { once: true })
        timer = setTimeout(() => finish(), Math.min(options.timeoutMs ?? 10000, 3000))
        try { document.body.appendChild(frame) } catch { finish() }
        if (options.signal?.aborted) abort()
    })
}
