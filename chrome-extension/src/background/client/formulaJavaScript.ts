import Interpreter from 'js-interpreter'
import * as Babel from '@babel/standalone'
import { StreamStateVariable } from '../../stream/data'
import { interpreterLoadContext } from '../../stream/formulaParser'

const compiledSources = new Map<string, any>()

function deepEqual(a: any, b: any): boolean {
    if (a === b) return true
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every(key => deepEqual(a[key], b[key]))
}

/** Execute layout or shared JavaScript and return its changed, non-function globals. */
function createInterpreter(code: string, context: Record<string, any>): Interpreter {
    let program = compiledSources.get(code)
    if (program === undefined) {
        const source = Babel.transform(code, { presets: ['env'] }).code!
        program = (Interpreter as any).prototype.parse_(source, 'code')
        if (compiledSources.size >= 32) compiledSources.clear()
        compiledSources.set(code, program)
    }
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

/** Yield periodically so long-running shared formulas do not block browser events. */
export async function executeFormulaJavaScriptAsync(code: string, context: Record<string, any>, maxSteps: number): Promise<StreamStateVariable[]> {
    const interpreter = createInterpreter(code, context)
    let steps = 0
    while (interpreter.step()) {
        if (++steps > maxSteps) throw new Error('Execution limit exceeded')
        if (steps % 50000 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
    return getExports(interpreter, context)
}
