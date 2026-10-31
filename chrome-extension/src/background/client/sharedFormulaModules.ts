import Interpreter from 'js-interpreter'
import * as Babel from '@babel/standalone'
import { SharedFormulaModule, StreamRenderObject } from '../../stream/data'
import { interpreterLoadContext } from '../../stream/formulaParser'
import { compareInventoryUpdates } from '../../view/application/helpers/inventoryAuction'
import { calculateInventorySessionChanges } from '../../view/application/helpers/inventorySessionChanges'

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
        if (!module || !module.enabled) return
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
            else if (!dep.enabled) errors[id] = `Module ${module.name} (${id}) requires disabled module ${dependency}`
            else {
                evaluate(dependency)
                if (errors[dependency] && !errors[id]) errors[id] = `Module ${module.name} (${id}) depends on ${dependency}: ${errors[dependency]}`
            }
        }
        if (!errors[id]) {
            try {
                const source = Babel.transform(module.source, { presets: ['env'] }).code!
                const context = { ...common, ...Object.fromEntries(module.dependencies.map(dep => [dep, outputs[dep]])) }
                const interpreter = new Interpreter(source, (runtime: any, global: any) => {
                    interpreterLoadContext(context)(runtime, global)
                    runtime.setProperty(global, 'inventorySessionChanges', runtime.createNativeFunction((history: any, boundary: any, settings: any, markups: any) => {
                        const nativeHistory = runtime.pseudoToNative(history)
                        if (!Array.isArray(nativeHistory)) throw new Error('inventorySessionChanges requires an inventory history array')
                        return runtime.nativeToPseudo(calculateInventorySessionChanges(nativeHistory, Number(boundary), runtime.pseudoToNative(settings) ?? {}, runtime.pseudoToNative(markups) ?? {}))
                    }))
                    runtime.setProperty(global, 'inventoryUpdateComparisons', runtime.createNativeFunction((history: any, boundary: any) => {
                        const nativeHistory = runtime.pseudoToNative(history)
                        if (!Array.isArray(nativeHistory)) throw new Error('inventoryUpdateComparisons requires an inventory history array')
                        return runtime.nativeToPseudo(compareInventoryUpdates(nativeHistory, Number(boundary)))
                    }))
                })
                let steps = 0
                while (interpreter.step()) {
                    if (++steps > 1000000) throw new Error('Execution limit exceeded')
                }
                const value = interpreter.pseudoToNative(interpreter.globalScope.object.properties.output)
                if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Define output as an object')
                outputs[id] = value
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
