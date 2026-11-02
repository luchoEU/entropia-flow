import Interpreter from 'js-interpreter'
import * as Babel from '@babel/standalone'
import { StreamStateVariable } from '../../stream/data'
import { interpreterLoadContext } from '../../stream/formulaParser'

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

function createInterpreter(code: string, context: Record<string, any>): Interpreter {
    const program = getProgram(code)
    // Copying large stream values into every interpreter dominates refresh time.
    // Keep the entire context for code that can access globals dynamically.
    const dynamicGlobals = /\b(?:this|window|self|globalThis|eval|Function|constructor)\b|\\u(?:[\da-fA-F]{4}|\{)/.test(code)
    const inputs = dynamicGlobals ? context : Object.fromEntries(
        Object.keys(context).filter(name => name && code.includes(name)).map(name => [name, context[name]])
    )
    return new Interpreter(program, interpreterLoadContext(inputs))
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
