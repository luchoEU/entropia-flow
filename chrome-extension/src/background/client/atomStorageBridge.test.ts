jest.mock('../../chrome/chromeStorageArea', () => ({
    LOCAL_STORAGE: { get: jest.fn(), set: jest.fn() },
    SYNC_STORAGE: { get: jest.fn(), set: jest.fn() },
}))

import { LOCAL_STORAGE, SYNC_STORAGE } from '../../chrome/chromeStorageArea'
import storage from './atomStorageBridge'
import { createInitialStreamState } from '../../stream/defaultLayouts'
import { compress } from '../../view/application/atoms/compressionUtils'
import { StreamDataBuilder } from './streamDataBuilder'
import { LEGACY_TRADER_FORMULA_SOURCE } from '../../stream/defaultTraderInventoryModule'
import { PRIOR_STANDARD_CHOOSER_HTML, STANDARD_CHOOSER_HTML } from '../../stream/chooserTemplate'

it('refreshes saved built-in metadata without changing editable copies', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    const old = { ...state.layouts['entropiaflow.history'], name: 'Entropia Flow Inventory History', author: 'Old', stared: true }
    state.layouts['entropiaflow.history'] = old
    state.layouts.copy = { ...old, readonly: false, author: 'Player' }
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.layouts['entropiaflow.history']).toMatchObject({ name: 'History', author: 'Entropia Flow', stared: true })
    expect(loaded.layouts.copy).toMatchObject({ name: 'Entropia Flow Inventory History', author: 'Player' })
})

it('installs Mining for existing connected clients and respects trash', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    const mining = state.layouts['entropiaflow.mining']
    delete state.layouts['entropiaflow.mining']
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    ;(LOCAL_STORAGE.set as jest.Mock).mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    const installed = await storage.loadStream()
    const name = installed.layouts['entropiaflow.mining']?.name
    const persisted = (LOCAL_STORAGE.set as jest.Mock).mock.calls.some(call => call[0] === 'stream' && call[1].layouts['entropiaflow.mining'])
    delete state.layouts['entropiaflow.mining']
    state.trashLayouts['entropiaflow.mining'] = mining
    const trashed = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(name).toBe('Mining')
    expect(persisted).toBe(true)
    expect(trashed.layouts['entropiaflow.mining']).toBeUndefined()
    expect(trashed.trashLayouts['entropiaflow.mining']).toBeDefined()
})

it('refreshes only the read-only connected Mining definition', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    state.layouts['entropiaflow.mining'] = { ...state.layouts['entropiaflow.mining'], htmlTemplate: 'old', roles: ['hunter'], images: [], layoutSpecification: 'old', stared: true }
    state.layouts.copy = { ...state.layouts['entropiaflow.mining'], readonly: false, htmlTemplate: 'custom' }
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    const readOnly = { ...loaded.layouts['entropiaflow.mining'] }
    state.layouts['entropiaflow.mining'] = { ...state.layouts['entropiaflow.mining'], readonly: false, htmlTemplate: 'custom builtin' }
    const editable = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(readOnly).toMatchObject({ name: 'Mining', roles: ['miner'], stared: true })
    expect(readOnly.htmlTemplate).toContain('data-mining-session')
    expect(readOnly.layoutSpecification).toContain('drops')
    expect(readOnly.images?.length).toBeGreaterThan(0)
    expect(loaded.layouts.copy.htmlTemplate).toBe('custom')
    expect(editable.layouts['entropiaflow.mining'].htmlTemplate).toBe('custom builtin')
})

it('persists the one-time Trader module upgrade', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    delete state.traderModuleInitialized
    state.modules = state.modules!.filter(module => module.id !== 'traderInventory')
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    ;(LOCAL_STORAGE.set as jest.Mock).mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.modules!.some(module => module.id === 'traderInventory')).toBe(true)
    expect(loaded.traderModuleInitialized).toBe(true)
    expect(LOCAL_STORAGE.set).toHaveBeenCalledWith('stream', expect.objectContaining({ traderModuleInitialized: true }))
})

it('preserves default modules deleted during the first session', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    const deleted = ['accountStatus', 'currentInventory', 'inventorySettings', 'gameLogEvents', 'gameLogStats', 'gameLogSummary', 'layoutNavigation', 'overlayAppearance', 'layoutVersions', 'hunterItems', 'variablesCatalog', 'crafterStatus']
    state.modules = state.modules!.filter(module => !deleted.includes(module.id))
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.modules!.map(module => module.id)).not.toEqual(expect.arrayContaining(deleted))
    expect(loaded.modules!.map(module => module.id)).toEqual(['inventoryChanges', 'traderInventory'])
})

it('upgrades an unchanged chooser and preserves an edited chooser', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    const chooser = state.layouts['entropiaflow.chooser']
    chooser.htmlTemplate = PRIOR_STANDARD_CHOOSER_HTML
    chooser.dependencies = []
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    const updated = loaded.layouts['entropiaflow.chooser']
    const upgradedHtml = updated.htmlTemplate
    updated.htmlTemplate = PRIOR_STANDARD_CHOOSER_HTML
    updated.cssTemplate += '\n/* user edit */'
    const retained = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(updated.dependencies).toContain('layoutNavigation')
    expect(upgradedHtml).toBe(STANDARD_CHOOSER_HTML)
    expect(STANDARD_CHOOSER_HTML).toContain('{{#__layoutError}}')
    expect(retained.layouts['entropiaflow.chooser'].htmlTemplate).toBe(PRIOR_STANDARD_CHOOSER_HTML)
    expect(retained.layouts['entropiaflow.chooser'].cssTemplate).toContain('/* user edit */')
})

it('uses the current Hunter Items template for a saved read-only definition', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    const original = state.layouts['entropiaflow.inventory-change']
    delete state.layouts['entropiaflow.inventory-change']
    state.layouts['entropiaflow.hunter-items'] = { ...original, name: 'Hunter Items', roles: ['hunter'], htmlTemplate: '<span hidden>old</span>', stared: true }
    state.view = ['entropiaflow.hunter-items']
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.view).toEqual(['entropiaflow.inventory-change'])
    expect(loaded.layouts['entropiaflow.inventory-change'].name).toBe('Inventory Change')
    expect(loaded.layouts['entropiaflow.inventory-change'].roles).toEqual(['crafter', 'hunter', 'fishing', 'miner'])
    expect(loaded.layouts['entropiaflow.inventory-change'].htmlTemplate).toBe(original.htmlTemplate)
    expect(loaded.layouts['entropiaflow.inventory-change'].stared).toBe(true)
})

it('loads the current read-only game-log and inventory layouts', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    const ids = ['entropiaflow.loot', 'entropiaflow.skills', 'entropiaflow.globals', 'entropiaflow.inventory']
    const expected = Object.fromEntries(ids.map(id => [id, state.layouts[id].formulaJavaScript]))
    for (const id of ids) state.layouts[id] = { ...state.layouts[id], formulaJavaScript: 'old', stared: true }
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    for (const id of ids) {
        expect(loaded.layouts[id].formulaJavaScript).toBe(expected[id])
        expect(loaded.layouts[id].stared).toBe(true)
    }
})

it('preserves an editable layout at the Hunter Items identifier', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    state.layouts['entropiaflow.inventory-change'] = { ...state.layouts['entropiaflow.inventory-change'], readonly: false, htmlTemplate: 'custom' }
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(state)
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.layouts['entropiaflow.inventory-change'].htmlTemplate).toBe('custom')
})

it('loads synced item settings together with local web metadata', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const web = { item: { data: { value: { type: 'Material', value: 1 } } }, usage: { data: { value: { refinings: [] } } } }
    ;(SYNC_STORAGE.get as jest.Mock).mockResolvedValue(compress({ map: { Ore: { reserveAmount: '2', notes: 'keep' } } }))
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue({ map: { Ore: { web, reserveAmount: 'stale', notes: 'stale', markup: { value: '99', unit: '%' } } } })
    // ============================================================================
    // ACT
    // ============================================================================
    const items = await storage.loadItems()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(items.map.Ore).toMatchObject({ reserveAmount: '2', notes: 'keep', web })
    expect(items.map.Ore.markup).toBeUndefined()
})

it('upgrades the unedited saved Trader formula through the extension builder load path', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    state.modules!.find(module => module.id === 'traderInventory')!.source = LEGACY_TRADER_FORMULA_SOURCE
    ;(SYNC_STORAGE.get as jest.Mock).mockResolvedValue(undefined)
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async (key: string) => key === 'stream' ? state : key === 'jotai-v1-inventory-availableCriteria' ? { name: [] } : undefined)
    const builder = new StreamDataBuilder(storage)
    builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [{ n: 'Ore', q: '1', v: '1', c: 'CARRIED' }] }] as any }] })
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.updateState('stream')
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.trader-owned-items']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect((result.renderData.commonData.traderInventory as any).owned[0].hidden).toEqual({ name: false, container: false, value: false, any: false })
    expect(state.modules!.find(module => module.id === 'traderInventory')!.source).toBe(LEGACY_TRADER_FORMULA_SOURCE)
})

it('orders a Trader refresh after an earlier preference save', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let release!: () => void
    let started!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const entered = new Promise<void>(resolve => { started = resolve })
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(undefined)
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementationOnce(async () => { started(); await blocked })
    // ============================================================================
    // ACT
    // ============================================================================
    const save = storage.saveTraderAction({ type: 'trader-hide-name', name: 'Ore', value: 'true' })
    await entered
    let refreshed = false
    const refresh = storage.saveTraderAction({ type: 'trader-refresh', name: 'Ore' }).then(() => { refreshed = true })
    await Promise.resolve()
    const beforeSave = refreshed
    release()
    await Promise.all([save, refresh])
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeSave).toBe(false)
    expect(refreshed).toBe(true)
    expect(LOCAL_STORAGE.set).toHaveBeenCalledWith('jotai-v1-inventory-hideCriteria', expect.objectContaining({ name: ['Ore'] }))
})

it('exposes shared Crafter recipes without session or budget data', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const values: Record<string, unknown> = {
        'craft-webData': { simpleBlueprintList: ['Widget Blueprint'], refreshedAt: 42 },
        'craft-blueprints': { 'Widget Blueprint': { user: { materials: [{ name: 'Ore', quantity: '2' }] }, session: { secret: true }, budget: { url: 'private' } } },
        'craft-stared': { list: ['Widget Blueprint'] },
    }
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async (key: string) => values[key])
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await storage.loadCrafterState()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual({ catalog: ['Widget Blueprint'], refreshedAt: 42, catalogError: undefined, favorites: ['Widget Blueprint'], blueprints: { 'Widget Blueprint': { web: undefined, user: { materials: [{ name: 'Ore', quantity: '2' }] } } } })
})

it('validates and saves Crafter recipe edits without removing other blueprint data', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const stored: Record<string, any> = { 'craft-blueprints': { 'Widget Blueprint': { chain: 'parent', web: { cached: true } } } }
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async (key: string) => stored[key])
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementation(async (key: string, value: unknown) => { stored[key] = value })
    // ============================================================================
    // ACT
    // ============================================================================
    await storage.saveCrafterAction({ type: 'crafter-recipe-save', name: 'Widget Blueprint', value: JSON.stringify([{ name: ' Ore ', quantity: '2' }]) })
    const saved = JSON.parse(JSON.stringify(stored['craft-blueprints']))
    const invalid = storage.saveCrafterAction({ type: 'crafter-recipe-save', name: 'Widget Blueprint', value: JSON.stringify([{ name: 'Ore', quantity: '-1' }]) })
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(invalid).rejects.toThrow()
    expect(stored['craft-blueprints']).toEqual(saved)
    expect(saved['Widget Blueprint']).toEqual({ chain: 'parent', web: { cached: true }, user: { materials: [{ name: 'Ore', quantity: '2' }] } })
})

it('downloads three recipes concurrently and preserves all results and edits', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const loader = await import('../../web/loader')
    const itemLoad = jest.spyOn(storage, 'loadCrafterMaterial').mockResolvedValue(undefined)
    const releases = new Map<string, () => void>()
    const started: string[] = []
    let active = 0, maxActive = 0
    const request = jest.spyOn(loader, 'loadFromWebMultiple').mockImplementation(async function* (names: string[]) {
        const name = names[0]; started.push(name); maxActive = Math.max(maxActive, ++active)
        await new Promise<void>(resolve => releases.set(name, resolve))
        active--
        yield { data: { value: { item: { name }, materials: [] } } } as any
    })
    const stored: Record<string, any> = { 'craft-blueprints': { A: { user: { materials: [{ name: 'Ore', quantity: '2' }] } } } }
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async (key: string) => stored[key])
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementation(async (key: string, value: unknown) => { stored[key] = value })
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = ['A', 'B', 'C', 'D', 'A'].map(name => storage.saveCrafterAction({ type: 'crafter-recipe-load', name }))
        while (started.length < 3) await new Promise(resolve => setTimeout(resolve, 0))
        const first = [...started]
        releases.get('A')!()
        while (!releases.has('D')) await new Promise(resolve => setTimeout(resolve, 0))
        for (const name of ['B', 'C', 'D']) releases.get(name)!()
        await Promise.all(pending)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first).toEqual(['A', 'B', 'C'])
        expect(started).toEqual(['A', 'B', 'C', 'D'])
        expect(maxActive).toBe(3)
        expect(Object.keys(stored['craft-blueprints']).sort()).toEqual(['A', 'B', 'C', 'D'])
        expect(stored['craft-blueprints'].A.user.materials[0].quantity).toBe('2')
    } finally { request.mockRestore(); itemLoad.mockRestore() }
})

it('exposes queue state and removes filtered-out work before it starts', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const loader = await import('../../web/loader')
    const releases = new Map<string, () => void>(), started: string[] = []
    const request = jest.spyOn(loader, 'loadFromWebMultiple').mockImplementation(async function* (names: string[]) {
        const name = names[0]; started.push(name)
        await new Promise<void>(resolve => releases.set(name, resolve))
        yield { data: { value: { item: { name }, materials: [{ name: 'Ore', quantity: 1 }] } } } as any
    })
    const stored: Record<string, any> = { 'craft-blueprints': {}, 'craft-webData': { simpleBlueprintList: ['A', 'B', 'C', 'D'] } }
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async (key: string) => stored[key])
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementation(async (key: string, value: unknown) => { stored[key] = value })
    const changed = jest.fn(), owner = '11111111-1111-4111-8111-111111111111'
    storage.setCrafterQueueChanged(changed)
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveCrafterAction({ type: 'crafter-queue-set', name: owner, value: JSON.stringify(['A', 'B', 'C', 'D']) })
        while (started.length < 3) await new Promise(resolve => setTimeout(resolve, 0))
        const state = await storage.loadCrafterState()
        await storage.saveCrafterAction({ type: 'crafter-queue-set', name: owner, value: JSON.stringify(['A', 'B', 'C']) })
        for (const name of ['A', 'B', 'C']) releases.get(name)!()
        while (Object.values((await storage.loadCrafterState())?.recipeLoads ?? {}).some(value => value !== 'failed')) await new Promise(resolve => setTimeout(resolve, 0))
        await storage.saveCrafterAction({ type: 'crafter-queue-set', name: owner, value: '[]' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(state?.recipeLoads).toEqual({ A: 'loading', B: 'loading', C: 'loading', D: 'queued' })
        expect(started).toEqual(['A', 'B', 'C'])
        expect(changed).toHaveBeenCalled()
        expect(Object.keys(stored['craft-blueprints']).sort()).toEqual(['A', 'B', 'C'])
    } finally { storage.setCrafterQueueChanged(() => {}); request.mockRestore() }
})

it('does not automatically repeat failed downloads and allows an explicit retry', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const loader = await import('../../web/loader')
    const itemLoad = jest.spyOn(storage, 'loadCrafterMaterial').mockResolvedValue(undefined)
    let calls = 0
    const request = jest.spyOn(loader, 'loadFromWebMultiple').mockImplementation(async function* () {
        if (++calls === 1) yield { errors: [{ message: 'offline', href: '' }] }
        else yield { data: { value: { item: { name: 'A' }, materials: [{ name: 'Ore', quantity: 1 }] } } } as any
    })
    const stored: Record<string, any> = { 'craft-blueprints': {}, 'craft-webData': { simpleBlueprintList: ['A'] } }
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async (key: string) => stored[key])
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementation(async (key: string, value: unknown) => { stored[key] = value })
    const owner = '44444444-4444-4444-8444-444444444444', action = { type: 'crafter-queue-set', name: owner, value: '["A"]' }
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveCrafterAction(action)
        while (Object.values((await storage.loadCrafterState())?.recipeLoads ?? {}).some(value => value !== 'failed')) await new Promise(resolve => setTimeout(resolve, 0))
        await storage.saveCrafterAction(action)
        const beforeRetry = calls
        await storage.saveCrafterAction({ type: 'crafter-recipe-load', name: 'A' })
        await storage.saveCrafterAction({ ...action, value: '[]' })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRetry).toBe(1)
        expect(calls).toBe(2)
        expect(stored['craft-blueprints'].A.web.blueprint.data.value.materials).toHaveLength(1)
        expect(stored['craft-blueprints'].A.web.blueprint.errors).toBeUndefined()
        expect(itemLoad.mock.calls.map(([name]) => name)).toEqual(['Ore', 'A'])
    } finally { request.mockRestore(); itemLoad.mockRestore() }
})

it('retains a cached recipe and its edits when a Crafter refresh fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const loader = await import('../../web/loader')
    const request = jest.spyOn(loader, 'loadFromWebMultiple').mockImplementation(async function* () { yield { errors: [{ message: 'offline', href: '' }] } })
    const stored: Record<string, any> = { 'craft-blueprints': { 'Widget Blueprint': { user: { materials: [{ name: 'Ore', quantity: '2' }] }, web: { blueprint: { data: { value: { name: 'Widget Blueprint' } } } } } } }
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async (key: string) => stored[key])
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementation(async (key: string, value: unknown) => { stored[key] = value })
    // ============================================================================
    // ACT
    // ============================================================================
    const result = storage.saveCrafterAction({ type: 'crafter-recipe-load', name: 'Widget Blueprint' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('Blueprint unavailable')
    expect(stored['craft-blueprints']['Widget Blueprint'].web.blueprint.data.value.name).toBe('Widget Blueprint')
    expect(stored['craft-blueprints']['Widget Blueprint'].web.blueprint.errors[0].message).toBe('offline')
    expect(stored['craft-blueprints']['Widget Blueprint'].user.materials[0].quantity).toBe('2')
    request.mockRestore()
})

it('validates item overrides while preserving markup and cached data', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = compress({ map: { Ore: { markup: { value: '120', unit: '%' }, notes: 'keep' } } })
    ;(SYNC_STORAGE.get as jest.Mock).mockResolvedValue(previous)
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue({ map: { Ore: { web: { item: { data: { value: { type: 'Ore', value: 0.1 } } } } } } })
    ;(LOCAL_STORAGE.set as jest.Mock).mockResolvedValue(undefined)
    ;(SYNC_STORAGE.set as jest.Mock).mockResolvedValue(undefined)
    // ============================================================================
    // ACT
    // ============================================================================
    await storage.saveCrafterItemAction({ type: 'crafter-item-override', name: 'Ore', value: '0.25', unit: 'Ore' })
    const calls = (LOCAL_STORAGE.set as jest.Mock).mock.calls
    const result = calls[calls.length - 1][1]
    const invalid = storage.saveCrafterItemAction({ type: 'crafter-item-override', name: 'Ore', value: '-1', unit: 'Ore' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(invalid).rejects.toThrow('non-negative')
    expect(result.map.Ore).toMatchObject({ markup: { value: '120', unit: '%' }, notes: 'keep', user: { name: 'Ore', type: 'Ore', value: 0.25 }, web: { item: { data: { value: { type: 'Ore' } } } } })
})

it('does not overwrite unmigrated Crafter favorites from an overlay action', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    ;(LOCAL_STORAGE.get as jest.Mock).mockResolvedValue(undefined)
    ;(LOCAL_STORAGE.set as jest.Mock).mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    const result = storage.saveCrafterAction({ type: 'crafter-favorite', name: 'Widget Blueprint' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('Open the extension')
    expect(LOCAL_STORAGE.set).not.toHaveBeenCalled()
})

it('retains the cached Crafter catalog after a failed refresh and replaces it on retry', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const catalogLoader = await import('../../web/nexus.background')
    const request = jest.spyOn(catalogLoader, 'loadBlueprintList').mockResolvedValueOnce(undefined).mockResolvedValueOnce(['New Blueprint'])
    const stored: Record<string, any> = { 'craft-webData': { simpleBlueprintList: ['Cached Blueprint'], refreshedAt: 42 } }
    ;(LOCAL_STORAGE.get as jest.Mock).mockImplementation(async (key: string) => stored[key])
    ;(LOCAL_STORAGE.set as jest.Mock).mockImplementation(async (key: string, value: unknown) => { stored[key] = value })
    // ============================================================================
    // ACT
    // ============================================================================
    await expect(storage.saveCrafterAction({ type: 'crafter-catalog-refresh', name: 'catalog' })).rejects.toThrow()
    const stale = { ...stored['craft-webData'] }
    await storage.saveCrafterAction({ type: 'crafter-catalog-refresh', name: 'catalog' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(stale).toMatchObject({ simpleBlueprintList: ['Cached Blueprint'], refreshedAt: 42, catalogError: expect.any(String) })
    expect(stored['craft-webData'].simpleBlueprintList).toEqual(['New Blueprint'])
    expect(stored['craft-webData'].catalogError).toBeUndefined()
    request.mockRestore()
})
