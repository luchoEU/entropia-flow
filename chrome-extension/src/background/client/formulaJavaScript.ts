import Interpreter from 'js-interpreter'
import * as Babel from '@babel/standalone'
import { StreamStateVariable } from '../../stream/data'
import { interpreterLoadContext } from '../../stream/formulaParser'
import { overviewJavaScriptUsage } from '../../stream/layoutJavaScriptUsage'
import globalsLayout from '../../view/application/helpers/layout/globals.entropiaflow.layout.json'
import skillsLayout from '../../view/application/helpers/layout/skills.entropiaflow.layout.json'
import lootLayout from '../../view/application/helpers/layout/loot.entropiaflow.layout.json'

const compiledSources = new Map<string, any>()
const programSignatures = new Map<string, string>()

function deepEqual(a: any, b: any): boolean {
    if (a === b) return true
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every(key => deepEqual(a[key], b[key]))
}

/** Execute layout or shared JavaScript and return its changed, non-function globals. */
function getProgram(code: string): any {
    let program = compiledSources.get(code)
    if (program === undefined) {
        const source = Babel.transform(code, { presets: ['env'] }).code!
        program = (Interpreter as any).prototype.parse_(source, 'code')
        if (compiledSources.size >= 32) compiledSources.clear()
        compiledSources.set(code, program)
    }
    return program
}

export function transpileFormulaJavaScript(code: string): string {
    return Babel.transform(code, { presets: ['env'] }).code!
}

/** Compare syntax while ignoring string-literal spelling; callers must exclude source-text introspection. */
export function hasSameProgram(code: string, reference: string): boolean {
    if (code === reference) return true
    const signature = (source: string): string => {
        const existing = programSignatures.get(source)
        if (existing !== undefined) return existing
        const transformed = Babel.transform(source, { presets: ['env'] }).code!
        const program = (Interpreter as any).prototype.parse_(transformed, 'code')
        const result = JSON.stringify(program, function (key, value) {
            if (key === 'start' || key === 'end' || key === 'loc' || key === 'range') return undefined
            if (key === 'raw' && this?.type === 'Literal' && typeof this.value === 'string') return undefined
            return value
        })
        if (programSignatures.size >= 32) programSignatures.clear()
        programSignatures.set(source, result)
        return result
    }
    try { return signature(code) === signature(reference) } catch { return false }
}

/** Only cache a small, auditable subset with no calls or ambient global access. */
export function hasCacheableFormulaSyntax(code: string): boolean {
    const nodes = new Set(['Program', 'VariableDeclaration', 'VariableDeclarator', 'Identifier', 'Literal', 'ExpressionStatement', 'BlockStatement', 'ForStatement', 'ForInStatement', 'WhileStatement', 'DoWhileStatement', 'IfStatement', 'ConditionalExpression', 'LogicalExpression', 'BinaryExpression', 'UnaryExpression', 'AssignmentExpression', 'UpdateExpression', 'MemberExpression', 'ArrayExpression', 'ObjectExpression', 'Property', 'BreakStatement', 'ContinueStatement', 'EmptyStatement', 'SequenceExpression'])
    const ambient = new Set(['Date', 'Math', 'window', 'self', 'globalThis', 'eval', 'Function', 'constructor', '__proto__', 'prototype', 'setTimeout', 'setInterval'])
    try {
        const pending = [getProgram(code)]
        while (pending.length) {
            const node = pending.pop()
            if (!node || typeof node !== 'object') continue
            if (Array.isArray(node)) { pending.push(...node); continue }
            if (typeof node.type === 'string') {
                if (!nodes.has(node.type) || (node.type === 'Identifier' && ambient.has(node.name)) || (node.type === 'Property' && node.kind !== 'init') || (node.type === 'Literal' && (node.regex || typeof node.value === 'bigint'))) return false
            }
            for (const [key, value] of Object.entries(node)) {
                if (key !== 'loc' && key !== 'start' && key !== 'end' && value && typeof value === 'object') pending.push(value)
            }
        }
        return true
    } catch { return false }
}

const dynamicAccessCache = new Map<string, boolean>()
// These exact bundled sources use computed properties for data access, not to
// discover globals. Modified and imported code retains the conservative fallback.
const indexedBuiltinSources = new Set([globalsLayout.formulaJavaScript, skillsLayout.formulaJavaScript, lootLayout.formulaJavaScript])
function hasDynamicGlobalAccess(code: string): boolean {
    const cached = dynamicAccessCache.get(code)
    if (cached !== undefined) return cached
    let dynamic = /\\u(?:[\da-fA-F]{4}|\{)/.test(code)
    if (!dynamic) try {
        Babel.transform(code, { code: false, parserOpts: { allowReturnOutsideFunction: true }, plugins: [() => ({ visitor: {
            ThisExpression() { dynamic = true },
            ReferencedIdentifier(path: any) { if (['window', 'self', 'globalThis', 'eval', 'Function', 'constructor'].includes(path.node.name)) dynamic = true },
            MemberExpression(path: any) {
                const property = path.node.property
                if ((!path.node.computed && property?.name === 'constructor') || (path.node.computed && property?.value === 'constructor')) dynamic = true
                if (path.node.computed && !['StringLiteral', 'NumericLiteral'].includes(property?.type) && !indexedBuiltinSources.has(code)) dynamic = true
            }
        } })] })
    } catch { dynamic = true }
    if (dynamicAccessCache.size >= 32) dynamicAccessCache.clear()
    dynamicAccessCache.set(code, dynamic)
    return dynamic
}

/** Delay conversion only when doing so cannot reorder accessor or function effects. */
export function isPlainInterpreterContext(context: Record<string, any>): boolean {
    if (typeof structuredClone !== 'function') return false
    const pending: unknown[] = [context], seen = new Set<object>()
    try {
        while (pending.length) {
            const value = pending.pop()
            if (value === null || value === undefined || ['string', 'number', 'boolean'].includes(typeof value)) continue
            if (typeof value !== 'object') return false
            const object = value as object
            if (seen.has(object)) continue
            seen.add(object)
            const array = Array.isArray(object), prototype = Object.getPrototypeOf(object)
            if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) return false
            if (Object.getOwnPropertySymbols(object).length) return false
            for (const name in object) if (!Object.prototype.hasOwnProperty.call(object, name)) return false
            for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(object))) {
                if (array && name === 'length') continue
                if (!descriptor.enumerable || !('value' in descriptor)) return false
                pending.push(descriptor.value)
            }
        }
        structuredClone(context) // Proxies cannot be deferred safely.
        return true
    } catch { return false }
}

/** Make dynamic globals visible without copying their values until they are read. */
function loadLazyInterpreterContext(context: Record<string, any>, interpreter: any, globalObject: any): void {
    const properties = globalObject.properties as Record<string, any>
    const pending = new Set<string>()
    for (const key of Object.keys(context)) {
        // Preserve the interpreter's existing built-in property semantics.
        if (key in properties) interpreter.setProperty(globalObject, key, interpreter.nativeToPseudo(context[key]))
        else {
            interpreter.setProperty(globalObject, key, undefined)
            pending.add(key)
        }
    }
    const materialize = (key: PropertyKey) => {
        if (typeof key !== 'string' || !pending.delete(key)) return
        const value = interpreter.nativeToPseudo(context[key])
        Reflect.set(properties, key, value)
    }
    globalObject.properties = new Proxy(properties, {
        get(target, key, receiver) { materialize(key); return Reflect.get(target, key, receiver) },
        getOwnPropertyDescriptor(target, key) { materialize(key); return Reflect.getOwnPropertyDescriptor(target, key) },
        set(target, key, value) { if (typeof key === 'string') pending.delete(key); return Reflect.set(target, key, value) },
        defineProperty(target, key, descriptor) { if (typeof key === 'string') pending.delete(key); return Reflect.defineProperty(target, key, descriptor) },
        deleteProperty(target, key) { if (typeof key === 'string') pending.delete(key); return Reflect.deleteProperty(target, key) },
    })
}

function createInterpreter(code: string, context: Record<string, any>, initialize?: (interpreter: any, globalObject: any) => void, timing?: (stage: string, duration: number) => void, dependencySource = code, explicitLayout = false, trustedInputs = false): Interpreter {
    const record = (stage: string, duration: number) => { try { timing?.(stage, duration) } catch { /* Optional diagnostics. */ } }
    const prepareStarted = performance.now()
    const program = getProgram(code)
    record('program', performance.now() - prepareStarted)
    // Copying large stream values into every interpreter dominates refresh time.
    // Keep the entire context for code that can access globals dynamically.
    const selectionStarted = performance.now()
    const usage = explicitLayout ? overviewJavaScriptUsage(dependencySource) : undefined
    const dynamicGlobals = !!usage?.uncertain || hasDynamicGlobalAccess(dependencySource)
    const roots = new Set([...(usage?.names ?? [])].map(name => name.split('.')[0]))
    const inputs = dynamicGlobals ? context : Object.fromEntries(
        Object.keys(context).filter(name => usage ? roots.has(name) : name && dependencySource.includes(name)).map(name => [name, context[name]])
    )
    record('selection', performance.now() - selectionStarted)
    const creationStarted = performance.now()
    let callbackTime = 0
    const result = new Interpreter(program, (interpreter: any, globalObject: any) => {
        const callbackStarted = performance.now()
        const copyingStarted = performance.now()
        try {
            if (explicitLayout && dynamicGlobals && trustedInputs && isPlainInterpreterContext(inputs)) loadLazyInterpreterContext(inputs, interpreter, globalObject)
            else interpreterLoadContext(inputs)(interpreter, globalObject)
        }
        finally { record('copy', performance.now() - copyingStarted) }
        try { initialize?.(interpreter, globalObject) }
        finally { callbackTime = performance.now() - callbackStarted }
    })
    record('creation', Math.max(0, performance.now() - creationStarted - callbackTime))
    return result
}

function getExports(interpreter: Interpreter, context: Record<string, any>): StreamStateVariable[] {
    return Object.entries(interpreter.globalScope.object.properties)
        .filter(([name, value]) => !name.startsWith('__') && name !== 'self' && name !== 'window' &&
            value !== undefined && (value as any)?.class !== 'Function')
        .map(([name, value]) => ({ name, value: interpreter.pseudoToNative(value) }))
        .filter(({ name, value }) => !deepEqual(context[name], value))
}

export function executeFormulaJavaScript(code: string, context: Record<string, any>, maxSteps?: number): StreamStateVariable[] {
    const interpreter = createInterpreter(code, context)
    if (maxSteps === undefined) interpreter.run()
    else {
        let steps = 0
        while (interpreter.step()) if (++steps > maxSteps) throw new Error('Execution limit exceeded')
    }
    return getExports(interpreter, context)
}

const layoutReturnModes = new Map<string, boolean>()
const directPrograms = new Map<string, { run: (scope: object) => any; names: string[] }>()
const directProfiledSources = new Map<string, string>()

function profileDirectFunctions(code: string, names: readonly string[]): string {
    const key = JSON.stringify([code, names])
    const cached = directProfiledSources.get(key)
    if (cached !== undefined) return cached
    const { types: t, traverse, generator } = (Babel as any).packages
    const ast = Babel.transform(code, { ast: true, code: false }).ast as any
    traverse.default(ast, { FunctionDeclaration(path: any) {
        const name = path.node.id?.name
        if (!names.includes(name)) return
        const original = path.node.body.body
        path.node.body.body = [t.expressionStatement(t.callExpression(t.identifier('__flowDirectEnter'), [t.stringLiteral(name)])),
            t.tryStatement(t.blockStatement(original), null, t.blockStatement([t.expressionStatement(t.callExpression(t.identifier('__flowDirectExit'), [t.stringLiteral(name)]))]))]
    } })
    const result = generator.default(ast).code
    if (directProfiledSources.size >= 16) directProfiledSources.clear()
    directProfiledSources.set(key, result)
    return result
}

/** Evaluate directly in the client runtime, with no sandbox or execution deadline. */
export function executeDirectJavaScript(code: string, context: Record<string, any>, layout: boolean, profile?: { names: readonly string[]; record: (name: string, duration: number) => void; maxSamples?: Record<string, number> }): StreamStateVariable[] {
    if (profile && !Object.prototype.hasOwnProperty.call(context, '__flowDirectEnter') && !Object.prototype.hasOwnProperty.call(context, '__flowDirectExit')) {
        const stacks = new Map<string, number[]>(), counts = new Map<string, number>()
        Object.defineProperty(context, '__flowDirectEnter', { configurable: true, value: (name: string) => {
            const count = counts.get(name) ?? 0, limit = profile.maxSamples?.[name] ?? Infinity;
            counts.set(name, count + 1);
            const stack = stacks.get(name) ?? []; stack.push(count < limit ? performance.now() : NaN); stacks.set(name, stack)
        } })
        Object.defineProperty(context, '__flowDirectExit', { configurable: true, value: (name: string) => { const start = stacks.get(name)?.pop(); if (start !== undefined && Number.isFinite(start)) try { profile.record(name, performance.now() - start) } catch { /* Optional diagnostics. */ } } })
        try { return executeDirectJavaScript(profileDirectFunctions(code, profile.names), context, layout) }
        finally { delete context.__flowDirectEnter; delete context.__flowDirectExit }
    }
    const explicitReturn = layout && hasLayoutReturn(code)
    const cacheKey = `${explicitReturn ? 'return:' : 'globals:'}${code}`
    let program = directPrograms.get(cacheKey)
    if (!program) {
        const names: string[] = []
        if (!explicitReturn) {
            Babel.transform(code, { code: false, parserOpts: { allowReturnOutsideFunction: true }, plugins: [() => ({ visitor: {
                Program(path: any) { names.push(...Object.keys(path.scope.bindings)) },
                AssignmentExpression(path: any) { const left = path.node.left; if (left?.type === 'Identifier' && !path.scope.hasBinding(left.name, true) && !names.includes(left.name)) names.push(left.name) },
                UpdateExpression(path: any) { const value = path.node.argument; if (value?.type === 'Identifier' && !path.scope.hasBinding(value.name, true) && !names.includes(value.name)) names.push(value.name) },
            } })] })
        }
        const exports = names.map(name => `[${JSON.stringify(name)}, typeof ${name} === 'undefined' ? undefined : ${name}]`).join(',')
        const body = explicitReturn ? code : `${code}\nreturn [${exports}];`
        const run = new Function('scope', `with (scope) { return (function () {\n${body}\n}).call(globalThis); }`) as (scope: object) => any
        program = { run, names }
        if (directPrograms.size >= 32) directPrograms.clear()
        directPrograms.set(cacheKey, program)
    }
    const before = { ...context }
    const scope = new Proxy(context, {
        has: (target, key) => key in target || key in globalThis,
        get: (target, key) => key === Symbol.unscopables ? undefined : key in target ? Reflect.get(target, key) : Reflect.get(globalThis, key),
        set: (target, key, value) => Reflect.set(target, key, value),
    })
    const result = program.run(scope)
    if (explicitReturn) {
        if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Layout JavaScript must return an object of template variables.')
        return Object.entries(result as Record<string, any>).map(([name, value]) => ({ name, value }))
    }
    const values = new Map<string, any>(result)
    for (const name of Object.keys(context)) if (!Object.prototype.hasOwnProperty.call(before, name) || !deepEqual(before[name], context[name])) values.set(name, context[name])
    return [...values].filter(([name, value]) => !name.startsWith('__') && name !== 'window' && name !== 'self' && value !== undefined && typeof value !== 'function' && !deepEqual(before[name], value)).map(([name, value]) => ({ name, value }))
}

const commentFreeSources = new Map<string, string>()
/** The source without its comments, for checks of what the code can reach. Unparseable code is returned as is. */
export function withoutComments(code: string): string {
    if (!code.includes('//') && !code.includes('/*')) return code
    const cached = commentFreeSources.get(code)
    if (cached !== undefined) return cached
    let result = code
    try {
        const ast = Babel.transform(code, { ast: true, code: false, parserOpts: { allowReturnOutsideFunction: true } }).ast as any
        for (const comment of [...ast.comments].sort((a, b) => b.start - a.start)) result = `${result.slice(0, comment.start)} ${result.slice(comment.end)}`
    } catch { result = code }
    if (commentFreeSources.size >= 64) commentFreeSources.clear()
    commentFreeSources.set(code, result)
    return result
}

/** Only a return in the layout body opts in; returns inside helpers remain legacy. */
function hasLayoutReturn(code: string): boolean {
    const cached = layoutReturnModes.get(code)
    if (cached !== undefined) return cached
    const ast = Babel.transform(code, { ast: true, code: false, parserOpts: { allowReturnOutsideFunction: true } }).ast as any
    const pending = [ast?.program]
    const nested = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod'])
    let found = false
    while (pending.length) {
        const node = pending.pop()
        if (!node || typeof node !== 'object') continue
        if (Array.isArray(node)) { pending.push(...node); continue }
        if (nested.has(node.type)) continue
        if (node.type === 'ReturnStatement') { found = true; break }
        for (const [key, value] of Object.entries(node)) if (key !== 'loc' && key !== 'start' && key !== 'end' && value && typeof value === 'object') pending.push(value)
    }
    if (layoutReturnModes.size >= 32) layoutReturnModes.clear()
    layoutReturnModes.set(code, found)
    return found
}

/** Layouts may explicitly return public values; shared modules retain their own export rules. */
const profiledLayouts = new Map<string, string>()
function instrumentLayout(code: string): string {
    const cached = profiledLayouts.get(code)
    if (cached !== undefined) return cached
    const { types: t, traverse, generator } = (Babel as any).packages
    const ast = Babel.transform(code, { ast: true, code: false, parserOpts: { allowReturnOutsideFunction: true } }).ast as any
    let index = 0
    traverse.default(ast, { Function(path: any) {
        const n = index++
        if (!t.isBlockStatement(path.node.body)) path.node.body = t.blockStatement([t.returnStatement(path.node.body)])
        const body = path.node.body.body
        path.node.body.body = [t.expressionStatement(t.callExpression(t.identifier('__flowProfileEnter'), [t.numericLiteral(n)])),
            t.tryStatement(t.blockStatement(body), null, t.blockStatement([t.expressionStatement(t.callExpression(t.identifier('__flowProfileExit'), [t.numericLiteral(n)]))]))]
    } })
    const result = generator.default(ast).code
    if (profiledLayouts.size >= 32) profiledLayouts.clear()
    profiledLayouts.set(code, result)
    return result
}

export function executeLayoutJavaScript(code: string, context: Record<string, any>, maxSteps?: number, timing?: (stage: string, duration: number) => void, profileFunctions = true, trustedInputs = false): StreamStateVariable[] {
    const explicitReturn = hasLayoutReturn(code)
    if (!explicitReturn && !timing) return executeFormulaJavaScript(code, context, maxSteps)
    const stacks = new Map<number, number[]>()
    const source = timing && profileFunctions ? instrumentLayout(code) : code
    const setupStarted = performance.now()
    const program = explicitReturn ? `var __layoutReturn = (function () {\n${source}\n}).call(this);` : source
    const interpreter = createInterpreter(program, context, timing && profileFunctions ? (runtime, scope) => {
        runtime.setProperty(scope, '__flowProfileEnter', runtime.createNativeFunction((id: number) => { const stack = stacks.get(id) ?? []; stack.push(performance.now()); stacks.set(id, stack) }))
        runtime.setProperty(scope, '__flowProfileExit', runtime.createNativeFunction((id: number) => { const start = stacks.get(id)?.pop(); if (start !== undefined) try { timing(`function.${id}`, performance.now() - start) } catch { /* Optional diagnostics. */ } }))
    } : undefined, timing, code, explicitReturn, trustedInputs)
    try { timing?.('setup', performance.now() - setupStarted) } catch { /* Optional diagnostics. */ }
    const executionStarted = performance.now()
    if (maxSteps === undefined) interpreter.run()
    else { let steps = 0; while (interpreter.step()) if (++steps > maxSteps) throw new Error('Execution limit exceeded') }
    try { timing?.('execute', performance.now() - executionStarted) } catch { /* Optional diagnostics. */ }
    if (!explicitReturn) return getExports(interpreter, context)
    const result = interpreter.globalScope.object.properties.__layoutReturn
    const value = result === undefined ? undefined : interpreter.pseudoToNative(result)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Layout JavaScript must return an object of template variables.')
    return Object.entries(value as Record<string, any>).map(([name, item]) => ({ name, value: item }))
}

function yieldToEvents(): Promise<void> {
    if (typeof MessageChannel === 'undefined') return new Promise(resolve => setTimeout(resolve, 0))
    return new Promise(resolve => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve() }
        channel.port2.postMessage(null)
    })
}

/** Yield periodically so long-running shared formulas do not block browser events. */
export async function executeFormulaJavaScriptAsync(code: string, context: Record<string, any>, maxSteps: number, options: { signal?: AbortSignal; timeoutMs?: number; timing?: (stage: string, duration: number) => void } = {}): Promise<StreamStateVariable[]> {
    const started = performance.now()
    const record = (stage: string, duration: number) => { try { options.timing?.(stage, duration) } catch { /* Optional diagnostics. */ } }
    const check = () => {
        if (options.signal?.aborted) throw new DOMException('Stream calculation cancelled', 'AbortError')
        if (performance.now() - started >= (options.timeoutMs ?? 10000)) throw new Error('Module execution time limit exceeded')
    }
    check()
    const setupStarted = performance.now()
    let interpreter: Interpreter
    try { interpreter = createInterpreter(code, context) }
    finally { record('module.setup', performance.now() - setupStarted) }
    check()
    let steps = 0
    let yieldDuration = 0
    const executionStarted = performance.now()
    try {
        while (interpreter.step()) {
            if (++steps > maxSteps) throw new Error('Execution limit exceeded')
            if (steps % 5000 === 0) {
                check()
                const yieldStarted = performance.now()
                try { await yieldToEvents() }
                finally { yieldDuration += performance.now() - yieldStarted }
                check()
            }
        }
    } finally {
        record('module.execute', performance.now() - executionStarted)
        record('module.yield', yieldDuration)
    }
    check()
    const exportStarted = performance.now()
    try { return getExports(interpreter, context) }
    finally { record('module.export', performance.now() - exportStarted) }
}
