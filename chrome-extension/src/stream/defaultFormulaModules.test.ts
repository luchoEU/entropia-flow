import { DEFAULT_GAME_LOG_STATS_MODULE, PREVIOUS_GAME_LOG_STATS_SOURCE } from './defaultGameLogStatsModule'
import { initialSharedModules, initializeAccountStatusModule, initializeCrafterStatusModule, initializeCurrentInventoryModule, initializeGameLogEventsModule, initializeGameLogStatsModule, initializeGameLogSummaryModule, initializeHunterItemsModule, initializeInventorySettingsModule, initializeLayoutNavigationModule, initializeLayoutVersionsModule, initializeOverlayAppearanceModule, initializeTraderModule, initializeVariablesCatalogModule } from './defaultFormulaModules'
import { DEFAULT_INVENTORY_FORMULA, LEGACY_INVENTORY_FORMULA, PREVIOUS_DEFAULT_INVENTORY_FORMULA, PREVIOUS_PRESENTATION_INVENTORY_FORMULA } from './defaultInventoryFormula'
import { LEGACY_TRADER_FORMULA_SOURCE } from './defaultTraderInventoryModule'

describe('default shared modules', () => {
    it('upgrades only the unchanged previous game-log statistics source', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = { ...DEFAULT_GAME_LOG_STATS_MODULE, source: PREVIOUS_GAME_LOG_STATS_SOURCE }
        const custom = { ...previous, source: PREVIOUS_GAME_LOG_STATS_SOURCE + '\n// customized' }
        // ============================================================================
        // ACT
        // ============================================================================
        const upgraded = initialSharedModules([previous])
        const preserved = initialSharedModules([custom])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(upgraded[0].source).toBe(DEFAULT_GAME_LOG_STATS_MODULE.source)
        expect(preserved[0].source).toBe(custom.source)
        expect(initialSharedModules([])).toEqual([])
    })

    it('initializes account status once while preserving custom modules and explicit deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', name: 'Custom', source: 'var x = 1;', dependencies: [] }] }
        const custom: any = { modules: [{ id: 'accountStatus', source: 'var message = "custom";' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeAccountStatusModule(existing)
        initializeAccountStatusModule(custom)
        initializeAccountStatusModule(empty)
        existing.modules = existing.modules.filter((item: any) => item.id !== 'accountStatus')
        initializeAccountStatusModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().some(module => module.id === 'accountStatus')).toBe(true)
        expect(existing.modules.map((item: any) => item.id)).toEqual(['custom'])
        expect(custom.modules[0].source).toBe('var message = "custom";')
        expect(empty.modules).toEqual([])
    })
    it('initializes the current inventory module without replacing user content or restoring deletions', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const custom: any = { modules: [{ id: 'currentInventory', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeCurrentInventoryModule(existing)
        initializeCurrentInventoryModule(custom)
        initializeCurrentInventoryModule(empty)
        existing.modules = existing.modules.filter((item: any) => item.id !== 'currentInventory')
        initializeCurrentInventoryModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().some(module => module.id === 'currentInventory')).toBe(true)
        expect(existing.modules.map((item: any) => item.id)).toEqual(['custom'])
        expect(custom.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('preserves custom inventory-settings modules and does not restore deleted ones', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const custom: any = { modules: [{ id: 'inventorySettings', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeInventorySettingsModule(existing)
        initializeInventorySettingsModule(custom)
        initializeInventorySettingsModule(empty)
        existing.modules = existing.modules.filter((item: any) => item.id !== 'inventorySettings')
        initializeInventorySettingsModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().some(module => module.id === 'inventorySettings')).toBe(true)
        expect(existing.modules.map((item: any) => item.id)).toEqual(['custom'])
        expect(custom.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('preserves a custom game-log events module and explicit deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const custom: any = { modules: [{ id: 'gameLogEvents', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeGameLogEventsModule(existing)
        initializeGameLogEventsModule(custom)
        initializeGameLogEventsModule(empty)
        existing.modules = existing.modules.filter((item: any) => item.id !== 'gameLogEvents')
        initializeGameLogEventsModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().some(module => module.id === 'gameLogEvents')).toBe(true)
        expect(existing.modules.map((item: any) => item.id)).toEqual(['custom'])
        expect(custom.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('preserves a custom game-log statistics module and explicit deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const custom: any = { modules: [{ id: 'gameLogStats', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeGameLogStatsModule(existing)
        initializeGameLogStatsModule(custom)
        initializeGameLogStatsModule(empty)
        existing.modules = existing.modules.filter((item: any) => item.id !== 'gameLogStats')
        initializeGameLogStatsModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().some(module => module.id === 'gameLogStats')).toBe(true)
        expect(existing.modules.map((item: any) => item.id)).toEqual(['custom'])
        expect(custom.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('preserves a custom game-log summary module and explicit deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const custom: any = { modules: [{ id: 'gameLogSummary', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeGameLogSummaryModule(existing)
        initializeGameLogSummaryModule(custom)
        initializeGameLogSummaryModule(empty)
        existing.modules = existing.modules.filter((item: any) => item.id !== 'gameLogSummary')
        initializeGameLogSummaryModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().some(module => module.id === 'gameLogSummary')).toBe(true)
        expect(existing.modules.map((item: any) => item.id)).toEqual(['custom'])
        expect(custom.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('preserves a custom navigation module and does not restore a deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const custom: any = { modules: [{ id: 'layoutNavigation', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeLayoutNavigationModule(existing)
        initializeLayoutNavigationModule(custom)
        initializeLayoutNavigationModule(empty)
        existing.modules = existing.modules.filter((item: any) => item.id !== 'layoutNavigation')
        initializeLayoutNavigationModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().some(module => module.id === 'layoutNavigation')).toBe(true)
        expect(existing.modules.map((item: any) => item.id)).toEqual(['custom'])
        expect(custom.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('preserves a custom appearance module and does not restore a deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const custom: any = { modules: [{ id: 'overlayAppearance', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeOverlayAppearanceModule(existing)
        initializeOverlayAppearanceModule(custom)
        initializeOverlayAppearanceModule(empty)
        existing.modules = existing.modules.filter((item: any) => item.id !== 'overlayAppearance')
        initializeOverlayAppearanceModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().some(module => module.id === 'overlayAppearance')).toBe(true)
        expect(existing.modules.map((item: any) => item.id)).toEqual(['custom'])
        expect(custom.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('installs layout versions once without replacing user source', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const custom: any = { modules: [{ id: 'layoutVersions', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeLayoutVersionsModule(existing)
        initializeLayoutVersionsModule(custom)
        initializeLayoutVersionsModule(empty)
        existing.modules = existing.modules.filter((module: any) => module.id !== 'layoutVersions')
        initializeLayoutVersionsModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().some(module => module.id === 'layoutVersions')).toBe(true)
        expect(existing.modules.map((module: any) => module.id)).toEqual(['custom'])
        expect(custom.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('installs Hunter items once and preserves a user edit or deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const edited: any = { modules: [{ id: 'hunterItems', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeHunterItemsModule(existing)
        initializeHunterItemsModule(edited)
        initializeHunterItemsModule(empty)
        existing.modules = existing.modules.filter((module: any) => module.id !== 'hunterItems')
        initializeHunterItemsModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(existing.modules.map((module: any) => module.id)).toEqual(['custom'])
        expect(edited.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('installs the Variables catalog once and preserves user edits and deletions', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [{ id: 'custom', source: 'custom' }] }
        const edited: any = { modules: [{ id: 'variablesCatalog', source: 'my source' }] }
        const empty: any = { modules: [] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeVariablesCatalogModule(existing)
        initializeVariablesCatalogModule(edited)
        initializeVariablesCatalogModule(empty)
        existing.modules = existing.modules.filter((module: any) => module.id !== 'variablesCatalog')
        initializeVariablesCatalogModule(existing)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(existing.modules.map((module: any) => module.id)).toEqual(['custom'])
        expect(edited.modules[0].source).toBe('my source')
        expect(empty.modules).toEqual([])
    })
    it('installs the Crafter status module once without restoring a deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const stream: any = { modules: [{ id: 'custom', source: 'user source' }] }
        const existing: any = { modules: [{ id: 'crafterStatus', source: 'user edit' }] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeCrafterStatusModule(stream)
        initializeCrafterStatusModule(existing)
        stream.modules = stream.modules.filter((module: any) => module.id !== 'crafterStatus')
        initializeCrafterStatusModule(stream)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stream.modules.map((module: any) => module.id)).toEqual(['custom'])
        expect(existing.modules[0].source).toBe('user edit')
    })
    it('installs Trader once without replacing custom modules or restoring deleted modules', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const existing: any = { modules: [initialSharedModules()[0]] }
        const empty: any = { modules: [] }
        const custom: any = { modules: [{ id: 'traderInventory', source: 'custom' }] }
        // ============================================================================
        // ACT
        // ============================================================================
        initializeTraderModule(existing)
        const installed = existing.modules.some((module: any) => module.id === 'traderInventory')
        existing.modules = existing.modules.filter((module: any) => module.id !== 'traderInventory')
        initializeTraderModule(existing)
        initializeTraderModule(empty)
        initializeTraderModule(custom)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initialSharedModules().map(module => module.id)).toContain('traderInventory')
        expect(installed).toBe(true)
        expect(existing.modules.map((module: any) => module.id)).not.toContain('traderInventory')
        expect(empty.modules).toEqual([])
        expect(custom.modules).toEqual([{ id: 'traderInventory', source: 'custom' }])
        expect(existing.traderModuleInitialized).toBe(true)
    })
    it('upgrades only an unedited Trader inventory module', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = { ...initialSharedModules()[1], source: LEGACY_TRADER_FORMULA_SOURCE }
        const edited = { ...original, source: LEGACY_TRADER_FORMULA_SOURCE + '\n// user edit' }
        // ============================================================================
        // ACT
        // ============================================================================
        const [migrated, preserved] = initialSharedModules([original, edited])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated.source).toContain('row.hidden =')
        expect(preserved).toEqual(edited)
    })
    it('initializes an older installation but preserves edits and explicit deletion', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const edited = initialSharedModules().map(module => ({ ...module, id: 'myInventory', help: 'Custom help', source: 'var output = {custom: true};', enabled: false }))
        // ============================================================================
        // ACT
        // ============================================================================
        const firstRun = initialSharedModules(undefined)
        const upgraded = initialSharedModules(edited)
        const deleted = initialSharedModules([])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(firstRun[0].id).toBe('inventoryChanges')
        expect(upgraded).toEqual(edited)
        expect(deleted).toEqual([])
    })
    it('upgrades the unedited previous inventory formula while preserving edits', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = { ...initialSharedModules()[0], source: PREVIOUS_DEFAULT_INVENTORY_FORMULA }
        const edited = { ...original, source: PREVIOUS_DEFAULT_INVENTORY_FORMULA + '\n// custom' }
        // ============================================================================
        // ACT
        // ============================================================================
        const [migrated, retained, presentation] = initialSharedModules([original, edited, { ...original, source: PREVIOUS_PRESENTATION_INVENTORY_FORMULA, dependencies: [] }])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated.source).toBe(DEFAULT_INVENTORY_FORMULA)
        expect(migrated.dependencies).toContain('inventorySettings')
        expect(presentation.source).toBe(DEFAULT_INVENTORY_FORMULA)
        expect(presentation.dependencies).toEqual(['inventorySettings'])
        expect(retained.source).toBe(edited.source)
    })
    it('migrates only the untouched helper-based default source', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const oldSource = `// Edit this module to change the shared inventory results.\n// The helper follows the History page's inventory comparison rules.\nvar output = inventorySessionChanges(inventoryHistory, inventorySessionBoundary, inventorySessionSettings, inventoryMarkups);`
        const original = { ...initialSharedModules()[0], source: oldSource, help: 'My help' }
        const edited = { ...original, id: 'custom', source: oldSource + '\n// My edit' }
        const oldHelp = initialSharedModules()[0].help!.replace(
            'Declare variables at the top level. Layouts and dependent modules can access them through this module ID.',
            'Set `output` to an object. Layouts and dependent modules can access its properties through this module ID.'
        ).replace(
            'The JavaScript source defines all inventory comparison logic and uses the common stream variables.',
            'The `inventoryUpdateComparisons(inventoryHistory, inventorySessionBoundary)` helper returns per-update hunting rows, auction entries, and an incomplete-history flag.'
        )
        const untouched = { ...original, id: 'untouched', help: oldHelp }
        // ============================================================================
        // ACT
        // ============================================================================
        const migrated = initialSharedModules([original, edited, untouched])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated[0].source).not.toContain('inventorySessionChanges(')
        expect(migrated[0].source).toContain('function sessionChanges(')
        expect(migrated[0].help).toBe('My help')
        expect(migrated[1]).toEqual(edited)
        expect(migrated[2].help).not.toContain('inventoryUpdateComparisons')
    })

    it('migrates the unchanged output-object default and preserves edited source', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = { ...initialSharedModules()[0], source: LEGACY_INVENTORY_FORMULA }
        const edited = { ...original, id: 'edited', source: LEGACY_INVENTORY_FORMULA + '\n// custom edit' }
        // ============================================================================
        // ACT
        // ============================================================================
        const migrated = initialSharedModules([original, edited])
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated[0].source).toContain('var huntingDiff = __inventoryResult.huntingDiff;')
        expect(migrated[0].source).not.toContain('var output = sessionChanges(')
        expect(migrated[1]).toEqual(edited)
    })

})

it('derives current inventory from the latest valid snapshot', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_CURRENT_INVENTORY_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules } = require('../background/client/sharedFormulaModules')
    const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Old', q: '1', v: '2', c: 'Storage' }] }, { meta: { date: 2 }, itemlist: [{ n: 'New', q: '3', v: '4.5', c: 'Carried' }], avatarName: 'Avatar' }, { meta: { date: 3 }, log: { message: 'error' } }]
    // ============================================================================
    // ACT
    // ============================================================================
    const result = evaluateSharedModules([DEFAULT_CURRENT_INVENTORY_MODULE], { inventoryHistory: history })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.errors).toEqual({})
    expect(result.outputs.currentInventory).toMatchObject({ inventoryAvailable: true, snapshotTime: 2, snapshotAvatar: 'Avatar', itemRows: [{ name: 'New', quantity: 3, value: 4.5, container: 'Carried' }] })
})

it('derives markup settings from saved item metadata', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_INVENTORY_SETTINGS_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules } = require('../background/client/sharedFormulaModules')
    const metadata = { Ore: { markup: { value: '120', unit: '%' }, refined: { kValue: 42 } }, Oil: {}, Crystal: { refined: { kValue: 0 } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const result = evaluateSharedModules([DEFAULT_INVENTORY_SETTINGS_MODULE], { traderItemMetadata: metadata })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.errors).toEqual({})
    expect(result.outputs.inventorySettings.markupSettings).toEqual({ Ore: { value: '120', unit: '%', kValue: 42 }, Oil: {}, Crystal: { kValue: 0 } })
    expect(metadata.Ore.markup).toEqual({ value: '120', unit: '%' })
})

it('provides current inventory rows to the built-in Inventory layout', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_CURRENT_INVENTORY_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules } = require('../background/client/sharedFormulaModules')
    const { executeLayoutJavaScript } = require('../background/client/formulaJavaScript')
    const layout = require('../view/application/helpers/layout/inventory.entropiaflow.layout.json')
    const source = { inventoryHistory: [{ meta: { date: 12 }, itemlist: [{ n: 'Ore', q: '3', v: '4.5', c: 'Storage' }] }] }
    // ============================================================================
    // ACT
    // ============================================================================
    const modules = evaluateSharedModules([DEFAULT_CURRENT_INVENTORY_MODULE], source)
    const result = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript, modules.outputs).map((item: any) => [item.name, item.value]))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(layout.dependencies).toContain('currentInventory')
    expect(result.inventoryRows).toEqual([{ name: 'Ore', quantity: 3, value: '4.50', container: 'Storage' }])
    expect(result.totalPED).toBe('4.50')
})

it('calculates account status from primitive account state and time', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_ACCOUNT_STATUS_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules } = require('../background/client/sharedFormulaModules')
    const { standaloneStatusMessage } = require('./accountRefreshCountdown')
    const cases = [
        { status: 'waiting', monitoring: true, avatar: 'Avatar', nextRefreshAt: 125000 },
        { status: 'waiting', monitoring: true, avatar: 'Avatar', nextRefreshAt: 5000 },
        { status: 'error', monitoring: true, avatar: 'Avatar', nextRefreshAt: 65000, message: 'Failed.' },
        { status: 'signed-out', monitoring: true, avatar: 'Avatar' },
        { status: 'paused', monitoring: false, avatar: 'Avatar' },
    ]
    // ============================================================================
    // ACT
    // ============================================================================
    const results = cases.map(account => evaluateSharedModules([DEFAULT_ACCOUNT_STATUS_MODULE], { accountStatusSource: account, currentTime: 5000 }))
    // ============================================================================
    // ASSERT
    // ============================================================================
    results.forEach((result, index) => {
        expect(result.errors).toEqual({})
        expect(result.outputs.accountStatus.statusMessage).toBe(standaloneStatusMessage(cases[index], 5000))
    })
})

it('renders the status module output in the bundled hunting layout', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_ACCOUNT_STATUS_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules } = require('../background/client/sharedFormulaModules')
    const { renderHtmlTemplate } = require('./template')
    const hunting = require('../view/application/helpers/layout/hunt.entropiaflow.layout.json')
    const account = { status: 'waiting', monitoring: true, avatar: 'Avatar', nextRefreshAt: 65000 }
    const result = evaluateSharedModules([DEFAULT_ACCOUNT_STATUS_MODULE], { accountStatusSource: account, currentTime: 5000, message: 'Next refresh in 1:00' })
    // ============================================================================
    // ACT
    // ============================================================================
    const html = renderHtmlTemplate(hunting.htmlTemplate, { ...result.outputs, huntingAvailable: true })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(html).toContain('Next refresh in 1:00')
    expect(html).not.toContain('Account status unavailable.')
})

it('selects the extension avatar from raw inventory records', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_ACCOUNT_STATUS_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules } = require('../background/client/sharedFormulaModules')
    const account = { mode: 'extension', monitoring: true, nextRefreshAt: null, stickyMessage: null }
    const inventoryHistory = [{ meta: { date: 1 } }, { meta: { date: 2 }, avatarName: 'First avatar' }, { meta: { date: 3 }, avatarName: 'Later avatar' }]
    // ============================================================================
    // ACT
    // ============================================================================
    const result = evaluateSharedModules([DEFAULT_ACCOUNT_STATUS_MODULE], { accountStatusSource: account, inventoryHistory } as any)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.errors).toEqual({})
    expect(result.outputs.accountStatus.accountAvatar).toBe('First avatar')
})

it('derives the extension countdown from the scheduled alarm timestamp', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const RefreshManager = require('../background/content/refreshManager').default
    const MockAlarmManager = require('../chrome/mockAlarmManager').default
    const { StatusVariablesBuilder } = require('../background/content/statusVariablesBuilder')
    const { DEFAULT_ACCOUNT_STATUS_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules } = require('../background/client/sharedFormulaModules')
    const alarm = new MockAlarmManager()
    alarm.getScheduledTimeMock.mockResolvedValue(67000)
    alarm.getTimeLeftMock.mockResolvedValue({ minutes: 1, seconds: 2 })
    const settings = { isMonitoringOn: async () => true }
    const refresh = new RefreshManager(alarm, new MockAlarmManager(), new MockAlarmManager(), new MockAlarmManager(), new MockAlarmManager(), settings)
    const inventory = { getList: async () => [{ avatarName: 'Avatar' }], subscribeOnChanged: () => {} }
    const now = jest.spyOn(Date, 'now').mockReturnValue(5000)
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const builder = new StatusVariablesBuilder(refresh, inventory)
        await builder.prepare()
        const scheduledReads = jest.spyOn(alarm, 'getScheduledTime')
        const entries = await builder.getVariables({})
        const source = Object.fromEntries(entries.map((entry: any) => [entry.name, entry.value]))
        const result = evaluateSharedModules([DEFAULT_ACCOUNT_STATUS_MODULE], { ...source, inventoryHistory: await inventory.getList() })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(source.accountStatusSource).toEqual({ mode: 'extension', monitoring: true, stickyMessage: null, nextRefreshAt: 67000 })
        expect(scheduledReads).not.toHaveBeenCalled()
        expect(result.outputs.accountStatus).toMatchObject({ accountAvatar: 'Avatar', statusMessage: 'updates in 01:02' })
    } finally { now.mockRestore() }
})

it('refreshes the cached extension alarm source before calculation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const RefreshManager = require('../background/content/refreshManager').default
    const MockAlarmManager = require('../chrome/mockAlarmManager').default
    const { StatusVariablesBuilder } = require('../background/content/statusVariablesBuilder')
    const { StreamDataBuilder } = require('../background/client/streamDataBuilder')
    const MockApiStorage = require('../chrome/mockApiStorage').default
    const alarm = new MockAlarmManager()
    alarm.getScheduledTimeMock.mockResolvedValue(1000)
    const refresh = new RefreshManager(alarm, new MockAlarmManager(), new MockAlarmManager(), new MockAlarmManager(), new MockAlarmManager(), { isMonitoringOn: async () => true })
    const inventory = { subscribeOnChanged: () => {} }
    const source = new StatusVariablesBuilder(refresh, inventory)
    const builder = new StreamDataBuilder(new MockApiStorage())
    builder.addBuilder(source)
    await builder.updateState('stream')
    await builder.getVariablesAndData()
    // ============================================================================
    // ACT
    // ============================================================================
    alarm.getScheduledTimeMock.mockResolvedValue(2000)
    await refresh.handleRemainingSeconds(10)
    alarm.getScheduledTimeMock.mockClear()
    const result = await builder.getVariablesAndData()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.renderData.commonData.accountStatusSource.nextRefreshAt).toBe(2000)
    expect(alarm.getScheduledTimeMock).not.toHaveBeenCalled()
})

it('formats extension refresh source facts and preserves sticky errors', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_ACCOUNT_STATUS_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules } = require('../background/client/sharedFormulaModules')
    const source = { mode: 'extension', monitoring: true, stickyMessage: null, nextRefreshAt: 67000 }
    // ============================================================================
    // ACT
    // ============================================================================
    const waiting = evaluateSharedModules([DEFAULT_ACCOUNT_STATUS_MODULE], { accountStatusSource: source, currentTime: 5000 })
    const error = evaluateSharedModules([DEFAULT_ACCOUNT_STATUS_MODULE], { accountStatusSource: { ...source, stickyMessage: 'Please log in' }, currentTime: 5000 })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(waiting.outputs.accountStatus.statusMessage).toBe('updates in 01:02')
    expect(error.outputs.accountStatus.statusMessage).toBe('Please log in')
})

it('replays game-log event categories with legacy trade deduplication', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_GAME_LOG_EVENTS_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules } = require('../background/client/sharedFormulaModules')
    const { emptyGameLogData } = require('../background/client/gameLogData')
    const GameLogHistory = require('../background/client/gameLogHistory').default
    const checkpoint = emptyGameLogData()
    checkpoint.trade = [{ serial: 1, player: 'Trader', message: 'Selling' }]
    const entries = [
        { serial: 2, time: 2, channel: '', player: '', message: '', data: { global: { player: 'Hunter', value: 42 } } },
        { serial: 3, time: 3, channel: '', player: '', message: '', data: { event: { type: 'event' } } },
        { serial: 4, time: 4, channel: '', player: '', message: '', data: { trade: { serial: 4, player: 'Trader', message: 'Selling' } } },
        { serial: 5, time: 5, channel: '', player: '', message: '', data: { enhancerBroken: { name: 'Enhancer' } } },
    ]
    const history = new GameLogHistory()
    await history.setGameLog(JSON.parse(JSON.stringify(checkpoint)))
    await history.onLines(JSON.parse(JSON.stringify(entries)))
    // ============================================================================
    // ACT
    // ============================================================================
    const result = evaluateSharedModules([DEFAULT_GAME_LOG_EVENTS_MODULE], { gameLogSource: { checkpoint, events: entries } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.errors).toEqual({})
    expect(result.outputs.gameLogEvents).toMatchObject({ sourceAvailable: true, globalEvents: history.getGameLog().global, tradeEvents: history.getGameLog().trade, systemEvents: history.getGameLog().event, brokenEnhancers: history.getGameLog().enhancerBroken })
})

it('uses an equivalent native event projection for verified data and falls back for edited source', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    const { serialize, deserialize } = require('v8')
    if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    try {
        const { DEFAULT_GAME_LOG_EVENTS_MODULE } = require('./defaultFormulaModules')
        const { evaluateSharedModules, evaluateSharedModulesAsync } = require('../background/client/sharedFormulaModules')
        const { emptyGameLogData } = require('../background/client/gameLogData')
        const source = { checkpoint: emptyGameLogData(), events: Array.from({ length: 1003 }, (_, serial) => ({ serial, data: { event: { type: 'event', serial }, ...(serial % 5 ? {} : { trade: { player: 'P', message: 'Same', serial } }) } })) }
        const stages: string[] = []
        const context = { gameLogSource: source }
        const expected = evaluateSharedModules([DEFAULT_GAME_LOG_EVENTS_MODULE], context)
        // ============================================================================
        // ACT
        // ============================================================================
        const actual = await evaluateSharedModulesAsync([DEFAULT_GAME_LOG_EVENTS_MODULE], context, undefined, undefined, { timing: (stage: string) => stages.push(stage) })
        const editedStages: string[] = []
        const edited = { ...DEFAULT_GAME_LOG_EVENTS_MODULE, source: DEFAULT_GAME_LOG_EVENTS_MODULE.source + '\n// user edit' }
        await evaluateSharedModulesAsync([edited], { gameLogSource: { checkpoint: emptyGameLogData(), events: [] } }, undefined, undefined, { timing: (stage: string) => editedStages.push(stage) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actual).toEqual(expected)
        expect(stages).toContain('module.game-log.native')
        expect(editedStages).not.toContain('module.game-log.native')
        expect(actual.outputs.gameLogEvents.systemEvents).toHaveLength(1000)
        expect(actual.outputs.gameLogEvents.tradeEvents).toHaveLength(1)
    } finally { if (!originalClone) delete (globalThis as any).structuredClone }
}, 30000)

it('updates inventory changes when its settings module changes with the same inventory revision', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { evaluateSharedModulesAsync } = require('../background/client/sharedFormulaModules')
    const { serialize, deserialize } = require('v8')
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const modules = initialSharedModules().filter(module => module.id === 'inventoryChanges' || module.id === 'inventorySettings')
    const item = (quantity: string, value: string) => ({ n: 'Ore', q: quantity, v: value, c: 'CARRIED' })
    const input = { inventoryHistory: [{ meta: { date: 1 }, itemlist: [item('1', '1')] }, { meta: { date: 2 }, itemlist: [item('2', '2')] }], inventorySessionBoundary: 1, inventorySessionSettings: {}, traderItemMetadata: { Ore: { markup: { value: '100', unit: '%' } } } }
    const cache = new Map()
    const options = { trustedPlainContext: true, directEvaluation: true, directCacheSafe: true, trackedInventoryRevision: 'unchanged', trackedHistoryRevision: 'unchanged' }
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await evaluateSharedModulesAsync(modules, input, cache, undefined, options)
        const changed = await evaluateSharedModulesAsync(modules, { ...input, traderItemMetadata: { Ore: { markup: { value: '200', unit: '%' } } } }, cache, undefined, options)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.errors).toEqual({})
        expect(changed.errors).toEqual({})
        expect(first.outputs.inventoryChanges.deltaWithMarkup).toBe(1)
        expect(changed.outputs.inventoryChanges.deltaWithMarkup).toBe(2)
    } finally { if (!original) delete (globalThis as any).structuredClone }
})


it('derives navigation from source records in the interpreter and native path', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_LAYOUT_NAVIGATION_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules, evaluateSharedModulesAsync } = require('../background/client/sharedFormulaModules')
    const { serialize, deserialize } = require('v8')
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const layoutSources = { definitions: { local: { name: 'Local', roles: ['hunter'], readonly: true }, duplicate: { name: 'Saved' } }, trash: { old: { name: 'Old', author: 'Me' } }, clientLayouts: [{ id: 'duplicate', name: 'Ignored' }, { id: 'client', name: 'Client', roles: ['tools'], readonly: true }], roles: ['hunter', 'pilot'], favorites: { hunter: ['local'] }, canManage: true }
    const stages: string[] = []
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const interpreted = evaluateSharedModules([DEFAULT_LAYOUT_NAVIGATION_MODULE], { layoutSources })
        const native = await evaluateSharedModulesAsync([DEFAULT_LAYOUT_NAVIGATION_MODULE], { layoutSources }, undefined, undefined, { timing: (stage: string) => stages.push(stage) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(interpreted.errors).toEqual({})
        expect(interpreted.outputs.layoutNavigation).toEqual({ layouts: [{ id: 'local', name: 'Local', author: '', description: '', roles: ['hunter'], readonly: true }, { id: 'duplicate', name: 'Saved', author: '', description: '', roles: [], readonly: false }, { id: 'client', name: 'Client', roles: ['tools'], readonly: true }], trash: [{ id: 'old', name: 'Old', author: 'Me' }], roles: ['hunter', 'pilot', 'design', 'tools'], favorites: { hunter: ['local'] }, canManage: true })
        expect(native).toEqual(interpreted)
        expect(stages).toContain('module.layout-navigation.native')
        const unusual = { ...layoutSources, roles: [17] }
        const fallbackStages: string[] = []
        const fallback = await evaluateSharedModulesAsync([DEFAULT_LAYOUT_NAVIGATION_MODULE], { layoutSources: unusual }, undefined, undefined, { timing: (stage: string) => fallbackStages.push(stage) })
        expect(fallback).toEqual(evaluateSharedModules([DEFAULT_LAYOUT_NAVIGATION_MODULE], { layoutSources: unusual }))
        expect(fallbackStages).not.toContain('module.layout-navigation.native')
        const failed = evaluateSharedModules([DEFAULT_LAYOUT_NAVIGATION_MODULE], { layoutSourcesError: 'Layout source records are unavailable.' })
        expect(failed.errors.layoutNavigation).toContain('Layout source records are unavailable')
        expect(failed.outputs.layoutNavigation).toBeUndefined()
    } finally { if (!original) delete (globalThis as any).structuredClone }
})

it('uses the native navigation projection with real bundled layout records', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { createInitialStreamState } = require('./defaultLayouts')
    const { DEFAULT_LAYOUT_NAVIGATION_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModulesAsync } = require('../background/client/sharedFormulaModules')
    const { serialize, deserialize } = require('v8')
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const state = createInitialStreamState()
    const source = { definitions: state.layouts, trash: {}, clientLayouts: [], roles: ['hunter'], favorites: {}, canManage: false }
    const stages: string[] = []
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await evaluateSharedModulesAsync([DEFAULT_LAYOUT_NAVIGATION_MODULE], { layoutSources: source }, undefined, undefined, { timing: (stage: string) => stages.push(stage) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect(result.outputs.layoutNavigation.layouts).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'entropiaflow.hunt' })]))
        expect(stages).toContain('module.layout-navigation.native')
    } finally { if (!original) delete (globalThis as any).structuredClone }
})

it('matches the editable appearance formula for every bundled background', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_OVERLAY_APPEARANCE_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules, evaluateSharedModulesAsync } = require('../background/client/sharedFormulaModules')
    const { serialize, deserialize } = require('v8')
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const inputs = [null, 0, 1, 2, 3, 4, 5, 6, 7].map(overlayBackgroundType => ({ overlayBackgroundType, img: { logoWhite: 'white', logoBlack: 'black' } }))
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const results = await Promise.all(inputs.map(async input => ({ interpreted: evaluateSharedModules([DEFAULT_OVERLAY_APPEARANCE_MODULE], input), native: await evaluateSharedModulesAsync([DEFAULT_OVERLAY_APPEARANCE_MODULE], input) })))
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const result of results) { expect(result.interpreted.errors).toEqual({}); expect(result.native).toEqual(result.interpreted) }
        expect(results.map(result => result.native.outputs.overlayAppearance.backDark)).toEqual([false, false, true, true, true, true, true, false, true])
    } finally { if (!original) delete (globalThis as any).structuredClone }
})

it('compares layout versions with the editable module', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_LAYOUT_VERSIONS_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules, evaluateSharedModulesAsync } = require('../background/client/sharedFormulaModules')
    const { layoutVersionDiff } = require('./layoutVersionDiff')
    const layout = { name: 'New', htmlTemplate: 'one\ntwo', images: [{ name: '__proto__', value: 'new' }] }
    const previous = { name: 'Old', htmlTemplate: 'one\nold', images: [{ name: '__proto__', value: 'old' }] }
    const history = { undo: [previous], redo: [] }
    // ============================================================================
    // ACT
    // ============================================================================
    const result = evaluateSharedModules([DEFAULT_LAYOUT_VERSIONS_MODULE], { layoutVersionSource: { target: 'demo', layout, history } })
    const stages: string[] = []
    const { serialize, deserialize } = require('v8')
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const native = await evaluateSharedModulesAsync([DEFAULT_LAYOUT_VERSIONS_MODULE], { layoutVersionSource: { target: 'demo', layout, history } }, undefined, undefined, { timing: (stage: string) => stages.push(stage) })
    const first = (result.outputs.layoutVersions as any).versions.find((version: any) => version.first).id
    const second = (result.outputs.layoutVersions as any).versions.find((version: any) => version.second).id
    const afterUndo = evaluateSharedModules([DEFAULT_LAYOUT_VERSIONS_MODULE], { layoutVersionSource: { target: 'demo', layout: previous, history: { undo: [], redo: [layout] }, first, second } })
    if (!original) delete (globalThis as any).structuredClone
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.errors).toEqual({})
    expect(result.outputs.layoutVersions).toEqual(layoutVersionDiff(layout, history, undefined, undefined))
    expect(native.outputs.layoutVersions).toEqual(result.outputs.layoutVersions)
    expect(stages).toContain('module.layout-versions.native')
    expect(afterUndo.outputs.layoutVersions).toEqual(layoutVersionDiff(previous, { undo: [], redo: [layout] }, first, second))
})

it('upgrades only the unchanged previous Trader formula', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_TRADER_INVENTORY_MODULE, PREVIOUS_TRADER_FORMULA_SOURCE } = require('./defaultTraderInventoryModule')
    const previous = { ...DEFAULT_TRADER_INVENTORY_MODULE, source: PREVIOUS_TRADER_FORMULA_SOURCE }
    const edited = { ...previous, source: PREVIOUS_TRADER_FORMULA_SOURCE + '\n// user edit' }
    // ============================================================================
    // ACT
    // ============================================================================
    const upgraded = initialSharedModules([previous])[0]
    const retained = initialSharedModules([edited])[0]
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(upgraded.source).toBe(DEFAULT_TRADER_INVENTORY_MODULE.source)
    expect(retained.source).toBe(edited.source)
})

it('projects source values and rows equivalently in the catalog formula and native path', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFAULT_VARIABLES_CATALOG_MODULE } = require('./defaultFormulaModules')
    const { evaluateSharedModules, evaluateSharedModulesAsync } = require('../background/client/sharedFormulaModules')
    const { serialize, deserialize } = require('v8')
    const original = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!original) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const source = { values: { z: 3, alpha: 'text', obj: { value: 1 }, missing: undefined }, metadata: { alpha: { source: 'test', description: 'Text' } } }
    const stages: string[] = []
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const interpreted = evaluateSharedModules([DEFAULT_VARIABLES_CATALOG_MODULE], { streamSourceRecords: source })
        const native = await evaluateSharedModulesAsync([DEFAULT_VARIABLES_CATALOG_MODULE], { streamSourceRecords: source }, undefined, undefined, { timing: (stage: string) => stages.push(stage) })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(native.errors).toEqual({})
        expect(native.outputs.variablesCatalog).toEqual(interpreted.outputs.variablesCatalog)
        expect((native.outputs.variablesCatalog as any).rows).toEqual([{ name: 'alpha', value: 'text' }, { name: 'missing', value: '' }, { name: 'obj', value: '{"value":1}' }, { name: 'z', value: '3' }])
        expect(stages).toContain('module.variables-catalog.native')
    } finally { if (!original) delete (globalThis as any).structuredClone }
})
