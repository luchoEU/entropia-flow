import { SharedFormulaModule } from './data'

export const DEFAULT_INVENTORY_CHANGES_MODULE: SharedFormulaModule = {
    id: 'inventoryChanges',
    name: 'Inventory changes',
    enabled: true,
    dependencies: [],
    source: `// Edit this module to change the shared inventory results.\n// The helper follows the History page's inventory comparison rules.\nvar output = inventorySessionChanges(inventoryHistory, inventorySessionBoundary, inventorySessionSettings, inventoryMarkups);`
}

/** Initialize older installations once; an explicit empty list means modules were deleted. */
export function initialSharedModules(modules?: SharedFormulaModule[]): SharedFormulaModule[] {
    return modules ?? [{ ...DEFAULT_INVENTORY_CHANGES_MODULE, dependencies: [] }]
}
