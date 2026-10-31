import { SharedFormulaModule, StreamRenderObject } from '../../stream/data'
import { executeFormulaJavaScript, executeFormulaJavaScriptAsync } from './formulaJavaScript'
import { DEFAULT_INVENTORY_FORMULA } from '../../stream/defaultInventoryFormula'

export type SharedFormulaCache = Map<string, { key: string, value: any }>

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
export async function evaluateSharedModulesAsync(modules: SharedFormulaModule[], common: StreamRenderObject, cache?: SharedFormulaCache): Promise<{ outputs: StreamRenderObject, errors: Record<string, string> }> {
    const outputs: StreamRenderObject = {}
    const errors: Record<string, string> = {}
    const byId = new Map(modules.map(module => [module.id, module]))
    const visiting: string[] = []
    const done = new Set<string>()
    const evaluate = async (id: string): Promise<void> => {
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
                // Only the unmodified bundled formula has a known, fixed input set.
                // User-authored JavaScript may access globals dynamically and is not cached.
                const key = cache && module.source === DEFAULT_INVENTORY_FORMULA && module.dependencies.length === 0
                    ? JSON.stringify([context.inventoryHistory, context.inventorySessionBoundary, context.inventorySessionSettings, context.inventoryMarkups])
                    : undefined
                const cached = key === undefined ? undefined : cache?.get(id)
                if (cached && cached.key === key) {
                    outputs[id] = cached.value
                    visiting.pop()
                    done.add(id)
                    return
                }
                const variables = await executeFormulaJavaScriptAsync(module.source, context, 50000000)
                const values = Object.fromEntries(variables.map(variable => [variable.name, variable.value]))
                const legacy = values.output
                outputs[id] = legacy && typeof legacy === 'object' && !Array.isArray(legacy) ? legacy : values
                if (cache && key !== undefined) cache.set(id, { key, value: outputs[id] })
                else cache?.delete(id)
            } catch (error) {
                errors[id] = `Module ${module.name} (${id}) failed: ${error instanceof Error ? error.message : String(error)}`
            }
        }
        visiting.pop()
        done.add(id)
    }
    for (const module of modules) await evaluate(module.id)
    return { outputs, errors }
}
