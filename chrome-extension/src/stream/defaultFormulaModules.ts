import { SharedFormulaModule } from './data'
import { DEFAULT_INVENTORY_FORMULA, LEGACY_INVENTORY_FORMULA } from './defaultInventoryFormula'
import { DEFAULT_TRADER_INVENTORY_MODULE, LEGACY_TRADER_FORMULA_SOURCE } from './defaultTraderInventoryModule'

export const DEFAULT_INVENTORY_CHANGES_HELP = [
    '# Inventory changes',
    '',
    'Declare variables at the top level. Layouts and dependent modules can access them through this module ID.',
    '',
    '## Hunter output contract',
    '',
    'Hunter requires `available: true`, `incomplete: false`, numeric `huntingDeltaNoMarkup` and `huntingDeltaWithMarkup`, and `huntingDiff` rows with numeric `key` and string `n`, `q`, `v`, and `c`. Each `auctionChanges` entry needs `historyIndex`, `timestamp`, `pedChange`, and an `items` row array.',
    '',
    'The module also provides `sessionDiff`, `deltaItems`, `deltaNoMarkup`, `deltaWithMarkup`, and `updates`. `deltaItems` includes excluded rows.',
    '',
    'The JavaScript source defines all inventory comparison logic and uses the common stream variables.',
    '',
    '## Layout migration',
    '',
    'To migrate the old `deltaItems` variable, add `var deltaItems = inventoryChanges.deltaItems.filter(item => !item.excluded);` to the layout JavaScript.'
].join('\n')

export const DEFAULT_INVENTORY_CHANGES_MODULE: SharedFormulaModule = {
    id: 'inventoryChanges',
    name: 'Inventory changes',
    description: 'Inventory session differences and auction activity',
    help: DEFAULT_INVENTORY_CHANGES_HELP,
    dependencies: [],
    source: DEFAULT_INVENTORY_FORMULA
}

/** Initialize older installations once; an explicit empty list means modules were deleted. */
export function initialSharedModules(modules?: SharedFormulaModule[]): SharedFormulaModule[] {
    if (!modules) return [{ ...DEFAULT_INVENTORY_CHANGES_MODULE, dependencies: [] }, { ...DEFAULT_TRADER_INVENTORY_MODULE, dependencies: [] }]
    const oldSource = `// Edit this module to change the shared inventory results.\n// The helper follows the History page's inventory comparison rules.\nvar output = inventorySessionChanges(inventoryHistory, inventorySessionBoundary, inventorySessionSettings, inventoryMarkups);`
    const previousHelp = DEFAULT_INVENTORY_CHANGES_HELP.replace(
        'Declare variables at the top level. Layouts and dependent modules can access them through this module ID.',
        'Set `output` to an object. Layouts and dependent modules can access its properties through this module ID.'
    )
    const oldHelp = previousHelp.replace(
        'The JavaScript source defines all inventory comparison logic and uses the common stream variables.',
        'The `inventoryUpdateComparisons(inventoryHistory, inventorySessionBoundary)` helper returns per-update hunting rows, auction entries, and an incomplete-history flag.'
    )
    return modules.map(module => module.id === 'traderInventory' && module.source === LEGACY_TRADER_FORMULA_SOURCE
        ? { ...module, source: DEFAULT_TRADER_INVENTORY_MODULE.source }
        : module.source === oldSource || module.source === LEGACY_INVENTORY_FORMULA ? { ...module, source: DEFAULT_INVENTORY_FORMULA,
        ...((module.help === oldHelp || module.help === previousHelp) ? { help: DEFAULT_INVENTORY_CHANGES_HELP } : {}) } : module)
}

/** Install the new default once without replacing user modules or undoing deletions. */
export function initializeTraderModule(stream: { modules?: SharedFormulaModule[]; traderModuleInitialized?: boolean }): boolean {
    if (stream.traderModuleInitialized) return false
    if (stream.modules === undefined) stream.modules = initialSharedModules()
    else if (stream.modules.length && !stream.modules.some(module => module.id === DEFAULT_TRADER_INVENTORY_MODULE.id)) stream.modules = [...stream.modules, { ...DEFAULT_TRADER_INVENTORY_MODULE, dependencies: [] }]
    stream.traderModuleInitialized = true
    return true
}
