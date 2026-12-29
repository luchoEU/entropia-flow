import { describe, expect, test } from "@jest/globals"
import MockApiStorage from "../../chrome/mockApiStorage"
import { emptyTemporalValue } from "../../common/state"
import { StreamDataBuilder, IApiStorage } from "./streamDataBuilder"

import { WebSocketStateCode } from './webSocketInterface'
import { Feature } from "../../view/application/state/settings"
import { exportToSavedLayout, layoutRenderContext, savedToExportLayout, scopeLayoutSnapshot } from '../../stream/data.convert'
import globalsLayout from "../../view/application/helpers/layout/globals.entropiaflow.layout.json"
import skillsLayout from "../../view/application/helpers/layout/skills.entropiaflow.layout.json"
import huntLayout from "../../view/application/helpers/layout/hunt.entropiaflow.layout.json"
import historyLayout from "../../view/application/helpers/layout/collector-history.entropiaflow.layout.json"
import crafterLayout from "../../view/application/helpers/layout/crafter-blueprints.entropiaflow.layout.json"
import ownedLayout from "../../view/application/helpers/layout/trader-owned-items.entropiaflow.layout.json"
import { OwnedPending } from '../../stream/ownedPending'
import { STANDARD_CHOOSER_FORMULA } from '../../stream/chooserTemplate'
import { DEFAULT_INVENTORY_CHANGES_MODULE, DEFAULT_INVENTORY_SETTINGS_MODULE, initialSharedModules } from '../../stream/defaultFormulaModules'
import { evaluateSharedModules } from './sharedFormulaModules'
import { renderHtmlTemplate } from '../../stream/template'
import { createInitialStreamState } from '../../stream/defaultLayouts'
import { serialize, deserialize } from 'v8'
import * as nativeLayoutEvaluator from './nativeLayoutEvaluator'
import { DEFAULT_TRADER_INVENTORY_MODULE } from '../../stream/defaultTraderInventoryModule'
import * as compactCopyModule from '../../stream/compactCopy'
const { definitionSystemLayout } = require('../../../../win-client-app/src/definitionLayout')
const { definitionSwitchPreview } = require('../../../../win-client-app/src/editorOpen')

// Test adapters supply the same module contracts used by the built-in Hunting layout.
const huntingDependencies = [
    initialSharedModules().find(module => module.id === 'overlayAppearance')!,
    { id: 'inventorySettings', name: 'Inventory settings', dependencies: [], source: 'var markupSettings = {};' },
    { id: 'accountStatus', name: 'Account', dependencies: [], source: 'var statusMessage = "ready";' },
    { id: 'currentInventory', name: 'Current inventory', dependencies: [], source: "var snapshotTime = typeof inventoryTime === 'undefined' ? null : inventoryTime;" },
    { id: 'gameLogSummary', name: 'Game-log summary', dependencies: [], source: 'var lootTotals = loot; var skillGains = []; var summarySourceAvailable = true;' },
    { id: 'gameLogStats', name: 'Game-log statistics', dependencies: [], source: 'var statistics = { damageInflicted: damageInflicted, targetDodgedAttack: targetDodgedAttack, targetEvadedAttack: targetEvadedAttack, lootStats: lootStats, killsStats: killsStats }; var statsSourceAvailable = true;' },
]

test('evaluates active layout modules and their dependencies without unrelated modules', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    api.traderSourceMode = 'standalone'
    api.loadStreamMock.mockResolvedValue({ layouts: { active: { name: 'Active', dependencies: ['result'], htmlTemplate: '{{result.value}}' }, other: { name: 'Other', dependencies: ['unused'], htmlTemplate: '{{unused.value}}' } }, modules: [
        { id: 'base', name: 'Base', dependencies: [], source: 'var value = 4;' },
        { id: 'result', name: 'Result', dependencies: ['base'], source: 'var value = base.value + 1;' },
        { id: 'unused', name: 'Unused', dependencies: [], source: 'var value = 9;' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const first = await builder.getVariablesAndData(undefined, undefined, new Set(['active']))
    const next = await builder.getVariablesAndData(undefined, undefined, new Set(['other']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.renderData.commonData.result).toMatchObject({ value: 5 })
    expect(first.renderData.commonData.base).toMatchObject({ value: 4 })
    expect(first.renderData.commonData.unused).toBeUndefined()
    expect(next.renderData.commonData.unused).toMatchObject({ value: 9 })
    expect(next.renderData.commonData.result).toBeUndefined()
})

test('retains all modules for an unrecognized layout formula', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    api.traderSourceMode = 'standalone'
    api.loadStreamMock.mockResolvedValue({ layouts: { active: { name: 'Custom', formulaJavaScript: 'return { x: 1 };', htmlTemplate: '{{x}}' } }, modules: [{ id: 'extra', name: 'Extra', dependencies: [], source: 'var value = 9;' }] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['active']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.renderData.commonData.extra).toMatchObject({ value: 9 })
})

test('publishes catalog inputs needed to update a catalog-consuming layout locally', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    const definition = definitionSystemLayout()
    builder._builderState = { usedLayouts: ['definition'], layouts: { definition }, computed: { definition: { usedVariables: ['targetId', 'sections'] } } }
    const state = Object.fromEntries([['layoutSnapshotIds', 'original'], ['definitionFixedTarget', '1'], ['__proto__', { marker: true }]])
    builder._overlayInstances = { one: { definitionId: 'definition', state }, two: { definitionId: 'definition', state: { layoutSnapshotIds: 'copy' } } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const catalog = [{ id: 'original', name: 'Original' }, { id: 'copy', name: 'Copy' }]
    const snapshots = { original: { definitionId: 'original', data: { value: 1 } } }
    const data = { layouts: { definition }, layoutData: { 'overlay:one': { __definitionId: 'definition', ...state, layoutCatalog: catalog, layoutSnapshots: snapshots, targetId: 'original', sections: [] }, 'overlay:two': { __definitionId: 'definition', layoutSnapshotIds: 'copy', layoutCatalog: catalog, layoutSnapshots: snapshots, targetId: 'copy', sections: [] } }, commonData: {} }
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient(data)
    // ============================================================================
    // ASSERT
    // ============================================================================
    const published = builder.sendClientData.mock.calls[0][0].layoutData['overlay:one']
    expect(published.layoutCatalog).toEqual(catalog)
    expect(published.layoutSnapshots).toEqual(snapshots)
    expect(published.layoutSnapshotIds).toBe('original')
    expect(published.definitionFixedTarget).toBe('1')
    expect(Object.getPrototypeOf(published)).toBe(Object.prototype)
    expect(Object.prototype.hasOwnProperty.call(published, '__proto__')).toBe(true)
    expect(builder.sendClientData.mock.calls[0][0].layoutData['overlay:two'].layoutSnapshotIds).toBe('copy')
    expect(builder.sendClientData.mock.calls[0][0].layoutData['overlay:two'].definitionFixedTarget).toBeUndefined()
})

test('the published styled Definition can project both target switches', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    const definition = definitionSystemLayout()
    const id = 'entropiaflow.layout-definition'
    api.loadLastMock.mockResolvedValue({})
    api.loadItemsMock.mockResolvedValue({})
    api.loadStreamMock.mockResolvedValue({ layouts: { [id]: definition, a: { name: 'Original', readonly: true }, b: { name: 'Copy', clonedFrom: 'a' } }, modules: [] })
    api.loadOverlay = async () => undefined
    api.saveOverlay = async () => {}
    const builder = new StreamDataBuilder(api) as any
    builder.directEvaluation = true
    await builder.updateState('stream')
    await builder.registerOverlay('one', id, { layoutSnapshotIds: 'a', definitionFixedTarget: '1' })
    await builder.registerOverlay('two', id, { layoutSnapshotIds: 'a', definitionFixedTarget: '1' })
    builder.setUsedLayouts([id])
    builder.setLayoutStyles({ [id]: ':root{color:red}' })
    const rendered = await builder.getVariablesAndData(undefined, undefined, new Set([id]))
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    await builder.sendDataToClient(rendered.renderData)
    const published = builder.sendClientData.mock.calls[0][0]
    const data = published.layoutData['overlay:one']
    // ============================================================================
    // ACT
    // ============================================================================
    const copy = definitionSwitchPreview(published.layouts[id], data, { layoutSnapshotIds: 'b' }, undefined, published.commonData.__definitionPreviewCatalog, published.commonData.__definitionPreviewSnapshots)
    const original = copy && definitionSwitchPreview(published.layouts[id], copy, { layoutSnapshotIds: 'a' }, undefined, published.commonData.__definitionPreviewCatalog, published.commonData.__definitionPreviewSnapshots)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(copy?.targetId).toBe('b')
    expect(copy?.fixedTarget).toBe(true)
    expect(copy?.readonly).toBe(false)
    expect(original?.targetId).toBe('a')
    expect(original?.readonly).toBe(true)
    expect(published.commonData.__definitionPreviewCatalog).toHaveLength(3)
    expect(data.layoutCatalog).toBeUndefined()
    expect(published.layoutData['overlay:two'].layoutCatalog).toBeUndefined()
    expect(published.layoutData['overlay:two'].layoutSnapshotIds).toBe('a')
    expect(data.layoutSnapshots).toBeUndefined()
    expect(published.layoutData['overlay:two'].layoutSnapshots).toBeUndefined()
    expect(Object.keys(published.commonData.__definitionPreviewSnapshots)).toEqual(expect.arrayContaining(['a', 'b']))
    expect(copy?.sections.find((section: any) => section.key === 'variables').variables.rowStatus).not.toBe('Loading variables…')
})

test('compacts preview data for an unchanged editable Definition copy', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'definition-copy'
    const definition = { ...definitionSystemLayout(), readonly: false, clonedFrom: 'entropiaflow.layout-definition' }
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id], layouts: { [id]: definition }, computed: { [id]: { usedVariables: ['sections'] } } }
    builder._overlayInstances = { one: { definitionId: id, state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const large = 'representative inventory value '.repeat(2000)
    const snapshots = { a: { definitionId: 'a', data: { large }, referencedVariables: [{ name: 'inventory', copyValue: large }] } }
    const catalog = [{ id: 'a', name: 'Example' }]
    const compact = jest.spyOn(compactCopyModule, 'compactCopy').mockResolvedValue({ value: 'compressed', compressed: true })
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient({ layouts: { [id]: definition }, commonData: {}, layoutData: { 'overlay:one': { __definitionId: id, layoutCatalog: catalog, layoutSnapshots: snapshots, sections: [] } } })
    const published = builder.sendClientData.mock.calls[0][0]
    compact.mockRestore()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published.layoutData['overlay:one'].layoutSnapshots).toBeUndefined()
    expect(published.layoutData['overlay:one'].layoutCatalog).toBeUndefined()
    expect(published.commonData.__definitionPreviewCatalog).toEqual(catalog)
    expect(published.commonData.__definitionPreviewSnapshots.a).toEqual({ definitionId: 'a', referencedVariables: [{ name: 'inventory', copyValue: 'compressed', copyCompressed: true }] })
    expect(snapshots.a.data.large).toBe(large)
})

test('keeps action busy state per overlay without persisting it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    const saved = new Map<string, any>()
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: "return { busy: typeof layoutActionBusy === 'undefined' ? '' : layoutActionBusy };" } }, modules: [] })
    saved.set('one', { definitionId: 'demo', state: { layoutActionBusy: '1' }, backgroundType: 0 })
    api.loadOverlay = async (id: string) => saved.get(id)
    api.saveOverlay = async (id: string, value: any) => { saved.set(id, JSON.parse(JSON.stringify(value))) }
    const builder = new StreamDataBuilder(api) as any
    builder.directEvaluation = true
    await builder.updateState('stream')
    await builder.registerOverlay('one', 'demo')
    await builder.registerOverlay('two', 'demo')
    // ============================================================================
    // ACT
    // ============================================================================
    builder.setOverlayActionBusy('one', true)
    await builder.changeOverlayState('one', 'other', 'saved')
    const data = (await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))).renderData.layoutData
    const persisted = saved.get('one')
    builder.unregisterOverlay('one')
    await builder.registerOverlay('one', 'demo')
    const reopened = (await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))).renderData.layoutData['overlay:one']
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(data['overlay:one'].busy).toBe('1')
    expect(data['overlay:two'].busy).toBe('')
    expect(persisted.state).toEqual({ other: 'saved' })
    expect(reopened.busy).toBe('')
})

test('retains an explicitly referenced Definition catalog in overlay data', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id], layouts: { [id]: { formulaJavaScript: 'return layoutCatalog' } }, computed: { [id]: { usedVariables: ['layoutCatalog'] } } }
    builder._overlayInstances = { one: { definitionId: id, state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const catalog = [{ id: 'one' }]
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient({ layouts: {}, commonData: {}, layoutData: { 'overlay:one': { __definitionId: id, layoutCatalog: catalog } } })
    // ============================================================================
    // ASSERT
    // ============================================================================
    const published = builder.sendClientData.mock.calls[0][0]
    expect(published.layoutData['overlay:one'].layoutCatalog).toEqual(catalog)
    expect(published.commonData.__definitionPreviewCatalog).toBeUndefined()
})

test('retains explicitly referenced Definition snapshots in the overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const definition = { ...definitionSystemLayout(), htmlTemplate: definitionSystemLayout().htmlTemplate + '{{layoutSnapshots.a}}' }
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id], layouts: { [id]: definition }, computed: { [id]: { usedVariables: ['layoutSnapshots.a', 'sections'] } } }
    builder._overlayInstances = { one: { definitionId: id, state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const snapshots = { a: { definitionId: 'a', data: { value: 1 } } }
    // ============================================================================
    // ACT
    // ============================================================================
    const sections = [{ key: 'variables', expanded: false, variables: { rows: [{ name: 'kept' }] } }]
    await builder.sendDataToClient({ layouts: { [id]: definition }, commonData: {}, layoutData: { 'overlay:one': { __definitionId: id, layoutSnapshots: snapshots, sections } } })
    const published = builder.sendClientData.mock.calls[0][0]
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published.layoutData['overlay:one'].layoutSnapshots).toEqual(snapshots)
    expect(published.layoutData['overlay:one'].sections).toEqual(sections)
    expect(published.commonData.__definitionPreviewSnapshots).toBeUndefined()
})

test('shares repeated large Definition copy values without mutating snapshots', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const definition = definitionSystemLayout()
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id], layouts: { [id]: definition }, computed: { [id]: { usedVariables: ['sections'] } } }
    builder._overlayInstances = { one: { definitionId: id, state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const value = 'large-copy-'.repeat(2000)
    const snapshots = Object.fromEntries(['a', 'b'].map(key => [key, { definitionId: key, referencedVariables: [{ name: key, copyValue: value }] }]))
    const encode = jest.spyOn(compactCopyModule, 'compactCopy').mockResolvedValue({ value, compressed: true })
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient({ layouts: { [id]: definition }, commonData: {}, layoutData: { 'overlay:one': { __definitionId: id, layoutSnapshots: snapshots, sections: [] } } })
    const published = builder.sendClientData.mock.calls[0][0]
    encode.mockRestore()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published.commonData.__definitionPreviewCopies).toEqual([value])
    expect(published.commonData.__definitionPreviewSnapshots.a.referencedVariables[0]).toMatchObject({ copyValueRef: 0, copyCompressed: true })
    expect(published.commonData.__definitionPreviewSnapshots.b.referencedVariables[0].copyValue).toBeUndefined()
    expect(snapshots.a.referencedVariables[0].copyValue).toBe(value)
})

test('preserves a layout consumer of the reserved copy catalog name', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const definition = definitionSystemLayout()
    const custom = { formulaJavaScript: 'return { value: __definitionPreviewCopies };' }
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id, 'custom'], layouts: { [id]: definition, custom }, computed: { [id]: { usedVariables: ['sections'] }, custom: { usedVariables: ['__definitionPreviewCopies'] } } }
    builder._overlayInstances = { one: { definitionId: id, state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const value = 'large-copy-'.repeat(2000)
    const snapshots = Object.fromEntries(['a', 'b'].map(key => [key, { definitionId: key, referencedVariables: [{ name: key, copyValue: value }] }]))
    const encode = jest.spyOn(compactCopyModule, 'compactCopy').mockResolvedValue({ value, compressed: true })
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient({ layouts: { [id]: definition, custom }, commonData: {}, layoutData: { 'overlay:one': { __definitionId: id, layoutSnapshots: snapshots, sections: [] } } })
    const published = builder.sendClientData.mock.calls[0][0]
    encode.mockRestore()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published.commonData.__definitionPreviewCopies).toBeUndefined()
    expect(published.commonData.__definitionPreviewSnapshots.a.referencedVariables[0].copyValue).toBe(value)
})

test('does not copy catalog and snapshot inputs into unrelated active layouts', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const definition = definitionSystemLayout()
    const normal = { formulaJavaScript: 'return { label: "ordinary" };' }
    const consumer = { formulaJavaScript: 'return { label: layoutSnapshots.a.value };' }
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id, 'normal', 'consumer'], layouts: { [id]: definition, normal, consumer }, computed: { [id]: { usedVariables: ['sections'] }, normal: { usedVariables: ['label'] }, consumer: { usedVariables: ['layoutSnapshots.a.value', 'label'] } } }
    builder._overlayInstances = { one: { definitionId: id, state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const snapshots = { a: { definitionId: 'a', value: 'kept', referencedVariables: [] } }, catalog = [{ id: 'a' }]
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient({ layouts: { [id]: definition, normal, consumer }, commonData: {}, layoutData: {
        'overlay:one': { __definitionId: id, layoutCatalog: catalog, layoutSnapshots: snapshots, sections: [] },
        normal: { label: 'ordinary', layoutCatalog: catalog, layoutSnapshots: snapshots },
        consumer: { label: 'custom', layoutCatalog: catalog, layoutSnapshots: snapshots },
    } })
    const published = builder.sendClientData.mock.calls[0][0]
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published.layoutData.normal).toEqual({ label: 'ordinary' })
    expect(published.layoutData.consumer.layoutSnapshots.a.value).toBe('kept')
    expect(published.layoutData.consumer.layoutCatalog).toBeUndefined()
    expect(published.commonData.__definitionPreviewSnapshots).toBeDefined()
})

test('does not introduce shared snapshot data when a layout uses the reserved name', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const definition = definitionSystemLayout()
    const custom = { formulaJavaScript: 'return { value: __definitionPreviewSnapshots };' }
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id, 'custom'], layouts: { [id]: definition, custom }, computed: { [id]: { usedVariables: ['sections'] }, custom: { usedVariables: ['__definitionPreviewSnapshots'] } } }
    builder._overlayInstances = { one: { definitionId: id, state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const snapshots = { a: { definitionId: 'a', referencedVariables: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient({ layouts: { [id]: definition, custom }, commonData: {}, layoutData: { 'overlay:one': { __definitionId: id, layoutSnapshots: snapshots, sections: [] } } })
    const published = builder.sendClientData.mock.calls[0][0]
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published.commonData.__definitionPreviewSnapshots).toBeUndefined()
    expect(published.layoutData['overlay:one'].layoutSnapshots).toEqual(snapshots)
})

test('does not mix different Definition snapshot collections', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const definition = definitionSystemLayout()
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id], layouts: { [id]: definition }, computed: { [id]: { usedVariables: ['sections'] } } }
    builder._overlayInstances = { one: { definitionId: id, state: {} }, two: { definitionId: id, state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const first = { a: { definitionId: 'a', referencedVariables: [] } }
    const second = { b: { definitionId: 'b', referencedVariables: [] } }
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient({ layouts: { [id]: definition }, commonData: {}, layoutData: { 'overlay:one': { __definitionId: id, layoutSnapshots: first, sections: [] }, 'overlay:two': { __definitionId: id, layoutSnapshots: second, sections: [] } } })
    const published = builder.sendClientData.mock.calls[0][0]
    const shared = published.commonData.__definitionPreviewSnapshots
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published.layoutData['overlay:one'].layoutSnapshots ?? shared).toEqual(first)
    expect(published.layoutData['overlay:two'].layoutSnapshots ?? shared).toEqual(second)
    expect([published.layoutData['overlay:one'].layoutSnapshots, published.layoutData['overlay:two'].layoutSnapshots].filter(Boolean)).toHaveLength(1)
})

test.each(['entropiaflow.layout-definition', 'definition-copy'])('prefetches the clone family for an associated Definition overlay %s', async id => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    api.loadLastMock.mockResolvedValue({})
    api.loadItemsMock.mockResolvedValue({})
    const definition = { ...definitionSystemLayout(), ...(id === 'definition-copy' ? { clonedFrom: 'entropiaflow.layout-definition', readonly: false } : {}) }
    api.loadStreamMock.mockResolvedValue({ layouts: { [id]: definition, a: { name: 'Original' }, b: { name: 'Copy', clonedFrom: 'a' }, other: { name: 'Unrelated' } }, modules: [] })
    api.loadOverlay = async () => undefined
    api.saveOverlay = async () => {}
    const builder = new StreamDataBuilder(api) as any
    builder.directEvaluation = true
    await builder.updateState('stream')
    await builder.registerOverlay('definition', id, { layoutSnapshotIds: 'a', layoutSnapshotKey: 'overlay:source' })
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set([id]))
    // ============================================================================
    // ASSERT
    // ============================================================================
    const snapshots = renderData.layoutData['overlay:definition'].layoutSnapshots
    expect(Object.keys(snapshots)).toEqual(expect.arrayContaining(['a', 'b']))
    expect(snapshots.other).toBeUndefined()
})

test('publishes compact switch snapshots for the bundled Definition without changing custom snapshot consumers', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const definition = definitionSystemLayout()
    const custom = { formulaJavaScript: 'return { selected: layoutSnapshots.a.data.large };' }
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id, 'custom'], layouts: { [id]: definition, custom }, computed: { [id]: { usedVariables: ['sections'] }, custom: { usedVariables: ['selected'] } } }
    builder._overlayInstances = { definition: { definitionId: id, state: { layoutSnapshotIds: 'a' } }, custom: { definitionId: 'custom', state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const snapshots = { a: { definitionId: 'a', data: { large: 'x'.repeat(100000) }, variables: [{ name: 'large', value: 'x'.repeat(100000) }], referencedVariables: [{ name: 'large', value: 'x', copyValue: 'full value', source: 'local' }], state: { setting: 1 } } }
    const data = { layouts: { [id]: definition, custom }, commonData: {}, layoutData: { 'overlay:definition': { __definitionId: id, layoutSnapshots: snapshots, sections: [] }, 'overlay:custom': { __definitionId: 'custom', layoutSnapshots: snapshots, selected: 1 } } }
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient(data)
    const published = builder.sendClientData.mock.calls[0][0]
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published.layoutData['overlay:definition'].layoutSnapshots).toBeUndefined()
    expect(published.commonData.__definitionPreviewSnapshots.a).toEqual({ definitionId: 'a', referencedVariables: snapshots.a.referencedVariables })
    expect(published.layoutData['overlay:custom'].layoutSnapshots).toEqual(snapshots)
    expect(JSON.stringify(published.layoutData['overlay:definition']).length).toBeLessThan(1000)
})

test('does not publish repeated uncompressed large copy values in Definition previews or sections', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const definition = definitionSystemLayout()
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id], layouts: { [id]: definition }, computed: { [id]: { usedVariables: ['sections'] } } }
    builder._overlayInstances = { definition: { definitionId: id, state: { layoutSnapshotIds: 'a' } } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const row = { name: 'large', value: 'shown', copyValue: 'inventory'.repeat(20000), source: 'local' }
    const encode = jest.spyOn(compactCopyModule, 'compactCopy').mockResolvedValue({ value: 'compressed-value', compressed: true })
    const data = { layouts: { [id]: definition }, commonData: {}, layoutData: { 'overlay:definition': { __definitionId: id, layoutSnapshots: { a: { definitionId: 'a', referencedVariables: [row] } }, sections: [{ key: 'variables', expanded: true, variables: { rows: [row] } }] } } }
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient(data)
    const payload = builder.sendClientData.mock.calls[0][0]
    const published = payload.layoutData['overlay:definition']
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(payload.commonData.__definitionPreviewSnapshots.a.referencedVariables[0].copyCompressed).toBe(true)
    expect(published.sections[0].variables.rows[0].copyCompressed).toBe(true)
    expect(JSON.stringify(published).length).toBeLessThan(10000)
    expect(row.copyValue).toHaveLength(180000)
    encode.mockRestore()
})

test('omits hidden Definition payloads while retaining expanded and customized sections', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const id = 'entropiaflow.layout-definition'
    const definition = definitionSystemLayout()
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: [id], layouts: { [id]: definition }, computed: { [id]: { usedVariables: ['sections'] } } }
    builder._overlayInstances = { one: { definitionId: id, state: {} } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const row = { name: 'large', value: 'short', copyValue: 'data'.repeat(1000), source: 'local' }
    const sections = [{ key: 'variables', expanded: false, variables: { rows: [row], columns: [] } }, { key: 'javascript', expanded: false, source: { highlighted: 'source'.repeat(1000) } }, { key: 'css', expanded: true, source: { highlighted: 'visible' } }]
    const snapshots = { a: { definitionId: 'a', referencedVariables: [row] } }
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient({ layouts: { [id]: definition }, commonData: {}, layoutData: { 'overlay:one': { __definitionId: id, layoutSnapshots: snapshots, sections } } })
    const published = builder.sendClientData.mock.calls[0][0].layoutData['overlay:one'].sections
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(published[0].variables.rows).toEqual([])
    expect(published[1].source.highlighted).toBe('')
    expect(published[2].source.highlighted).toBe('visible')
    expect(sections[0].variables?.rows).toEqual([row])
})

test('publishes the inputs needed for immediate Owned Items hide feedback', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: ['owned'], computed: { owned: { usedVariables: ['ownedView'] } } }
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    const source = { hidden: { name: [], container: [], show: false, value: -1 } }
    const inventory = { owned: [{ n: 'Ore', c: 'A', q: '1', v: '2.00' }], favorites: [] }
    const metadata = { Ore: { markup: { value: '110', unit: '%' } } }
    const view = { rows: [{ n: 'Ore', c: 'A', q: '1', v: '2.00' }], groups: [{ name: 'A' }], count: 1, total: '2.00', mu: false }
    const data = { layouts: { owned: ownedLayout }, layoutData: { owned: { ownedView: view } }, commonData: { traderSource: source, traderInventory: inventory, traderItemMetadata: metadata, unrelated: 'private' }, roles: [], favorites: {} }
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient(data)
    const snapshot = builder._dataInClient
    const pending = new OwnedPending()
    const single = { layout: ownedLayout, data: { ...snapshot.commonData, ...snapshot.layoutData.owned } } as any
    pending.project(single)
    pending.begin('Ore', true)
    const projected = pending.project(single).single.data as any
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(builder._dataInClient.commonData).toEqual({ traderSource: source, traderInventory: inventory, traderItemMetadata: metadata })
    expect(projected.ownedView).toMatchObject({ rows: [], count: 0, total: '0.00' })
})


test('exposes connected client layouts to chooser navigation only for the announced platform', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    await builder.updateState(undefined)
    // ============================================================================
    // ACT
    // ============================================================================
    builder.setClientLayoutPlatform('Windows')
    const windows = await builder.getVariablesAndData()
    builder.setClientLayoutPlatform('Darwin')
    const mac = await builder.getVariablesAndData()
    builder.setClientLayoutPlatform('')
    const disconnected = await builder.getVariablesAndData()
    // ============================================================================
    // ASSERT
    // ============================================================================
    const ids = (result: any) => result.renderData.commonData.layoutNavigation.layouts.map((layout: any) => layout.id)
    expect(ids(windows)).toContain('entropiaflow.client.ocr')
    expect(ids(windows)).toContain('entropiaflow.client.skill-scanner')
    expect(ids(windows)).toContain('entropiaflow.client.mining')
    expect(ids(mac)).toContain('entropiaflow.client.mining')
    expect((windows.renderData.commonData.layoutNavigation as any).layouts.find((layout: any) => layout.id === 'entropiaflow.client.mining').name).toBe('Mining Map')
    expect(ids(mac)).toContain('entropiaflow.client.ocr')
    expect(ids(mac)).not.toContain('entropiaflow.client.skill-scanner')
    expect(ids(disconnected)).not.toContain('entropiaflow.client.ocr')
    expect(ids(disconnected)).not.toContain('entropiaflow.client.mining')
    for (const result of [windows, mac]) {
        expect((result.renderData.commonData.layoutNavigation as any).roles.filter((role: string) => role === 'miner')).toHaveLength(1)
    }
    expect((disconnected.renderData.commonData.layoutNavigation as any).roles).not.toContain('miner')
})

test('does not recalculate when the set of open layout definitions is unchanged', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState.usedLayouts = ['one', 'two']
    builder._isDirty = false
    // ============================================================================
    // ACT
    // ============================================================================
    builder.setUsedLayouts(['two', 'one'])
    const unchanged = builder._isDirty
    builder.setUsedLayouts(['one', 'three'])
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(unchanged).toBe(false)
    expect(builder._isDirty).toBe(true)
})

test('reproduces the former generic failure when a stream reconnects during publication', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const oldPublication = async (before: number, after: number) => {
        if (before !== after) throw new Error('Stream client connection changed during publication')
    }
    // ============================================================================
    // ACT
    // ============================================================================
    const outcome = oldPublication(1, 2)
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(outcome).rejects.toThrow('Stream client connection changed during publication')
})

test('retries publication after the stream client reconnects during a send', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    await builder.updateState(undefined)
    builder._builderState = { usedLayouts: ['one'], computed: { one: { usedVariables: ['value'] } } }
    const renderData = { layouts: {}, layoutData: { one: { value: 'latest' } }, commonData: {}, roles: [], favorites: {} }
    builder.getVariablesAndData = jest.fn().mockResolvedValue({ variables: {}, renderData, layoutVariables: {}, sharedFormulaVariables: [] })
    let release!: () => void, started!: () => void, sends = 0
    const gate = new Promise<void>(resolve => { release = resolve })
    const entered = new Promise<void>(resolve => { started = resolve })
    builder.sendClientData = jest.fn(async () => { if (++sends === 1) { started(); await gate } })
    builder._isDirty = true
    // ============================================================================
    // ACT
    // ============================================================================
    const first = builder.tick()
    await Promise.race([entered, first.then(() => { throw new Error('Refresh ended before publication') })])
    builder.clearClientData(WebSocketStateCode.connected)
    release()
    const firstCompleted = await first
    const retryCompleted = await builder.tick()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(firstCompleted).toBe(false)
    expect(retryCompleted).toBe(true)
    expect(builder.sendClientData).toHaveBeenCalledTimes(2)
    expect(builder._dataInClient.layoutData.one.value).toBe('latest')
})

test('republishes the current snapshot after reconnecting while idle', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    await builder.updateState(undefined)
    builder._builderState = { usedLayouts: ['one'], computed: { one: { usedVariables: ['value'] } } }
    const renderData = { layouts: {}, layoutData: { one: { value: 'latest' } }, commonData: {}, roles: [], favorites: {} }
    builder.getVariablesAndData = jest.fn().mockResolvedValue({ variables: {}, renderData, layoutVariables: {}, sharedFormulaVariables: [] })
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    builder._isDirty = true
    await builder.tick()
    // ============================================================================
    // ACT
    // ============================================================================
    builder.clearClientData(WebSocketStateCode.connected)
    await builder.publishThroughCurrentRevision()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(builder.sendClientData).toHaveBeenCalledTimes(2)
    expect(builder._dataInClient.layoutData.one.value).toBe('latest')
})

test('publication barrier waits for a refresh newer than an overlapping mutation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    let release!: () => void, started!: () => void, calls = 0
    const gate = new Promise<void>(resolve => { release = resolve })
    const entered = new Promise<void>(resolve => { started = resolve })
    const renderData = { layouts: {}, layoutData: {}, commonData: {}, roles: [], favorites: {} }
    builder.getVariablesAndData = jest.fn(async () => { calls++; if (calls === 1) { started(); await gate }; return { variables: {}, renderData, layoutVariables: {}, sharedFormulaVariables: [] } })
    builder.sendClientData = jest.fn().mockResolvedValue(undefined)
    builder._isDirty = true
    // ============================================================================
    // ACT
    // ============================================================================
    const oldRefresh = builder.tick()
    await entered
    builder._isDirty = true
    let completed = false
    const barrier = builder.publishThroughCurrentRevision().then(() => { completed = true })
    await Promise.resolve()
    const completedBeforeRelease = completed
    release()
    await oldRefresh
    await barrier
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(completedBeforeRelease).toBe(false)
    expect(calls).toBe(2)
    expect(completed).toBe(true)
})

test('correlates publication only when the requested editor is in the calculated overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    builder._builderState = { usedLayouts: ['trader'], computed: { trader: { usedVariables: ['ownedView'] } } }
    builder._overlayInstances = { one: { definitionId: 'trader', state: { ownedEditField: 'row:item' } } }
    const sent: any[] = []
    builder.sendClientData = async (_delta: unknown, timing: unknown) => { sent.push(timing) }
    const timing = { id: '11111111-1111-4111-8111-111111111111', origin: '22222222-2222-4222-8222-222222222222', startedAt: Date.now(), editorTarget: { overlayId: 'one', field: 'row:item' } }
    const data = (name: string) => ({ layouts: {}, commonData: {}, roles: [], favorites: {}, layoutData: { 'overlay:one': { ownedView: { rows: [{ base: name, markupEditing: true }], groups: [] } } } })
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.sendDataToClient(data('other'), timing)
    await builder.sendDataToClient(data('item'), timing)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(sent).toEqual([undefined, timing])
})

test('registers a new Definition overlay with its initial target in one save', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { definition: { name: 'Definition' } }, modules: [] } as any)
    const saves: any[] = []
    ;(api as any).loadOverlay = async () => undefined
    ;(api as any).saveOverlay = async (_id: string, value: any) => { saves.push(JSON.parse(JSON.stringify(value))) }
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    const initial = { layoutSnapshotIds: 'hunt', definitionFixedTarget: '1' }
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.registerOverlay('new', 'definition', initial)
    await builder.changeOverlayState('new', initial, undefined, undefined, true, false, true)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saves).toHaveLength(1)
    expect(saves[0].state).toEqual(initial)
})

test('does not overwrite a restored overlay with registration defaults', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { definition: { name: 'Definition' } }, modules: [] } as any)
    const existing = { definitionId: 'definition', state: { layoutSnapshotIds: 'saved' }, backgroundType: 0 }
    ;(api as any).loadOverlay = async () => existing
    const save = jest.fn()
    ;(api as any).saveOverlay = save
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.registerOverlay('restored', 'definition', { layoutSnapshotIds: 'default' })
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(builder.overviewOverlayState('restored', 'definition')).toEqual({ layoutSnapshotIds: 'saved' })
    expect(save).not.toHaveBeenCalled()
})

test('confirms overlay selection only after persistence and rejects a changed overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { conversation: { name: 'Conversation' }, other: { name: 'Other' } }, modules: [] } as any)
    const saved = new Map<string, any>()
    let fail = false
    ;(api as any).loadOverlay = async (id: string) => saved.get(id)
    ;(api as any).saveOverlay = async (id: string, value: any) => { if (fail) throw new Error('Disk full'); saved.set(id, value) }
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    await builder.registerOverlay('one', 'conversation')
    await builder.registerOverlay('two', 'conversation')
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.confirmOverlayState('one', 'conversation', 'conversationTarget', 'a')
    fail = true
    await expect(builder.confirmOverlayState('one', 'conversation', 'conversationTarget', 'b')).rejects.toThrow('Disk full')
    fail = false
    await builder.registerOverlay('one', 'other')
    await expect(builder.confirmOverlayState('one', 'conversation', 'conversationTarget', 'b')).rejects.toThrow('changed layouts')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved.get('one').state.conversationTarget).toBe('a')
    expect(saved.get('two').state.conversationTarget).toBeUndefined()
})

describe('remembered overlay instances', () => {
    test('reports the failed active-source validation stage without recording source data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo' } }, modules: [] } as any)
        ;(api as any).loadOverlay = async () => undefined
        ;(api as any).saveOverlay = async () => {}
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        const records: any[] = []
        const previous = (globalThis as any).__flowQueueDiagnostic
        const previousUuid = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')
        Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => 'diagnostic-id' })
        ;(globalThis as any).__flowQueueDiagnostic = (record: any) => records.push(record)
        // ============================================================================
        // ACT
        // ============================================================================
        await expect(builder.initializeOverlay('copy', 'demo', 'missing')).rejects.toThrow('Source overlay is unavailable')
        await Promise.resolve()
        // ============================================================================
        // ASSERT
        // ============================================================================
        try {
            expect(records).toHaveLength(1)
            expect(records[0].state).toBe('failed')
            expect(Object.keys(records[0].steps)).toEqual(['definition-check', 'layout-source', 'active-source-check'])
            expect(JSON.stringify(records)).not.toContain('missing')
        } finally {
            (globalThis as any).__flowQueueDiagnostic = previous
            if (previousUuid) Object.defineProperty(crypto, 'randomUUID', previousUuid)
            else delete (crypto as any).randomUUID
        }
    })

    test('copies active state independently and restores the last closed copy', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo' } }, modules: [] } as any)
        const firstSnapshot = '11111111-1111-1111-1111-111111111111'
        const secondSnapshot = '22222222-2222-2222-2222-222222222222'
        const saved = new Map<string, any>([[`remembered:demo:${firstSnapshot}`, { definitionId: 'demo', state: {}, backgroundType: 1 }]])
        ;(api as any).loadOverlay = async (id: string) => saved.get(id)
        ;(api as any).saveOverlay = async (id: string, value: any) => { saved.set(id, structuredClone(value)) }
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.initializeOverlay('first', 'demo', undefined, firstSnapshot)
        await builder.changeOverlayState('first', { mode: 'one', nested: { value: 1 } })

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.initializeOverlay('second', 'demo', 'first')
        await builder.changeOverlayState('first', 'mode', 'changed')
        await builder.rememberOverlay('first', 'demo', '33333333-3333-3333-3333-333333333333')
        await builder.rememberOverlay('second', 'demo', secondSnapshot)
        builder.unregisterOverlay('first')
        builder.unregisterOverlay('second')
        const restarted = new StreamDataBuilder(api)
        await restarted.updateState('stream')
        await restarted.initializeOverlay('third', 'demo', undefined, secondSnapshot)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.get('third')).toEqual({ definitionId: 'demo', state: { mode: 'one', nested: { value: 1 } }, backgroundType: 1 })
        expect(saved.get('first').state.mode).toBe('changed')
        if (!originalClone) delete (globalThis as any).structuredClone
    })

    test('restores the Inventory Change snapshot saved under its former identifier', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const api = new MockApiStorage()
        const id = 'entropiaflow.inventory-change'
        const snapshot = '11111111-1111-1111-1111-111111111111'
        const saved = new Map<string, any>([[`remembered:entropiaflow.hunter-items:${snapshot}`, { definitionId: 'entropiaflow.hunter-items', state: { filter: 'ore' }, backgroundType: 2 }]])
        api.loadStreamMock.mockResolvedValue({ layouts: { [id]: { name: 'Inventory Change' } }, modules: [] } as any)
        ;(api as any).loadOverlay = async (key: string) => saved.get(key)
        ;(api as any).saveOverlay = async (key: string, value: any) => { saved.set(key, value) }
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.initializeOverlay('new', id, undefined, snapshot)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.get('new')).toEqual({ definitionId: id, state: { filter: 'ore' }, backgroundType: 2 })
        if (!originalClone) delete (globalThis as any).structuredClone
    })

    test('opens a fresh Inventory Change overlay when its remembered snapshot is missing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const id = 'entropiaflow.inventory-change'
        api.loadStreamMock.mockResolvedValue({ layouts: { [id]: { name: 'Inventory Change' } }, modules: [] } as any)
        ;(api as any).loadOverlay = async () => undefined
        const saved = new Map<string, any>()
        ;(api as any).saveOverlay = async (key: string, value: any) => { saved.set(key, value) }
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.initializeOverlay('new', id, undefined, '11111111-1111-1111-1111-111111111111')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.get('new')).toEqual({ definitionId: id, state: {}, backgroundType: 0 })
    })

    test('rejects an unavailable source and reports persistence failures', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo' } }, modules: [] } as any)
        ;(api as any).loadOverlay = async () => undefined
        ;(api as any).saveOverlay = async () => { throw new Error('storage unavailable') }
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')

        // ============================================================================
        // ACT / ASSERT
        // ============================================================================
        await expect(builder.initializeOverlay('copy', 'demo', 'missing')).rejects.toThrow('Source overlay is unavailable')
        await expect(builder.initializeOverlay('copy', 'demo')).rejects.toThrow('storage unavailable')
        await expect(builder.initializeOverlay('copy', 'demo', undefined, '11111111-1111-1111-1111-111111111111')).rejects.toThrow('Remembered overlay is unavailable')
    })
})

describe('stream data builder temporal refresh', () => {
    test('calculates with the last source snapshot while a storage refresh is pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'View', htmlTemplate: '{{traderSource.favorites}}' } }, modules: [] } as any)
        const loadTraderState = jest.fn(async () => ({ favorites: ['old'], options: {}, hidden: {} }))
        ;(api as any).loadTraderState = loadTraderState
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        let release!: () => void, entered!: () => void
        const started = new Promise<void>(resolve => { entered = resolve })
        const gate = new Promise<void>(resolve => { release = resolve })
        loadTraderState.mockImplementation(async () => { entered(); await gate; return { favorites: ['new'], options: {}, hidden: {} } })
        const refreshing = builder.updateState('jotai-v1-inventory-availableCriteria')
        await started
        // ============================================================================
        // ACT
        // ============================================================================
        const calculation = builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        let timer!: ReturnType<typeof setTimeout>
        const beforeRelease = await Promise.race([calculation.then(() => true), new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), 1000) })])
        clearTimeout(timer)
        release()
        await refreshing
        const first = await calculation
        const refreshed = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRelease).toBe(true)
        expect(first.renderData.commonData.traderSource).toMatchObject({ favorites: ['old'] })
        expect(refreshed.renderData.commonData.traderSource).toMatchObject({ favorites: ['new'] })
    })
    test('calculates with a prepared builder snapshot during a later refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'View', htmlTemplate: '{{sample}}' } }, modules: [] } as any)
        let cached = 'old', release!: () => void, entered!: () => void, refresh = false
        const started = new Promise<void>(resolve => { entered = resolve })
        const gate = new Promise<void>(resolve => { release = resolve })
        const source = { getName: () => 'sample', onChanged: undefined as undefined | (() => Promise<void>),
            prepare: async () => { if (refresh) { entered(); await gate; cached = 'new' } },
            getVariables: async () => [{ name: 'sample', value: cached }] }
        const builder = new StreamDataBuilder(api)
        builder.addBuilder(source)
        await builder.updateState('stream')
        await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        refresh = true
        const refreshing = source.onChanged!()
        await started
        // ============================================================================
        // ACT
        // ============================================================================
        const calculation = builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        let timer!: ReturnType<typeof setTimeout>
        const beforeRelease = await Promise.race([calculation.then(() => true), new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), 1000) })])
        clearTimeout(timer)
        release()
        await refreshing
        const first = await calculation
        const refreshed = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRelease).toBe(true)
        expect(first.renderData.commonData.sample).toBe('old')
        expect(refreshed.renderData.commonData.sample).toBe('new')
    })
    test('publishes a refreshed source after publishing the prior snapshot during its reload', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'View', htmlTemplate: '{{traderSource.favorites}}' } }, modules: [] } as any)
        const loadTraderState = jest.fn(async () => ({ favorites: ['old'], options: {}, hidden: {} }))
        ;(api as any).loadTraderState = loadTraderState
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        builder.setUsedLayouts(['view'])
        const seen: string[] = []
        builder.onDataChanged = async (_variables, data) => { seen.push((data.commonData.traderSource as any).favorites[0]) }
        builder.sendClientData = async () => {}
        await builder.tick(0)
        let release!: () => void, entered!: () => void
        const started = new Promise<void>(resolve => { entered = resolve })
        const gate = new Promise<void>(resolve => { release = resolve })
        loadTraderState.mockImplementation(async () => { entered(); await gate; return { favorites: ['new'], options: {}, hidden: {} } })
        const refreshing = builder.updateState('jotai-v1-inventory-availableCriteria')
        await started
        // ============================================================================
        // ACT
        // ============================================================================
        const during = await builder.tick(1000)
        release()
        await refreshing
        const after = await builder.tick(2000)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(during).toBe(true)
        expect(after).toBe(true)
        expect(seen).toEqual(['old', 'old', 'new'])
    })
    test('does not use a newer inventory revision for an older prepared snapshot', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'View', htmlTemplate: '{{inventoryHistory}}' } }, modules: [] } as any)
        let current = false
        const source = { getName: () => 'inventory', isSnapshotCurrent: () => current, getVariables: async () => [{ name: 'inventoryHistory', value: [] }] }
        const revision = jest.fn(() => 'revision')
        const builder = new StreamDataBuilder(api)
        builder.addBuilder(source as any)
        builder.trustedPlainContext = true
        builder.trackInventorySources(revision)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        const callsWhileStale = revision.mock.calls.length
        current = true
        await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(callsWhileStale).toBe(0)
        expect(revision).toHaveBeenCalled()
    })
    test('does not use tracked caching if the inventory snapshot changes during collection', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'View', htmlTemplate: '{{inventoryHistory}}' } }, modules: [] } as any)
        let version = 1, release!: () => void, entered!: () => void
        const started = new Promise<void>(resolve => { entered = resolve })
        const gate = new Promise<void>(resolve => { release = resolve })
        const source = { getName: () => 'inventory', snapshotVersion: () => version, isSnapshotCurrent: () => true,
            getVariables: async () => { entered(); await gate; return [{ name: 'inventoryHistory', value: [] }] } }
        const revision = jest.fn(() => 'revision')
        const builder = new StreamDataBuilder(api)
        builder.addBuilder(source as any)
        builder.trustedPlainContext = true
        builder.trackInventorySources(revision)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const calculating = builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        await started
        version++
        release()
        await calculating
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(revision).not.toHaveBeenCalled()
    })
    test('cancels a calculation while a source snapshot is being prepared', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const builder = new StreamDataBuilder(new MockApiStorage())
        let release!: () => void
        const pending = new Promise<void>(resolve => { release = resolve })
        builder.addBuilder({ getName: () => 'slow', prepare: () => pending, getVariables: async () => [] })
        const controller = new AbortController()
        // ============================================================================
        // ACT
        // ============================================================================
        const result = builder.getVariablesAndData(undefined, undefined, undefined, controller.signal)
        controller.abort()
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toMatchObject({ name: 'AbortError' })
        release()
    })
    test('calculates from refreshed Crafter, Trader and notification snapshots without storage access', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'View', htmlTemplate: '<div data-chat-trade>{{crafterSource.catalog}}{{traderSource.favorites}}{{chatTradeNotifications}}</div>' } }, modules: [] } as any)
        let revision = 'one'
        const crafter = jest.fn(async () => ({ catalog: [revision], blueprints: {}, favorites: [] }))
        const trader = jest.fn(async () => ({ favorites: [revision], options: {}, hidden: {} }))
        const notifications = jest.fn(async () => [{ time: revision, filter: revision }])
        Object.assign(api, { loadCrafterState: crafter, loadTraderState: trader, loadTradeNotifications: notifications })
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.prepareLayoutSources(undefined, new Set(['view']))
        crafter.mockClear(); trader.mockClear(); notifications.mockClear()
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        const readsDuringCalculation = [crafter.mock.calls.length, trader.mock.calls.length, notifications.mock.calls.length]
        ;(first.renderData.commonData.crafterSource as any).catalog.push('mutated')
        ;(first.renderData.commonData.traderSource as any).favorites.push('mutated')
        ;(first.renderData.commonData.chatTradeNotifications as any[]).push({ time: 'mutated' })
        const repeated = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        revision = 'two'
        await builder.updateState('craft-blueprints')
        await builder.updateState('jotai-v1-inventory-availableCriteria')
        await builder.updateState('jotai-v1-trade')
        crafter.mockClear(); trader.mockClear(); notifications.mockClear()
        const second = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readsDuringCalculation).toEqual([0, 0, 0])
        expect([crafter.mock.calls.length, trader.mock.calls.length, notifications.mock.calls.length]).toEqual([0, 0, 0])
        expect(repeated.renderData.commonData).toMatchObject({ crafterSource: { catalog: ['one'] }, traderSource: { favorites: ['one'] }, chatTradeNotifications: [{ time: 'one' }] })
        expect(second.renderData.commonData).toMatchObject({ crafterSource: { catalog: ['two'] }, traderSource: { favorites: ['two'] }, chatTradeNotifications: [{ time: 'two' }] })
    })
    test('keeps the newest source when overlapping storage refreshes finish out of order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'View', htmlTemplate: '{{traderSource.favorites}}' } }, modules: [] } as any)
        let read = 0, pauseNext = false, release!: () => void, entered!: () => void
        const waiting = new Promise<void>(resolve => { entered = resolve })
        const gate = new Promise<void>(resolve => { release = resolve })
        ;(api as any).loadTraderState = async () => {
            const current = ++read
            if (pauseNext) { pauseNext = false; entered(); await gate }
            return { favorites: [String(current)], options: {}, hidden: {} }
        }
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        pauseNext = true
        const older = builder.updateState('jotai-v1-inventory-availableCriteria')
        await waiting
        await builder.updateState('jotai-v1-inventory-availableCriteria')
        const newest = String(read)
        release()
        await older
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.commonData.traderSource).toMatchObject({ favorites: [newest] })
    })
    test('keeps the newest layout snapshot when stream reloads finish out of order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'initial' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        let release!: () => void, entered!: () => void
        const waiting = new Promise<void>(resolve => { entered = resolve })
        const gate = new Promise<void>(resolve => { release = resolve })
        api.loadStreamMock.mockImplementationOnce(async () => { entered(); await gate; return { layouts: { view: { name: 'old' } }, modules: [] } as any })
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'new' } }, modules: [] } as any)
        // ============================================================================
        // ACT
        // ============================================================================
        const older = builder.updateState('stream')
        await waiting
        await builder.updateState('stream')
        release()
        await older
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(builder.getSavedLayouts().view.name).toBe('new')
    })
    test('supplies selected conversation data to an ordinary layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: {
            view: { name: 'View', state: { conversationTarget: 'target' }, formulaJavaScript: 'return { visibleConversation: conversationData };' },
            target: { name: 'Target' },
        }, modules: [] } as any)
        ;(api as any).loadLayoutConversation = async () => [{ role: 'user', text: 'Hello' }]
        ;(api as any).loadLayoutAgentStatus = async () => ({ state: 'updating', detail: 'request' })
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        const conversationReads = jest.spyOn(api as any, 'loadLayoutConversation')
        const statusReads = jest.spyOn(api as any, 'loadLayoutAgentStatus')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.layoutData.view.visibleConversation).toEqual({ target: 'target', messages: [{ role: 'user', text: 'Hello' }], status: { state: 'updating', detail: 'request' }, elapsedSeconds: 0 })
        expect(conversationReads).not.toHaveBeenCalled()
        expect(statusReads).not.toHaveBeenCalled()
    })
    test('refreshes a selected overlay conversation outside calculation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'View', formulaJavaScript: 'return { visibleConversation: conversationData };' }, target: { name: 'Target' } }, modules: [] } as any)
        let message = 'first'
        const loadConversation = jest.fn(async () => [{ role: 'user', text: message }])
        Object.assign(api, { loadLayoutConversation: loadConversation, loadLayoutAgentStatus: jest.fn(async () => ({ state: 'ready' })), saveOverlay: jest.fn(async () => {}) })
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.registerOverlay('one', 'view')
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.confirmOverlayState('one', 'view', 'conversationTarget', 'target')
        const first = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        message = 'second'
        await builder.invalidateConversationData()
        loadConversation.mockClear()
        const second = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.renderData.layoutData['overlay:one'].visibleConversation).toMatchObject({ target: 'target', messages: [{ text: 'first' }] })
        expect(second.renderData.layoutData['overlay:one'].visibleConversation).toMatchObject({ target: 'target', messages: [{ text: 'second' }] })
        expect(loadConversation).not.toHaveBeenCalled()
    })
    test('provides layout catalog and requested snapshots without a special data-source flag', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: {
            inspector: { name: 'Inspector', state: { layoutSnapshotIds: 'other' }, formulaJavaScript: 'return { catalog: layoutCatalog, snapshots: layoutSnapshots };' },
            other: { name: 'Other', clonedFrom: 'inspector', formulaJavaScript: 'return { answer: 42 };' },
        }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['inspector']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((result.renderData.layoutData.inspector.catalog as any[]).find(item => item.id === 'other').clonedFrom).toBe('inspector')
        expect((result.renderData.layoutData.inspector.snapshots as any).other.data.answer).toBe(42)
    })
    test('exposes navigation data to ordinary layout formulas', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: {
            picker: { name: 'Picker', dependencies: ['layoutNavigation'], formulaJavaScript: 'return { navigation: layoutNavigation };' },
            example: { name: 'Example', author: 'Author', roles: ['hunter'], readonly: false },
        }, trashLayouts: { removed: { name: 'Removed', author: 'Author' } }, modules: initialSharedModules().filter(module => module.id === 'layoutNavigation') } as any)
        const builder = new StreamDataBuilder(api)
        builder.setRoles(['hunter'])
        builder.setFavorites({ hunter: ['example'] })
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['picker']))
        const navigation = result.renderData.layoutData.picker.navigation as any
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(navigation.layouts).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'example', name: 'Example', author: 'Author', roles: ['hunter'], readonly: false })]))
        expect(navigation.roles).toEqual(['hunter', 'pilot', 'design', 'tools'])
        expect(navigation.favorites).toEqual({ hunter: ['example'] })
        expect(navigation.trash).toEqual([expect.objectContaining({ id: 'removed', name: 'Removed' })])
    })
    test('calculates the editable chooser from common navigation data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const stream = createInitialStreamState()
        api.loadStreamMock.mockResolvedValue(stream)
        const builder = new StreamDataBuilder(api)
        builder.setRoles(['hunter'])
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.chooser']))
        const chooser = result.renderData.layoutData['entropiaflow.chooser'].chooserData as any
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(chooser.choosing).toBe(true)
        expect(chooser.rows).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'entropiaflow.chooser' })]))
        expect(chooser.roles).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'hunter' })]))
    })
    test('provides generic layout catalog and subscribed snapshots to any layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: {
            inspector: { name: 'Inspector', builtinDataSources: ['layoutCatalog'], state: { layoutSnapshotIds: 'other' }, formulaJavaScript: 'return { catalog: layoutCatalog, snapshots: layoutSnapshots };' },
            other: { name: 'Other', formulaJavaScript: 'return { answer: 42 };' },
        }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['inspector']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((result.renderData.layoutData.inspector.catalog as any[]).map(entry => entry.id)).toEqual(expect.arrayContaining(['inspector', 'other']))
        expect((result.renderData.layoutData.inspector.snapshots as any).other.data.answer).toBe(42)
        expect((result.renderData.layoutData.inspector.snapshots as any).other.variables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'answer', value: 42, source: 'local' })]))
    })
    test('exposes the previous completed output and local variables for self inspection', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const layouts = { inspector: { name: 'Inspector', builtinDataSources: ['layoutCatalog'], state: { layoutSnapshotIds: 'inspector' }, formulaJavaScript: "return { sections: [{ name: 'visible' }], seen: layoutSnapshots.inspector ? layoutSnapshots.inspector.data.sections[0].name : 'pending' };" } }
        api.loadStreamMock.mockResolvedValue({ layouts, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.getVariablesAndData(undefined, undefined, new Set(['inspector']))
        const second = await builder.getVariablesAndData(undefined, undefined, new Set(['inspector']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(second.renderData.layoutData.inspector.seen).toBe('visible')
        expect((second.renderData.layoutData.inspector.layoutSnapshots as any).inspector.variables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'sections', source: 'local' })]))
        expect((second.renderData.layoutData.inspector.layoutSnapshots as any).inspector.referencedVariables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'sections', source: 'local', value: '[{"name":"visible"}]' })]))
        expect((second.renderData.layoutData.inspector.layoutSnapshots as any).inspector.referencedVariables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'layoutSnapshots', source: 'stream:layouts' })]))
    })
    test('provides independent current snapshots for active overlays of the same layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
        api.loadStreamMock.mockResolvedValue({ layouts: {
            inspector: { name: 'Inspector', builtinDataSources: ['layoutCatalog'], state: { layoutSnapshotIds: 'other' }, formulaJavaScript: 'return { snapshots: layoutSnapshots };' },
            other: { name: 'Other', formulaJavaScript: "return { answer: typeof count === 'undefined' ? 0 : count };" },
        }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.registerOverlay('one', 'other')
        await builder.registerOverlay('two', 'other')
        await builder.changeOverlayState('one', 'count', 3)
        await builder.changeOverlayState('two', 'count', 9)
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['inspector']))
        const snapshots = result.renderData.layoutData.inspector.snapshots as any
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(snapshots['overlay:one']).toMatchObject({ definitionId: 'other', state: { count: 3 }, data: { answer: 3 } })
        expect(snapshots['overlay:two']).toMatchObject({ definitionId: 'other', state: { count: 9 }, data: { answer: 9 } })
        expect(snapshots['overlay:one'].referencedVariables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'answer', value: '3', source: 'local' })]))
    })
    test('keeps repeated self-inspection snapshots bounded and exposes sections', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
        api.loadStreamMock.mockResolvedValue({ layouts: { definition: definitionSystemLayout() }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.registerOverlay('self', 'definition')
        await builder.changeOverlayState('self', { layoutSnapshotIds: 'definition', layoutSnapshotKey: 'overlay:self', definitionSection_variables: '1' })
        // ============================================================================
        // ACT
        // ============================================================================
        let result: Awaited<ReturnType<typeof builder.getVariablesAndData>> | undefined
        for (let i = 0; i < 6; i++) result = await builder.getVariablesAndData(undefined, undefined, new Set(['definition']))
        const snapshot = (result!.renderData.layoutData['overlay:self'].layoutSnapshots as any)['overlay:self']
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(snapshot.referencedVariables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'sections', source: 'local' })]))
        expect(JSON.stringify(snapshot).length).toBeLessThan(250000)
        expect(() => JSON.stringify(result!.renderData)).not.toThrow()
        const row = snapshot.referencedVariables.find((entry: any) => entry.name === 'sections')
        expect(row.copyValueTruncated).toBe(true)
        expect(row.copyValue.length).toBeLessThanOrEqual(2049)
    })
    test('retains full copy values for large ordinary variables', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: {
            inspector: { name: 'Inspector', builtinDataSources: ['layoutCatalog'], state: { layoutSnapshotIds: 'other' }, formulaJavaScript: 'return { snapshots: layoutSnapshots };' },
            other: { name: 'Other', formulaJavaScript: "return { value: Array(5001).join('x') };" },
        }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['inspector']))
        const row = (result.renderData.layoutData.inspector.snapshots as any).other.referencedVariables.find((entry: any) => entry.name === 'value')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(row.copyValue.length).toBe(5000)
        expect(row.copyValueTruncated).toBeUndefined()
    })
    test('discards data for layouts no longer subscribed', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: {
            inspector: { name: 'Inspector', builtinDataSources: ['layoutCatalog'], state: { layoutSnapshotIds: 'first' }, formulaJavaScript: 'return { snapshots: layoutSnapshots };' },
            first: { name: 'First', formulaJavaScript: 'return { value: 1 };' },
            second: { name: 'Second', formulaJavaScript: 'return { value: 2 };' },
        }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.getVariablesAndData(undefined, undefined, new Set(['inspector']))
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.changeState('layoutSnapshotIds', 'second', 'inspector')
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['inspector']))
        const snapshots = result.renderData.layoutData.inspector.snapshots as any
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(snapshots.first).toBeUndefined()
        expect(snapshots.second.data.value).toBe(2)
    })
    test('does not mistake user data resembling a variable row for recursive metadata', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: {
            inspector: { name: 'Inspector', builtinDataSources: ['layoutCatalog'], state: { layoutSnapshotIds: 'other' }, formulaJavaScript: 'return { snapshots: layoutSnapshots };' },
            other: { name: 'Other', formulaJavaScript: "return { value: [{ name: 'value', source: 'local', copyValue: Array(5001).join('x') }] };" },
        }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['inspector']))
        const row = (result.renderData.layoutData.inspector.snapshots as any).other.referencedVariables.find((entry: any) => entry.name === 'value')
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.parse(row.copyValue)[0].copyValue.length).toBe(5000)
        expect(row.copyValueTruncated).toBeUndefined()
    })
    test('reuses owned history for a restricted custom layout and revokes reuse before mutation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        const safeLayout = { name: 'Custom', author: '', lastModified: 0, formulaJavaScript: 'return { value: Number(1) };' }
        api.loadStreamMock.mockResolvedValue({ layouts: { custom: safeLayout }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
        const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }] }]
        const builder = new StreamDataBuilder(api)
        const stages: string[] = []
        let owned = true
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.trustedPlainContext = true
        builder.directEvaluation = true
        builder.trackInventorySources(() => 'same-revision', { isSafe: () => owned, markExposed: () => { owned = false } })
        builder.timing = stage => stages.push(stage)
        await builder.updateState('stream')
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.getVariablesAndData(undefined, undefined, new Set(['custom']))
            stages.length = 0
            await builder.getVariablesAndData(undefined, undefined, new Set(['custom']))
            const fastStages = [...stages]
            await builder.getVariablesAndData({ custom: { ...safeLayout, formulaJavaScript: "inventoryHistory[0].itemlist[0].q = '7'; return {};" } }, undefined, new Set(['custom']))
            stages.length = 0
            const result = await builder.getVariablesAndData(undefined, undefined, new Set(['custom']))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(fastStages).toContain('module.direct.cache.hit')
            expect(fastStages).not.toContain('module.direct.trader.history-fingerprint')
            expect(owned).toBe(false)
            expect(stages).toContain('module.direct.trader.history-fingerprint')
            expect((result.renderData.commonData.traderInventory as any).owned[0].q).toBe('7')
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    test('reuses tracked trader results with the built-in chooser and history active', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: {
            chooser: { name: 'Chooser', formulaJavaScript: STANDARD_CHOOSER_FORMULA },
            history: historyLayout,
        }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
        const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }] }]
        const builder = new StreamDataBuilder(api)
        const stages: string[] = []
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.trustedPlainContext = true
        builder.directEvaluation = true
        builder.trackInventorySources(() => 'same-revision')
        builder.timing = stage => stages.push(stage)
        await builder.updateState('stream')
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.getVariablesAndData(undefined, undefined, new Set(['chooser', 'history']))
            stages.length = 0
            const second = await builder.getVariablesAndData(undefined, undefined, new Set(['chooser', 'history']))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(stages).toContain('module.direct.cache.hit')
            expect((second.renderData.commonData.traderInventory as any).owned).toHaveLength(1)
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    test('reuses tracked Trader results for bundled Blueprint but detects edited inventory mutations', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        const blueprint = { ...crafterLayout, dependencies: [] }
        api.loadStreamMock.mockResolvedValue({ layouts: { blueprint }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
        const history = [{ meta: { date: 1 }, itemlist: [{ id: '1', n: 'Ore Blueprint', q: '2', v: '2', c: 'CARRIED', r: '0' }] }]
        let owned = true
        const stages: string[] = []
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.trustedPlainContext = true; builder.directEvaluation = true
        builder.trackInventorySources(() => 'same-revision', { isSafe: () => owned, isVerified: () => owned, markExposed: () => { owned = false } })
        builder.timing = stage => stages.push(stage)
        await builder.updateState('stream')
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.getVariablesAndData(undefined, undefined, new Set(['blueprint']))
            stages.length = 0
            const unchanged = await builder.getVariablesAndData(undefined, undefined, new Set(['blueprint']))
            const fastStages = [...stages], remainedOwned = owned
            const edited = crafterLayout.formulaJavaScript.replace('return { crafterItemLink:', "inventoryHistory[0].itemlist[0].q = '7'; return { crafterItemLink:")
            expect(edited).not.toBe(crafterLayout.formulaJavaScript)
            api.loadStreamMock.mockResolvedValue({ layouts: { blueprint: { ...blueprint, formulaJavaScript: edited } }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
            await builder.updateState('stream')
            await builder.getVariablesAndData(undefined, undefined, new Set(['blueprint']))
            stages.length = 0
            const mutated = await builder.getVariablesAndData(undefined, undefined, new Set(['blueprint']))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(remainedOwned).toBe(true)
            expect(fastStages).toContain('module.direct.cache.hit')
            expect(fastStages).not.toContain('module.direct.trader.history-fingerprint')
            expect((unchanged.renderData.commonData.traderInventory as any).owned[0].q).toBe('2')
            expect(owned).toBe(false)
            expect(stages).toContain('module.direct.trader.history-fingerprint')
            expect((mutated.renderData.commonData.traderInventory as any).owned[0].q).toBe('7')
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    test('reproduces repeated history fingerprinting for a read-only custom layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const api = new MockApiStorage()
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: { custom: { name: 'Custom', formulaJavaScript: 'var history = inventoryHistory; return { snapshotCount: history.length };' } }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
        const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }] }]
        let owned = true
        const stages: string[] = []
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.trustedPlainContext = true; builder.directEvaluation = true
        builder.trackInventorySources(() => 'same-revision', { isSafe: () => owned, isVerified: () => owned, markExposed: () => { owned = false } })
        builder.timing = stage => stages.push(stage)
        await builder.updateState('stream')
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.getVariablesAndData(undefined, undefined, new Set(['custom']))
            stages.length = 0
            const result = await builder.getVariablesAndData(undefined, undefined, new Set(['custom']))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.renderData.layoutData.custom.snapshotCount).toBe(1)
            expect(owned).toBe(false)
            expect(stages).toContain('module.direct.trader.history-fingerprint')
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    test('does not re-fingerprint inventory history while the built-in Hunting layout is open', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const api = new MockApiStorage()
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: { hunt: { ...huntLayout, dependencies: [] } }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
        const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }] }]
        let owned = true
        const stages: string[] = []
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.trustedPlainContext = true; builder.directEvaluation = true
        builder.trackInventorySources(() => 'same-revision', { isSafe: () => owned, isVerified: () => owned, markExposed: () => { owned = false } })
        builder.timing = stage => stages.push(stage)
        await builder.updateState('stream')
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.getVariablesAndData(undefined, undefined, new Set(['hunt']))
            stages.length = 0
            await builder.getVariablesAndData(undefined, undefined, new Set(['hunt']))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(owned).toBe(true)
            expect(stages).toContain('module.direct.cache.hit')
            expect(stages).not.toContain('module.direct.trader.history-fingerprint')
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    test('rests one second after a slow calculation before a clock-only refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { clock: { name: 'Clock', formulaJavaScript: 'return { elapsed: Date.now() };', htmlTemplate: '{{elapsed}}' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addTemporalBuilder({ getTemporalName: () => 'clockSource', getTemporalVariables: async () => [] })
        builder.sendClientData = async () => { await new Promise(resolve => setTimeout(resolve, 1100)) }
        builder.clockRestLimitMs = 1000
        await builder.updateState('stream')
        builder.setUsedLayouts(['clock'])
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await builder.tick(0)
        const tooSoon = await builder.tick(2000)
        const later = await builder.tick(2400)
        builder.requestRefresh(false)
        const changed = await builder.tick(2500)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([first, tooSoon, later, changed]).toEqual([true, false, true, true])
    })
    test('reports layout phases and data sizes without names of custom layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const layout = { name: 'Private name', formulaJavaScript: 'return { value: 1 };' }
        api.loadStreamMock.mockResolvedValue({ layouts: { 'private-id': layout, 'entropiaflow.demo': layout }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{}, {}] as any }] })
        const samples = new Map<string, number>()
        builder.timing = (stage, value) => { samples.set(stage, value) }
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.getVariablesAndData(undefined, undefined, new Set(['private-id', 'entropiaflow.demo']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        const stages = [...samples.keys()]
        for (const phase of ['inputs', 'key', 'script', 'state', 'output']) {
            expect(stages).toContain(`layout.id.custom.${phase}`)
            expect(stages).toContain(`layout.id.entropiaflow.demo.${phase}`)
        }
        expect(stages.join()).not.toMatch(/private/i)
        expect(samples.get('data.history-snapshots')).toBe(2)
        expect(samples.get('data.game-log-events')).toBe(0)
        expect(samples.get('data.game-log-entries')).toBe(0)
    })
    test('reuses tracked module results with the audited Definition formula but not an edited copy', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        const definition = definitionSystemLayout()
        ;(api as any).cacheSafeLayoutSources = [definition.formulaJavaScript]
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: { definition }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
        const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }] }]
        const builder = new StreamDataBuilder(api)
        const stages: string[] = []
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.trustedPlainContext = true
        builder.directEvaluation = true
        builder.trackInventorySources(() => 'same-revision')
        builder.timing = stage => stages.push(stage)
        await builder.updateState('stream')
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.getVariablesAndData(undefined, undefined, new Set(['definition']))
            stages.length = 0
            await builder.getVariablesAndData(undefined, undefined, new Set(['definition']))
            const auditedHit = stages.includes('module.direct.cache.hit')
            stages.length = 0
            await builder.getVariablesAndData({ definition: { ...definition, formulaJavaScript: definition.formulaJavaScript + '\ninventoryHistory.pop();' } }, undefined, new Set(['definition']))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(auditedHit).toBe(true)
            expect(stages).not.toContain('module.direct.cache.hit')
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    test('revalidates inventory after a Definition subscribes to a mutating custom target', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const api = new MockApiStorage() as any, definition = definitionSystemLayout()
        api.cacheSafeLayoutSources = [definition.formulaJavaScript]
        api.loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadOverlay = async () => undefined
        api.saveOverlay = async () => {}
        api.loadItemsMock.mockResolvedValue({ map: {} })
        api.loadStreamMock.mockResolvedValue({ layouts: {
            'entropiaflow.layout-definition': definition,
            target: { name: 'Target', formulaJavaScript: "inventoryHistory[0].itemlist.push({ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }); return {};" },
        }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] })
        const history = [{ itemlist: [] as any[] }], stages: string[] = []
        let owned = true
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.trustedPlainContext = true
        builder.directEvaluation = true
        builder.trackInventorySources(() => 'unchanged-revision', { isSafe: () => owned, markExposed: () => { owned = false } })
        builder.timing = stage => stages.push(stage)
        await builder.updateState('stream')
        await builder.registerOverlay('definition', 'entropiaflow.layout-definition', { layoutSnapshotIds: 'target', definitionFixedTarget: '1' })
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.layout-definition']))
            stages.length = 0
            const second = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.layout-definition']))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(owned).toBe(false)
            expect(stages).toContain('module.direct.trader.history-fingerprint')
            expect((second.renderData.commonData.traderInventory as any).owned).toHaveLength(1)
            expect(history[0].itemlist).toHaveLength(2)
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    test('recalculates direct module results when an active custom layout mutates inputs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: "inventoryHistory[0].itemlist.push({ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }); return {};" } }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
        const history = [{ itemlist: [] as any[] }]
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.trustedPlainContext = true
        builder.directEvaluation = true
        builder.trackInventorySources(() => 'same-revision')
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        const second = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((second.renderData.commonData.traderInventory as any).owned).toHaveLength(1)
        if (!originalClone) delete (globalThis as any).structuredClone
    })
    test('reuses unchanged inventory results with a custom layout and detects in-place history changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { value: 1 };' } }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
        const history = [{ meta: { date: 1 }, itemlist: [{ n: 'Ore', q: '1', v: '2', c: 'CARRIED' }] }]
        const builder = new StreamDataBuilder(api), stages: string[] = []
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.trustedPlainContext = true; builder.directEvaluation = true
        builder.trackInventorySources(() => 'same-revision'); builder.timing = stage => stages.push(stage)
        await builder.updateState('stream')
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
            stages.length = 0
            await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
            const unchanged = [...stages]
            history[0].itemlist.push({ n: 'Stone', q: '1', v: '1', c: 'CARRIED' })
            stages.length = 0
            const changed = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(unchanged).toContain('module.direct.cache.hit')
            expect(stages).not.toContain('module.direct.cache.hit')
            expect((changed.renderData.commonData.traderInventory as any).owned).toHaveLength(2)
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    })
    test('publishes repeated active custom-layout updates with populated inventory', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { value: 1 };' } }, modules: [DEFAULT_TRADER_INVENTORY_MODULE] } as any)
        const history = Array.from({ length: 5 }, (_, date) => ({ meta: { date }, itemlist: Array.from({ length: 1000 }, (_, i) => ({ n: `Item ${i}`, q: String(i + date + 1), v: '1', c: 'CARRIED' })) }))
        const builder = new StreamDataBuilder(api), stages: string[] = [], durations: number[] = [], uncached: number[] = []
        let publications = 0
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }] })
        builder.addTemporalBuilder({ getTemporalName: () => 'clock', getTemporalVariables: async () => [{ name: 'clock', value: emptyTemporalValue() }] })
        builder.trustedPlainContext = true; builder.directEvaluation = true
        builder.trackInventorySources(() => 'same-revision'); builder.timing = stage => stages.push(stage)
        builder.sendClientData = async () => { publications++ }
        await builder.updateState('stream'); builder.setUsedLayouts(['demo'])
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.tick(0)
            for (let i = 1; i <= 5; i++) {
                ;(builder as any)._sharedFormulaCache = new Map()
                const started = performance.now()
                await builder.tick(i * 1000)
                uncached.push(performance.now() - started)
            }
            stages.length = 0
            for (let i = 6; i <= 15; i++) {
                const started = performance.now()
                await builder.tick(i * 1000)
                durations.push(performance.now() - started)
            }
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(publications).toBe(16)
            expect(stages.filter(stage => stage === 'module.direct.cache.hit')).toHaveLength(10)
            const sorted = [...durations].sort((a, b) => a - b)
            const baseline = [...uncached].sort((a, b) => a - b)
            console.info(`Active custom-layout publication benchmark: 5 snapshots x 1000 items; uncached p50=${baseline[2].toFixed(1)}ms max=${baseline[4].toFixed(1)}ms; cached p50=${sorted[4].toFixed(1)}ms p95=${sorted[9].toFixed(1)}ms`)
        } finally { if (!originalClone) delete (globalThis as any).structuredClone }
    }, 30000)
    test('uses direct evaluation for shared modules and layouts when enabled', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', dependencies: ['metrics'], formulaJavaScript: 'return { value: metrics.total + 1 };' } }, modules: [{ id: 'metrics', name: 'Metrics', dependencies: [], source: 'var total = 4;' }] } as any)
        const builder = new StreamDataBuilder(api)
        builder.directEvaluation = true
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.commonData.metrics).toEqual({ total: 4 })
        expect(result.renderData.layoutData.demo.value).toBe(5)
    })
    test('uses native layout results and falls back when native evaluation is unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        const native = jest.spyOn(nativeLayoutEvaluator, 'tryEvaluateNativeLayout')
            .mockResolvedValueOnce([{ name: 'value', value: 7 }]).mockResolvedValueOnce(undefined)
        const builder = new StreamDataBuilder(api)
        const timing: string[] = []
        builder.timing = stage => { timing.push(stage) }
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        const fast = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        const fallback = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fast.renderData.layoutData.demo.value).toBe(7)
        expect(fallback.renderData.layoutData.demo.value).toBe(1)
        expect(timing).toEqual(expect.arrayContaining(['layout.0.native', 'layout.0.fallback']))
        native.mockRestore()
    })

    test('surfaces native layout errors and propagates cancellation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        const native = jest.spyOn(nativeLayoutEvaluator, 'tryEvaluateNativeLayout')
            .mockRejectedValueOnce(new Error('Execution limit exceeded'))
            .mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        const failed = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        const cancelled = builder.getVariablesAndData(undefined, undefined, new Set(['demo']))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(failed.renderData.layoutData.demo.__layoutError).toBe('Execution limit exceeded')
        await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
        native.mockRestore()
    })

    test('uses the bounded interpreter for layout validation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        const native = jest.spyOn(nativeLayoutEvaluator, 'tryEvaluateNativeLayout')
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.validateLayout('demo', { name: 'Demo', formulaJavaScript: 'return { value: 1 };' } as any)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(native).not.toHaveBeenCalled()
        native.mockRestore()
    })

    test('cancels an in-progress native calculation without publishing obsolete data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        const controller = new AbortController()
        let entered!: () => void
        const started = new Promise<void>(resolve => { entered = resolve })
        const native = jest.spyOn(nativeLayoutEvaluator, 'tryEvaluateNativeLayout').mockImplementation(async (_code, _context, options) => {
            expect(options?.signal).toBeDefined()
            entered()
            return new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true }))
        })
        const builder = new StreamDataBuilder(api)
        builder.signal = controller.signal
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(['demo'])

        // ============================================================================
        // ACT
        // ============================================================================
        const pending = builder.tick()
        await started
        controller.abort()

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        expect(publish).not.toHaveBeenCalled()
        native.mockRestore()
    })

    test('cancels an obsolete refresh during an input burst and retries current data', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', htmlTemplate: '{{value}}', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        let entered!: () => void
        const started = new Promise<void>(resolve => { entered = resolve })
        const native = jest.spyOn(nativeLayoutEvaluator, 'tryEvaluateNativeLayout')
            .mockImplementationOnce(async (_code, _context, options) => {
                entered()
                return new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new DOMException('Obsolete', 'AbortError')), { once: true }))
            })
            .mockResolvedValue([{ name: 'value', value: 2 }])
        const builder = new StreamDataBuilder(api)
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(['demo'])

        // ============================================================================
        // ACT
        // ============================================================================
        const obsolete = builder.tick()
        await started
        builder.setRoles(['first'])
        builder.setRoles(['second'])
        builder.setRoles(['latest'])
        const ignored = await obsolete
        const refreshed = await builder.tick()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ignored).toBe(false)
        expect(refreshed).toBe(true)
        expect(publish).toHaveBeenCalledTimes(1)
        expect(publish.mock.calls[0][0].layoutData.demo.value).toBe(2)
        native.mockRestore()
    })

    test('publishes and catches up while game-log changes arrive during a calculation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', htmlTemplate: '{{value}}', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        let entered!: () => void, complete!: (value: any) => void
        let signal: AbortSignal | undefined
        const started = new Promise<void>(resolve => { entered = resolve })
        const native = jest.spyOn(nativeLayoutEvaluator, 'tryEvaluateNativeLayout')
            .mockImplementationOnce(async (_code, _context, options) => { signal = options?.signal; entered(); return new Promise(resolve => { complete = resolve }) })
            .mockResolvedValue([{ name: 'value', value: 2 }])
        const source = { getName: () => 'gameLog', getVariables: async () => [], onChanged: undefined as undefined | (() => Promise<void>) }
        const builder = new StreamDataBuilder(api)
        builder.addBuilder(source)
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(['demo'])
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const first = builder.tick(0)
            await started
            await source.onChanged!()
            builder.requestRefresh(false)
            await source.onChanged!()
            const aborted = signal?.aborted
            complete([{ name: 'value', value: 1 }])
            const published = await first
            const caughtUp = await builder.tick(1)
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(aborted).toBe(false)
            expect([published, caughtUp]).toEqual([true, true])
            expect(publish).toHaveBeenCalledTimes(2)
            expect(publish.mock.calls[1][0].layoutData.demo.value).toBe(2)
        } finally { native.mockRestore() }
    })

    test('does not cancel an active calculation merely because a temporal tick occurs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        let entered!: () => void
        let complete!: (value: any) => void
        let signal: AbortSignal | undefined
        const started = new Promise<void>(resolve => { entered = resolve })
        const native = jest.spyOn(nativeLayoutEvaluator, 'tryEvaluateNativeLayout').mockImplementationOnce(async (_code, _context, options) => {
            signal = options?.signal
            entered()
            return new Promise(resolve => { complete = resolve })
        })
        const builder = new StreamDataBuilder(api)
        builder.addTemporalBuilder({ getTemporalName: () => 'clock', getTemporalVariables: async () => [] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['demo'])

        // ============================================================================
        // ACT
        // ============================================================================
        const first = builder.tick(0)
        await started
        const overlappingTick = await builder.tick(1000)
        complete([{ name: 'value', value: 1 }])
        const completed = await first

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(overlappingTick).toBe(false)
        expect(signal?.aborted).toBe(false)
        expect(completed).toBe(true)
        native.mockRestore()
    })

    test('does not start client publication when inputs change during the data callback', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        let callbackCount = 0
        builder.onDataChanged = async () => { if (++callbackCount === 1) builder.setRoles(['updated']) }
        await builder.updateState('stream')
        builder.setUsedLayouts(['demo'])

        // ============================================================================
        // ACT
        // ============================================================================
        const obsolete = await builder.tick()
        const current = await builder.tick()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(obsolete).toBe(false)
        expect(current).toBe(true)
        expect(callbackCount).toBe(2)
        expect(publish).toHaveBeenCalledTimes(1)
    })

    test('schedules a new refresh when inputs change after publication starts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', htmlTemplate: '{{value}}', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        let entered!: () => void
        let finish!: () => void
        const started = new Promise<void>(resolve => { entered = resolve })
        const publish = jest.fn().mockImplementationOnce(async () => {
            entered()
            await new Promise<void>(resolve => { finish = resolve })
        }).mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(['demo'])

        // ============================================================================
        // ACT
        // ============================================================================
        const first = builder.tick()
        await started
        builder.setRoles(['updated'])
        finish()
        const firstCompleted = await first
        const retried = await builder.tick()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(firstCompleted).toBe(true)
        expect(retried).toBe(true)
        expect(publish).toHaveBeenCalledTimes(2)
    })
    test('reuses safe matching overlay calculations only within one refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0, formulaJavaScript: 'var result = 5;' } }, modules: [] } as any)
        ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        builder.trustedPlainContext = true
        await builder.registerOverlay('first', 'demo')
        const calculate = jest.spyOn(builder as any, 'getLayoutVariables')

        // ============================================================================
        // ACT
        // ============================================================================
        const first = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        const firstCount = calculate.mock.calls.length
        await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        const secondCount = calculate.mock.calls.length
        await builder.changeOverlayState('first', 'count', 1)
        await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.renderData.layoutData.demo.result).toBe(5)
        expect(first.renderData.layoutData['overlay:first'].result).toBe(5)
        expect(firstCount).toBe(1)
        expect(secondCount).toBe(2)
        expect(calculate).toHaveBeenCalledTimes(4)
        if (!originalClone) delete (globalThis as any).structuredClone
    })

    test('does not share dynamic layout calculations between matching overlays', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0, formulaJavaScript: 'return { result: Math.random() };' } }, modules: [] } as any)
        ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        builder.trustedPlainContext = true
        await builder.registerOverlay('first', 'demo')
        const calculate = jest.spyOn(builder as any, 'getLayoutVariables')

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calculate).toHaveBeenCalledTimes(2)
    })
    test('shares opted-in bundled calculations between overlays with matching inputs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const api = new MockApiStorage()
        const state = createInitialStreamState()
        state.modules = [{ id: 'inventoryChanges', name: 'Inventory', dependencies: [], source: 'var available = true; var incomplete = false; var huntingDeltaNoMarkup = 0; var huntingDeltaWithMarkup = 0;' }, ...huntingDependencies]
        api.loadStreamMock.mockResolvedValue(state)
        ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
        const builder = new StreamDataBuilder(api)
        const empty = { history: [] }
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [
            { name: 'inventoryTime', value: 1 }, { name: 'loot', value: [] }, { name: 'inventorySessionSettings', value: { showMarkup: false } },
            ...['damageInflicted', 'targetDodgedAttack', 'targetEvadedAttack', 'lootStats', 'killsStats'].map(name => ({ name, value: empty }))
        ] as any })
        await builder.updateState('stream')
        builder.trustedPlainContext = true
        await builder.registerOverlay('first', 'entropiaflow.hunt')
        await builder.registerOverlay('second', 'entropiaflow.hunt')
        const calculate = jest.spyOn(builder as any, 'getLayoutVariables')

        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.hunt']))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calculate).toHaveBeenCalledTimes(2)
        expect(renderData.layoutData['overlay:first'].dps).toBe(renderData.layoutData['entropiaflow.hunt'].dps)
        expect(renderData.layoutData['overlay:second'].dps).toBe(renderData.layoutData['overlay:first'].dps)
        if (!originalClone) delete (globalThis as any).structuredClone
    })
    test('publishes the duration of the completed variable refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', htmlTemplate: '{{__layoutRefreshDurationMs}}', formulaJavaScript: 'return { value: 1 };' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'slow', getVariables: async () => { await new Promise(resolve => setTimeout(resolve, 20)); return [] } })
        const samples: { stage: string, duration: number }[] = []
        builder.timing = (stage, duration) => samples.push({ stage, duration })
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(['demo'])

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick()
        const duration = publish.mock.calls[0][0].layoutData.demo.__layoutRefreshDurationMs

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Number(duration)).toBeGreaterThanOrEqual(15)
        expect(samples.find(sample => sample.stage === 'builder.0')!.duration).toBeGreaterThanOrEqual(15)
        expect(duration).toMatch(/^\d+\.\d$/)
    })
    test.each(['standalone', 'extension'])('exposes raw Trader settings to calculations in %s mode', async (mode) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const trader = { favorites: ['Oil'], options: { reserve: true }, hidden: { name: ['Ore'] } }
        ;(api as any).traderSourceMode = mode
        ;(api as any).loadTraderState = async () => trader
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: {}, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.commonData.traderSource).toEqual(trader)
    })
    test('exposes raw item metadata and host mode without a calculated common error', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        ;(api as any).traderSourceMode = 'standalone'
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        const metadata = { Ore: { reserveAmount: '1' } }
        api.loadItemsMock.mockResolvedValue({ map: metadata } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: {}, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.commonData.traderItemMetadata).toEqual(metadata)
        expect(renderData.commonData.streamSourceMode).toBe('standalone')
        expect(renderData.commonData.inventorySourceError).toBeUndefined()
    })
    test('does not publish the legacy Trader view model for layouts that do not use it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: {}, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [] }] as any }] })
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.commonData.traderAuction).toBeUndefined()
        expect(renderData.commonData.traderSource).toBeDefined()
    })
    test.each(['standalone', 'extension'])('sends actual Trader rows and updates through the %s client publication filter', async (mode) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        let favorites = ['Oil']
        ;(api as any).traderSourceMode = mode
        ;(api as any).loadTraderState = async () => ({ favorites, options: { reserve: false, auction: false, aggregateRefined: false }, hidden: { show: false, name: [], container: [], value: -1 } })
        api.loadLastMock.mockResolvedValue({} as any)
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        const stream = createInitialStreamState()
        stream.layouts.legacyTrader = { ...stream.layouts['entropiaflow.trader-auction'], htmlTemplate: '<div data-trader-auction></div>', formulaJavaScript: '', dependencies: ['traderInventory'] }
        api.loadStreamMock.mockResolvedValue(stream)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [{ id: '1', n: 'Ore', q: '1', v: '2.00', c: 'AUCTION' }] }] as any }] })
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(['legacyTrader'])
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick()
        favorites = ['Ore']
        await builder.updateState('jotai-v1-inventory-availableCriteria')
        await builder.tick()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(publish.mock.calls[0][0].layoutData.legacyTrader.traderAuction).toMatchObject({ auction: [{ n: 'Ore' }], favorites: ['Oil'] })
        expect(publish.mock.calls[1][0].layoutData.legacyTrader.traderAuction.favorites).toEqual(['Ore'])
        expect(publish.mock.calls[0][0].commonData.traderAuction).toBeUndefined()
    })
    test.each(['standalone', 'extension'])('publishes updated owned inventory inputs to layout calculations in %s mode', async (mode) => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        let trader = { favorites: ['Ore'], options: { reserve: false, auction: false, aggregateRefined: false }, hidden: { show: false, name: [] as string[], container: [] as string[], value: -1 } }
        let metadata = { Ore: { reserveAmount: '1', notes: 'first', markup: { value: '110', unit: '%' } } }
        ;(api as any).traderSourceMode = mode
        ;(api as any).loadTraderState = async () => trader
        api.loadItemsMock.mockImplementation(async () => ({ map: metadata } as any))
        const stream = createInitialStreamState()
        stream.layouts.demo = { ...stream.layouts['entropiaflow.trader-auction'], htmlTemplate: '{{view}}', formulaJavaScript: 'return { view: { items: traderInventory.owned, options: traderSource.options, hidden: traderSource.hidden, item: traderItemMetadata.Ore } };' }
        api.loadStreamMock.mockResolvedValue(stream)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [{ id: '1', n: 'Ore', q: '2', v: '2.00', c: 'CARRIED' }] }] as any }] })
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(['demo'])
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick()
        trader = { ...trader, options: { ...trader.options, reserve: true }, hidden: { ...trader.hidden, show: true, name: ['Ore'] } }
        metadata = { Ore: { reserveAmount: '1', notes: 'updated', markup: { value: '120', unit: '%' } } }
        await builder.updateState('jotai-v1-inventory-filterOptions')
        await builder.updateState('items')
        await builder.tick()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(publish.mock.calls[0][0].layoutData.demo.view).toMatchObject({ items: [{ n: 'Ore', v: '2.00' }], options: { reserve: false }, item: { notes: 'first' } })
        expect(publish.mock.calls[1][0].layoutData.demo.view).toMatchObject({ items: [{ n: 'Ore', v: '1.00' }], options: { reserve: true }, hidden: { show: true, name: ['Ore'] }, item: { notes: 'updated', markup: { value: '120' } } })
    })
    test('publishes a specific inventory error when no snapshot is available', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        ;(api as any).traderSourceMode = 'standalone'
        ;(api as any).loadTraderState = async () => ({ favorites: [], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', dependencies: ['inventoryChanges'], htmlTemplate: '{{inventorySourceError}}' } }, modules: initialSharedModules() } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [] }, { name: 'inventorySessionBoundary', value: 0 }, { name: 'inventorySessionSettings', value: {} }] })
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.legacy.inventorySourceError).toContain('Sign in')
        expect(renderData.commonData.inventorySourceError).toBeUndefined()
    })

    test('distinguishes missing favorites from unavailable inventory', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        ;(api as any).traderSourceMode = 'extension'
        ;(api as any).loadTraderState = async () => undefined
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', dependencies: ['traderInventory'], htmlTemplate: '{{traderSourceError}}' } }, modules: initialSharedModules() } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [] }] as any }] })
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.legacy.traderSourceError).toContain('favorites')
        expect(renderData.layoutData.legacy.traderSourceError).toContain('Trader dashboard')
        expect(renderData.commonData.traderSourceError).toBeUndefined()
    })
    test('publishes auction rows and enriched favorite candidates from the latest inventory', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        ;(api as any).loadTraderState = async () => ({ favorites: ['Ore'], options: { reserve: false, auction: false, aggregateRefined: false }, hidden: { show: false, name: [], container: [], value: -1 } })
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        api.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', dependencies: ['traderInventory'], htmlTemplate: '{{traderAuction}}' } }, modules: [initialSharedModules().find(module => module.id === 'traderInventory')] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [{ n: 'Ore', q: '1', v: '2.00', c: 'AUCTION' }, { n: 'Oil', q: '2', v: '3.00', c: 'CARRIED' }] }] as any }] })
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.layoutData.legacy.traderAuction).toMatchObject({ auction: [{ n: 'Ore', c: 'AUCTION' }], owned: expect.arrayContaining([expect.objectContaining({ n: 'Oil' })]), favorites: ['Ore'] })
    })
    test('preserves the legacy Trader view model produced by the previous calculation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { computeEnrichedItems } = require('../../view/application/helpers/traderEnrichment')
        const { sortOwnedItems } = require('../../view/application/helpers/trader')
        const { SORT_VALUE_DESCENDING } = require('../../view/application/helpers/inventory.sort')
        const { evaluateSharedModules } = require('./sharedFormulaModules')
        const module = initialSharedModules().find(item => item.id === 'traderInventory')!
        const items = [{ id: '1', n: 'Ore', q: '2', v: '4.00', c: 'AUCTION' }, { id: '2', n: 'Oil', q: '1', v: '3.00', c: 'CARRIED' }]
        const source = { favorites: ['Ore'], options: { reserve: false, auction: false, aggregateRefined: false }, hidden: { show: false, name: [], container: [], value: -1 } }
        const expected = { auction: items.filter(item => item.c === 'AUCTION'), owned: sortOwnedItems(computeEnrichedItems(items.map(data => ({ data })), source.options, {}, null, undefined, source.hidden, false), { mode: 'standard', sortType: SORT_VALUE_DESCENDING }, {}).map((item: any) => item.data), favorites: source.favorites }
        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules([module], { inventoryHistory: [{ itemlist: items }], traderSource: source, traderItemMetadata: {} })
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.errors).toEqual({})
        expect((result.outputs.traderInventory as any).legacyAuction).toEqual(expected)
    })
    test('does not rewrite a restored overlay when its role is already persisted', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0 } }, modules: [] } as any)
        ;(api as any).loadOverlay = async () => ({ definitionId: 'demo', state: { activeOverlayRole: 'hunter' }, backgroundType: 0 })
        const save = jest.fn().mockResolvedValue(undefined)
        ;(api as any).saveOverlay = save
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream'); await builder.registerOverlay('first', 'demo')
        ;(builder as any)._isDirty = false
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.changeOverlayState('first', 'activeOverlayRole', 'hunter', undefined, true, false, true)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(save).not.toHaveBeenCalled()
        expect((builder as any)._isDirty).toBe(false)
        expect(builder.overviewOverlayState('first', 'demo')).toEqual({ activeOverlayRole: 'hunter' })
    })
    test('retries an identical update when the previous state was not saved', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0 } }, modules: [] } as any)
        ;(api as any).loadOverlay = async () => ({ definitionId: 'demo', state: {}, backgroundType: 0 })
        const save = jest.fn().mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValue(undefined)
        ;(api as any).saveOverlay = save
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream'); await builder.registerOverlay('first', 'demo')
        const oldError = jest.spyOn(console, 'error').mockImplementation(() => {})
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await expect(builder.changeOverlayState('first', 'activeOverlayRole', 'hunter', undefined, true, false, true)).rejects.toThrow('storage unavailable')
            await builder.changeOverlayState('first', 'activeOverlayRole', 'hunter', undefined, true, false, true)
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(save).toHaveBeenCalledTimes(2)
            expect(save).toHaveBeenLastCalledWith('first', expect.objectContaining({ state: { activeOverlayRole: 'hunter' } }))
        } finally { oldError.mockRestore() }
    })
    test('exposes state promptly while a durable acknowledgement waits for its save', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0 } }, modules: [] } as any)
        let release!: () => void, entered!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        const saving = new Promise<void>(resolve => { entered = resolve })
        ;(api as any).saveOverlay = async (_id: string, overlay: any) => { if (overlay.state.count === 1) { entered(); await gate } }
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream'); await builder.registerOverlay('first', 'demo')
        // ============================================================================
        // ACT
        // ============================================================================
        let acknowledged = false
        const change = builder.changeOverlayState('first', 'count', 1, undefined, true, false, true).then(() => { acknowledged = true })
        await saving
        const visible = builder.overviewOverlayState('first', 'demo')
        const beforeSave = acknowledged
        release(); await change
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(visible).toEqual({ count: 1 })
        expect(beforeSave).toBe(false)
        expect(acknowledged).toBe(true)
    })
    test('calculates new overlay state before a delayed save and preserves write order', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0, formulaJavaScript: 'return { doubled: count * 2 };' } }, modules: [] } as any)
        let release!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        const saves: number[] = []
        ;(api as any).saveOverlay = jest.fn(async (_id: string, value: any) => { if (value.state.count === 1) await gate; if (value.state.count) saves.push(value.state.count) })
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.registerOverlay('first', 'demo')
        // ============================================================================
        // ACT
        // ============================================================================
        const first = builder.changeOverlayState('first', 'count', 1, undefined, true)
        const applied = await Promise.race([first.then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 100))])
        let result: any
        if (applied) {
            await builder.registerOverlay('first', 'demo')
            await builder.changeOverlayState('first', 'count', 2, undefined, true)
            result = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        }
        release()
        await first
        if (applied) await (builder as any).flushOverlayWrites()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(applied).toBe(true)
        expect(result?.renderData.layoutData['overlay:first'].doubled).toBe(4)
        expect(saves).toEqual([1, 2])
    })
    test('reports a failed background save and retries the latest state when drained', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0 } }, modules: [] } as any)
        const saved: number[] = [], failures: unknown[] = []
        let fail = true
        ;(api as any).saveOverlay = jest.fn(async (_id: string, overlay: any) => {
            if (overlay.state.count && fail) throw new Error('storage failed')
            if (overlay.state.count) saved.push(overlay.state.count)
        })
        const log = jest.spyOn(console, 'error').mockImplementation(() => {})
        const builder = new StreamDataBuilder(api)
        builder.overlaySaveFailure = error => failures.push(error)
        await builder.updateState('stream')
        await builder.registerOverlay('first', 'demo')
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.changeOverlayState('first', 'count', 1, undefined, true)
        await expect(builder.flushOverlayWrites()).rejects.toThrow('storage failed')
        fail = false
        await builder.changeOverlayState('first', 'count', 2, undefined, true)
        await builder.flushOverlayWrites()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(failures).toHaveLength(1)
        expect(saved).toEqual([2])
        expect(builder.overviewOverlayState('first', 'demo')).toEqual({ count: 2 })
        log.mockRestore()
    })
    test('remembers the latest state and leaves a closed overlay inactive while a save is pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0 } }, modules: [] } as any)
        const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
        if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
        const saved = new Map<string, any>()
        let release!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        ;(api as any).loadOverlay = async (id: string) => saved.get(id)
        ;(api as any).saveOverlay = async (id: string, value: any) => { if (id === 'first' && value.state.count === 1) await gate; saved.set(id, structuredClone(value)) }
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.registerOverlay('first', 'demo')
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.changeOverlayState('first', 'count', 1, undefined, true)
        const snapshotId = '11111111-1111-4111-8111-111111111111'
        const remembering = builder.rememberOverlay('first', 'demo', snapshotId)
        builder.unregisterOverlay('first')
        release()
        await remembering
        await builder.flushOverlayWrites()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.get(`remembered:demo:${snapshotId}`).state).toEqual({ count: 1 })
        expect(builder.overviewOverlayState('first', 'demo')).toBeUndefined()
        if (!originalClone) delete (globalThis as any).structuredClone
    })
    test('applies an edit after a pending overlay definition change', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { one: { name: 'One' }, two: { name: 'Two' } }, modules: [] } as any)
        let release!: () => void
        const gate = new Promise<void>(resolve => { release = resolve })
        ;(api as any).saveOverlay = async (_id: string, value: any) => { if (value.definitionId === 'two' && !value.state.count) await gate }
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.registerOverlay('first', 'one')
        // ============================================================================
        // ACT
        // ============================================================================
        const switching = builder.registerOverlay('first', 'two')
        const edit = builder.changeOverlayState('first', 'count', 3, undefined, true)
        release()
        await switching
        await edit
        await builder.flushOverlayWrites()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(builder.overviewOverlayState('first', 'two')).toEqual({ count: 3 })
    })
    test('calculates and persists independent state for two overlays sharing one definition', async () => {
        // ARRANGE
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0, state: { count: 1 }, formulaJavaScript: 'return { doubled: (typeof count === \'undefined\' ? 1 : count) * 2 };' } }, modules: [] } as any)
        const saveOverlay = jest.fn().mockResolvedValue(undefined)
        ;(api as any).saveOverlay = saveOverlay
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ACT
        await builder.registerOverlay('first', 'demo')
        await builder.registerOverlay('second', 'demo')
        await builder.changeOverlayState('first', 'count', 4)
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        // ASSERT
        expect(result.renderData.layoutData['overlay:first'].doubled).toBe(8)
        expect(result.renderData.layoutData['overlay:second'].doubled).toBe(2)
        expect(saveOverlay).toHaveBeenLastCalledWith('first', expect.objectContaining({ definitionId: 'demo', state: { count: 4 } }))
    })
    test('switches one overlay definition while preserving state and background after restoration', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { first: { name: 'First' }, second: { name: 'Second' } }, modules: [] } as any)
        const saved = new Map<string, any>([
            ['one', { definitionId: 'first', state: { count: 4 }, backgroundType: 3 }],
            ['two', { definitionId: 'first', state: { count: 8 }, backgroundType: 1 }],
        ])
        ;(api as any).loadOverlay = async (id: string) => saved.get(id)
        ;(api as any).saveOverlay = async (id: string, value: any) => { saved.set(id, JSON.parse(JSON.stringify(value))) }
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        await builder.registerOverlay('one', 'first')
        await builder.registerOverlay('two', 'first')

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.registerOverlay('one', 'second')
        const restored = new StreamDataBuilder(api)
        await restored.updateState('stream')
        await restored.registerOverlay('one', 'second')
        await restored.registerOverlay('two', 'first')
        const result = await restored.getVariablesAndData(undefined, undefined, new Set(['first', 'second']))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.get('one')).toEqual({ definitionId: 'second', state: { count: 4 }, backgroundType: 3 })
        expect(saved.get('two')).toEqual({ definitionId: 'first', state: { count: 8 }, backgroundType: 1 })
        expect(result.renderData.layoutData['overlay:one']).toMatchObject({ count: 4, __backgroundType: 3, __definitionId: 'second' })
        expect(result.renderData.layoutData['overlay:two']).toMatchObject({ count: 8, __backgroundType: 1, __definitionId: 'first' })
    })
    test('restores an overlay independently of later definition writes', async () => {
        // ARRANGE
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', backgroundType: 0, formulaJavaScript: 'return { doubled: count * 2 };' } } } as any)
        const stored = { definitionId: 'demo', state: { count: 6 }, backgroundType: 1 }
        ;(api as any).loadOverlay = jest.fn().mockResolvedValue(stored)
        ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ACT
        await builder.registerOverlay('first', 'demo')
        await builder.updateState('stream')
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        // ASSERT
        expect(result.renderData.layoutData['overlay:first']).toMatchObject({ doubled: 12, __backgroundType: 1, __definitionId: 'demo' })
        expect((api as any).saveOverlay).not.toHaveBeenCalled()
    })
    test('exposes layout and shared images under both namespaces to templates and calculations', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', images: [{ id: 1, name: 'new', value: 'local' }, { id: 2, name: 'logo', value: 'override' }], formulaJavaScript: 'var localResult = image.new; var legacyResult = img.new;', htmlTemplate: '{{image.new}} {{img.new}} {{image.logo}}', cssTemplate: 'url({{image.other}})' } }, modules: [{ id: 'metrics', name: 'Metrics', dependencies: [], source: 'var selected = image.other;' }] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'shared', getVariables: async () => [{ name: 'logo', value: 'shared', isImage: true }, { name: 'other', value: 'shared-other', isImage: true }] })
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        const local = renderData.layoutData.demo
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((renderData.commonData.metrics as any).selected).toBe('shared-other')
        expect(renderHtmlTemplate('url({{image.other}})', { ...renderData.commonData, ...local })).toBe('url(shared-other)')
        expect(local.localResult).toBe('local')
        expect(local.legacyResult).toBe('local')
        expect(local.image).toEqual(expect.objectContaining({ new: 'local', logo: 'override', other: 'shared-other' }))
        expect(local.img).toEqual(expect.objectContaining({ new: 'local', logo: 'override', other: 'shared-other' }))
        expect(renderHtmlTemplate('{{image.new}} {{img.new}} {{image.logo}}', { ...renderData.commonData, ...local })).toBe('local local override')
    })
    test('preserves conflicting image values and reports the namespace conflict', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', images: [{ id: 1, name: 'new', value: 'asset' }], state: { image: 'custom' } } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.demo.image).toBe('custom')
        expect((renderData.layoutData.demo.img as any).new).toBe('asset')
        expect(String(renderData.layoutData.demo.__imageNamespaceError)).toContain('image')
    })
    test('preserves a shared module named image and leaves the old image namespace usable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', dependencies: ['image'], images: [{ id: 1, name: 'new', value: 'asset' }], formulaJavaScript: 'var result = image.total;' } }, modules: [{ id: 'image', name: 'Existing module', dependencies: [], source: 'var total = 7;' }] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.commonData.image).toEqual({ total: 7 })
        expect(renderData.layoutData.demo.result).toBe(7)
        expect((renderData.layoutData.demo.img as any).new).toBe('asset')
        expect(String(renderData.layoutData.demo.__imageNamespaceError)).toContain('image')
    })
    test('keeps the image namespace available when an image module is not declared', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', images: [{ id: 1, name: 'icon', value: 'asset' }], formulaJavaScript: 'return { icon: image.icon };', htmlTemplate: '{{image.icon}}' } }, modules: [{ id: 'image', name: 'Image module', dependencies: [], source: 'var total = 7;' }] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        const context = layoutRenderContext(renderData.commonData, renderData.layoutData.demo)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(context.icon).toBe('asset')
        expect(context.image).toEqual({ icon: 'asset' })
        expect(context.__layoutError).toBeUndefined()
        expect(context.__imageNamespaceError).toBeUndefined()
    })
    test('exports only properties explicitly returned by layout JavaScript', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { explicit: { name: 'Explicit', formulaJavaScript: 'const helper = input * 2; function internal() { return helper + 1; } const total = internal(); return { total };' }, legacy: { name: 'Legacy', formulaJavaScript: 'function helper() { return 4; } var result = helper();' }, empty: { name: 'Empty', formulaJavaScript: 'var hidden = 9; return {};' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'common', getVariables: async () => [{ name: 'input', value: 3 }] })
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['explicit', 'legacy', 'empty']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.layoutData.explicit.total).toBe(7)
        expect(result.layoutVariables.explicit.map(v => v.name)).toEqual(['total'])
        expect(result.renderData.layoutData.legacy.result).toBe(4)
        expect(result.layoutVariables.empty).toEqual([])
    })
    test.each(['return null;', 'return [1];', 'return 3;', 'if (false) return {};'])('reports invalid explicit layout return: %s', async code => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: code } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(String(renderData.layoutData.demo.__layoutError)).toMatch(/return.*object/i)
    })
    test('preserves image aliases and explicit returns through export, import, and cloning', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = { name: 'Original', author: '', lastModified: 1, backgroundType: 0, images: [{ id: 1, name: 'new', value: 'asset' }], formulaJavaScript: 'const helper = 2; return { total: helper };', htmlTemplate: '{{image.new}} {{img.new}} {{total}}' }
        const exported = savedToExportLayout(original)
        const imported = exportToSavedLayout(exported)
        const clone = { ...original, name: 'Clone' }
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { original, imported, clone }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['original', 'imported', 'clone']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(imported.formulaJavaScript).toBe(original.formulaJavaScript)
        expect(imported.htmlTemplate).toBe(original.htmlTemplate)
        for (const id of ['original', 'imported', 'clone']) {
            const data = { ...result.renderData.commonData, ...result.renderData.layoutData[id] }
            expect(renderHtmlTemplate(original.htmlTemplate, data)).toBe('asset asset 2')
            expect(result.layoutVariables[id].map(v => v.name)).toEqual(['total'])
        }
    })
    test('retains the originating module ID for shared exports', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: {}, modules: [{ id: 'metrics', name: 'Metrics', dependencies: [], source: 'var total = 7;' }] } as any)
        const builder = new StreamDataBuilder(api)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { sharedFormulaVariables } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sharedFormulaVariables).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'metrics.total', value: 7, moduleId: 'metrics' })]))
    })
    test('keeps selected editors, dashboard consumers, and extension previews current', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: {
            preview: { name: 'Preview', stared: true, formulaJavaScript: 'var result = 1;' },
            hidden: { name: 'Hidden', stared: false, formulaJavaScript: 'var result = 2;' },
            dashboard: { name: 'Dashboard', formulaJavaScript: 'var result = 3;' },
            editor: { name: 'Editor', formulaJavaScript: 'var result = 4;' }
        }, view: ['preview', 'hidden'], modules: [] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')
        builder.setIncludePreviewLayouts(true)
        builder.setAdditionalLayouts(['dashboard'])
        await builder.updateShowingLayoutId('editor')
        let data: any
        builder.onDataChanged = async (_variables, renderData) => { data = renderData.layoutData }

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Object.keys(data).sort()).toEqual(['dashboard', 'editor', 'preview'])
        expect(data.dashboard.result).toBe(3)
        expect(data.editor.result).toBe(4)
    })
    test('refreshes overview consumers and explicit requests independently of overlays', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: {
            overview: { name: 'Overview', formulaJavaScript: 'var result = input * 2;', htmlTemplate: '{{result}}' }
        }, modules: [] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        let input = 1
        builder.addBuilder({ getName: () => 'example', getVariables: async () => [{ name: 'input', value: input }] })
        await builder.updateState('stream')
        const snapshots: any[] = []
        builder.onDataChanged = async (_variables, data) => { snapshots.push(data.layoutData.overview?.result) }

        // ============================================================================
        // ACT
        // ============================================================================
        builder.setAdditionalLayouts(['overview'])
        await builder.tick()
        input = 3
        builder.requestRefresh()
        await builder.tick()
        builder.setAdditionalLayouts([])
        await builder.tick()
        const requested = await builder.getVariablesAndData(undefined, undefined, new Set(['overview']))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(snapshots).toEqual([2, 6, undefined])
        expect(requested.renderData.layoutData.overview.result).toBe(6)
    })
    test('calculates active layouts without evaluating unused layouts during an update', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: {
            active: { name: 'Active', formulaJavaScript: 'var value = 1;', htmlTemplate: '{{value}}' },
            unused: { name: 'Unused', formulaJavaScript: 'var value = 2;', htmlTemplate: '{{value}}' }
        }, modules: [] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        const operations: string[] = []
        builder.operation = (stage, event, index) => operations.push(`${stage}:${event}:${index}`)
        await builder.updateState('stream')
        builder.setUsedLayouts(['active'])
        let data: any
        builder.onDataChanged = async (_variables, renderData) => { data = renderData }

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(data.layoutData.active.value).toBe(1)
        expect(data.layoutData.unused).toBeUndefined()
        expect(operations).toContain('layout:start:0')
        expect(operations).not.toContain('layout:start:1')
        expect(data.layouts.unused).toBeDefined()
    })
    test('yields to pending events between expensive variable builders in direct mode', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage(), builder = new StreamDataBuilder(api as IApiStorage), events: string[] = []
        api.loadLastMock.mockResolvedValue({}); api.loadItemsMock.mockResolvedValue({}); api.loadStreamMock.mockResolvedValue({ layouts: {}, modules: [] } as any)
        builder.directEvaluation = true
        let now = 0
        builder.addBuilder({ getName: () => 'first', getVariables: async () => { events.push('first'); now = 20; return [] } })
        builder.addBuilder({ getName: () => 'second', getVariables: async () => { events.push('second'); return [] } })
        await builder.updateState('stream')
        const clock = jest.spyOn(performance, 'now').mockImplementation(() => now)
        const channel = Object.getOwnPropertyDescriptor(globalThis, 'MessageChannel')
        Object.defineProperty(globalThis, 'MessageChannel', { configurable: true, value: undefined })
        const event = new Promise<void>(resolve => setTimeout(() => { events.push('pending'); resolve() }, 0))
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await builder.getVariablesAndData()
            await event
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(events).toEqual(['first', 'pending', 'second'])
        } finally {
            clock.mockRestore()
            if (channel) Object.defineProperty(globalThis, 'MessageChannel', channel); else delete (globalThis as any).MessageChannel
        }
    })
    test('calculates small layout sets without waiting for one timer per layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [String(index), { name: `Layout ${index}`, htmlTemplate: '{{value}}' }])), modules: [] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')
        const clock = jest.spyOn(performance, 'now').mockReturnValue(0)
        const timers = jest.spyOn(globalThis, 'setTimeout')

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.getVariablesAndData()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(timers).not.toHaveBeenCalled()
        timers.mockRestore()
        clock.mockRestore()
    })

    test('yields to browser events after a processed update', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        jest.useFakeTimers()
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: {}, modules: [] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        const tick = jest.spyOn(builder, 'tick').mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('stop'))

        // ============================================================================
        // ACT
        // ============================================================================
        const loop = builder.loop().catch(() => undefined)
        await Promise.resolve()
        await Promise.resolve()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(tick).toHaveBeenCalledTimes(1)
        await jest.advanceTimersByTimeAsync(200)
        await loop
        expect(tick).toHaveBeenCalledTimes(2)
        jest.useRealTimers()
    })

    test('refreshes an active clock-based layout at the stream cadence', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { clock: { name: 'Clock', formulaJavaScript: 'return { elapsed: Date.now() };', htmlTemplate: '{{elapsed}}' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addTemporalBuilder({ getTemporalName: () => 'clockSource', getTemporalVariables: async () => [] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['clock'])
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await builder.tick(0)
        const early = await builder.tick(199)
        const next = await builder.tick(200)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([first, early, next]).toEqual([true, false, true])
    })

    test('should refresh temporal stream data at least once per second when temporal builders exist', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const apiStorage = new MockApiStorage()
        apiStorage.loadLastMock.mockResolvedValue({})
        apiStorage.loadItemsMock.mockResolvedValue({})
        apiStorage.loadStreamMock.mockResolvedValue({
            layouts: {
                hunt: {
                    name: 'Hunter',
                    backgroundType: 0,
                    htmlTemplate: '{{clock.total}}',
                    author: 'test',
                    lastModified: 0,
                    schema: 1,
                },
            },
        } as any)

        const builder = new StreamDataBuilder(apiStorage as IApiStorage)
        let temporalValue = 0
        builder.addTemporalBuilder({
            getTemporalName: () => 'clock',
            getTemporalVariables: async () => [{ name: 'clock', value: { ...emptyTemporalValue(), total: temporalValue++, count: 1, history: [] } }],
        })
        let sendClientDataCalls = 0
        builder.sendClientData = (async (_data: any) => { sendClientDataCalls++ }) as any

        await builder.updateState('stream')
        await builder.updateState('last')
        await builder.updateState('items')
        builder.setUsedLayouts(['hunt'])

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick(0)
        await builder.tick(500)
        await builder.tick(1000)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sendClientDataCalls).toBe(2)
    })
    test('shows why projecting only an array length cannot supply its rows', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', htmlTemplate: '{{view.rows.length}}', formulaJavaScript: 'return { view: { rows: [{ n: "Ore" }] } };' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(['demo'])
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick()
        const rows = publish.mock.calls[0][0].layoutData.demo.view.rows
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual({ length: 1 })
        expect(Array.isArray(rows)).toBe(false)
    })
    test.each([false, true])('preserves referenced parent values with multiple layouts, reverse order %s', async reverse => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const formulaJavaScript = 'return { view: { rows: [{ n: "Ore" }, { n: "Oil" }], empty: [] } };'
        const parent = { name: 'Parent', htmlTemplate: '{{#view.rows}}{{n}}{{/view.rows}}{{#view.empty}}{{n}}{{/view.empty}}', formulaJavaScript }
        const child = { name: 'Child', htmlTemplate: '{{view.rows.length}}{{view.empty.length}}', formulaJavaScript }
        const layouts = reverse ? { child, parent } : { parent, child }
        api.loadStreamMock.mockResolvedValue({ layouts, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(Object.keys(layouts))
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick()
        const published = publish.mock.calls[0][0].layoutData
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const id of ['parent', 'child']) {
            expect(published[id].view.rows).toEqual([{ n: 'Ore' }, { n: 'Oil' }])
            expect(published[id].view.empty).toEqual([])
        }
    })
})

describe('stream layout result validation', () => {
    test('rejects a formula that fails at runtime without changing the stored layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const working = { name: 'Working', author: '', lastModified: 0, backgroundType: 0, formulaJavaScript: 'var result = 1;' }
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: { one: working }, modules: [] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        const validation = builder.validateLayout('one', { ...working, formulaJavaScript: "throw new Error('bad result');" })

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(validation).rejects.toThrow('bad result')
        expect(builder.getSavedLayouts().one.formulaJavaScript).toBe('var result = 1;')
    })
})

describe('stream data builder next background', () => {
    test('advances the preview background without saving it on the definition', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const apiStorage = new MockApiStorage()
        apiStorage.loadLastMock.mockResolvedValue({})
        apiStorage.loadItemsMock.mockResolvedValue({})
        apiStorage.loadStreamMock.mockResolvedValue({
            layouts: {
                hunt: {
                    name: 'Hunter',
                    backgroundType: 0,
                    htmlTemplate: '',
                    author: 'test',
                    lastModified: 0,
                    schema: 1,
                },
            },
        } as any)

        const builder = new StreamDataBuilder(apiStorage as IApiStorage)
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.nextBackground('hunt', { sheet: {}, features: [Feature.client] })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(apiStorage.saveLayoutMock).not.toHaveBeenCalled()
    })

    test('does not save a preview background on the definition', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const apiStorage = new MockApiStorage()
        apiStorage.loadLastMock.mockResolvedValue({})
        apiStorage.loadItemsMock.mockResolvedValue({})
        apiStorage.loadStreamMock.mockResolvedValue({
            layouts: {
                hunt: {
                    name: 'Hunter',
                    backgroundType: 7,
                    htmlTemplate: '',
                    author: 'test',
                    lastModified: 0,
                    schema: 1,
                },
            },
        } as any)

        const builder = new StreamDataBuilder(apiStorage as IApiStorage)
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        await builder.setBackground('hunt', 5, { sheet: {}, features: [Feature.client, Feature.streamBackgroundInDevelopment] })

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(apiStorage.saveLayoutMock).not.toHaveBeenCalled()
    })
})

describe('shared module stream data', () => {
    test('preserves explicit source values and module IDs that overlap host inputs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage() as any
        api.loadTraderState = async () => ({ favorites: ['host'], options: {}, hidden: {} })
        api.loadItemsMock.mockResolvedValue({ map: { host: {} } })
        api.loadStreamMock.mockResolvedValue({ layouts: {}, modules: [{ id: 'layoutSources', name: 'User module', dependencies: [], source: 'var mine = true;' }] })
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'user', getVariables: async () => [
            { name: 'traderSource', value: { favorites: ['user'] } },
            { name: 'traderItemMetadata', value: { user: {} } },
            { name: 'designSystemData', value: { selected: 'user' } },
            { name: 'hunterInventoryModuleId', value: 'custom' },
        ] })
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.commonData.traderSource).toEqual({ favorites: ['user'] })
        expect(renderData.commonData.traderItemMetadata).toEqual({ user: {} })
        expect(renderData.commonData.designSystemData).toEqual({ selected: 'user' })
        expect(renderData.commonData.hunterInventoryModuleId).toBe('custom')
        expect(renderData.commonData.layoutSources).toEqual({ mine: true })
    })
    test('supplies retained log lines from the event module only to legacy consumers', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const events = initialSharedModules().find(module => module.id === 'gameLogEvents')!
        api.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', dependencies: ['gameLogEvents'], formulaJavaScript: 'return { first: raw[0].serial };', htmlTemplate: '{{first}}' } }, modules: [events] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'log', getVariables: async () => [{ name: 'gameLogSource', value: { checkpoint: { raw: [{ serial: 1, data: {} }] }, events: [{ serial: 2, data: {} }] } }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['legacy'])
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.legacy.first).toBe(2)
        expect((renderData.layoutData.legacy.raw as any[]).map(line => line.serial)).toEqual([2, 1])
        expect(renderData.commonData.raw).toBeUndefined()
    })
    test('recomputes shared outputs independently of the selected layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        const layouts = Object.fromEntries(['first', 'second'].map(id => [id, {
            name: id, dependencies: ['shared'], backgroundType: 0, htmlTemplate: '{{shared.value}}', author: 'test', lastModified: 0,
            formulaJavaScript: 'var local = shared.value;'
        }]))
        const state = { layouts, modules: [{ id: 'shared', name: 'Shared', source: 'var value = 1;', enabled: true, dependencies: [] }] }
        api.loadStreamMock.mockResolvedValue(state as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')
        await builder.updateShowingLayoutId('first')
        // ============================================================================
        // ACT
        // ============================================================================
        const first = await builder.getVariablesAndData()
        state.modules[0].source = 'var value = 2;'
        await builder.updateState('stream')
        const updated = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.renderData.commonData.shared).toEqual({ value: 1 })
        expect(updated.renderData.commonData.shared).toEqual({ value: 2 })
        expect(updated.renderData.layoutData.first.local).toBe(2)
        expect(updated.renderData.layoutData.second.local).toBe(2)
        expect(updated.variables.single.formula).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'shared', value: { value: 2 } }),
            expect.objectContaining({ name: 'shared.value', value: 2 }),
            expect.objectContaining({ name: 'local', value: 2 })
        ]))
    })
    test('exposes the saved Hunter module ID independently of the selected layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: {}, hunterModuleId: 'myInventory', modules: [initialSharedModules().find(module => module.id === 'hunterItems'),
            { id: 'myInventory', name: 'Inventory', source: 'var ready = true;', enabled: true, dependencies: [] }
        ] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.commonData.hunterInventoryModuleId).toBe('myInventory')
        expect(result.renderData.commonData.myInventory).toEqual({ ready: true })
        expect(result.renderData.commonData.hunterItems).toMatchObject({ selectedOutput: { ready: true }, selectedError: '' })
        expect(result.renderData.commonData.hunterItemsOutput).toBeUndefined()
    })
    test.each(['standalone', 'extension'])('publishes legacy Hunter inputs per layout in %s mode', async mode => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        ;(api as any).traderSourceMode = mode
        const hunter = initialSharedModules().find(module => module.id === 'hunterItems')!
        api.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', dependencies: ['hunterItems'], htmlTemplate: '<div data-hunter-items></div>' } }, hunterModuleId: 'custom', modules: [hunter, { id: 'custom', name: 'Custom', dependencies: [], source: 'var ready = true;' }] } as any)
        const builder = new StreamDataBuilder(api)
        const publish = jest.fn().mockResolvedValue(undefined)
        builder.sendClientData = publish
        await builder.updateState('stream')
        builder.setUsedLayouts(['legacy'])
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(publish.mock.calls[0][0].layoutData.legacy.hunterItemsOutput).toEqual({ ready: true })
        expect(publish.mock.calls[0][0].commonData.hunterItemsOutput).toBeUndefined()
    })

})



describe('selected formula variables', () => {
    test('provides declared module variables to layout JavaScript and the Variables table', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        const layout = { name: 'Hunt', backgroundType: 0, author: 'test', lastModified: 0,
            dependencies: ['inventoryChanges'], formulaJavaScript: 'var huntValue = inventoryChanges.total;' }
        api.loadStreamMock.mockResolvedValue({ layouts: { hunt: layout }, modules: [
            { id: 'inventoryChanges', name: 'Inventory', dependencies: [], source: 'var total = 42;' }
        ] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')
        await builder.updateShowingLayoutId('hunt')

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()
        const roundTrip = exportToSavedLayout(savedToExportLayout(layout))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.layoutData.hunt.huntValue).toBe(42)
        expect(result.variables.single.formula).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'inventoryChanges.total', value: 42 })
        ]))
        expect(roundTrip.dependencies).toEqual(['inventoryChanges'])
    })
    test('reports a missing layout dependency even when its source does not reference it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: { hunt: { name: 'Hunt', backgroundType: 0,
            author: 'test', lastModified: 0, dependencies: ['missing'], formulaJavaScript: 'var value = 1;' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')
        await builder.updateShowingLayoutId('hunt')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.layoutData.hunt['!error']).toContain('missing')
        expect(result.variables.single.formula).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: '!error', value: expect.stringContaining('missing') })
        ]))
    })
    test('shows the selected module exports locally and switches back to layout variables', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        const state = { layouts: { layout: { name: 'Layout', backgroundType: 0,
            author: 'test', lastModified: 0, formulaJavaScript: 'var layoutValue = 7;' } },
            modules: [{ id: 'moduleA', name: 'Module A', enabled: true, dependencies: [], source: 'var loot = 42;' }] }
        api.loadStreamMock.mockResolvedValue(state as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')
        await builder.updateShowingLayoutId('layout')
        // ============================================================================
        // ACT
        // ============================================================================
        const layout = await builder.getVariablesAndData()
        await builder.updateShowingModuleId('moduleA')
        const module = await builder.getVariablesAndData()
        state.modules[0].source = 'var loot = 43;'
        await builder.updateState('stream')
        const editedModule = await builder.getVariablesAndData()
        await builder.updateShowingLayoutId('layout')
        const layoutAgain = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.variables.single.formula).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'layoutValue', value: 7 })]))
        expect(module.variables.single.formula).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'loot', value: 42, isSelectedModuleVariable: true }),
            expect.objectContaining({ name: 'moduleA.loot', value: 42 })
        ]))
        expect(module.variables.single.formula.some(variable => variable.name === 'layoutValue')).toBe(false)
        expect(editedModule.variables.single.formula).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: 'loot', value: 43, isSelectedModuleVariable: true }),
            expect.objectContaining({ name: 'moduleA.loot', value: 43 })
        ]))
        expect(layoutAgain.variables.single.formula.some(variable => variable.name === 'loot')).toBe(false)
        expect(layoutAgain.variables.single.formula).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'layoutValue', value: 7 })]))
    })
    test('reports a selected module error as a formula variable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: {}, modules: [
            { id: 'broken', name: 'Broken', enabled: true, dependencies: [], source: 'throw new Error("failed");' }
        ] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')
        await builder.updateShowingModuleId('broken')
        // ============================================================================
        // ACT
        // ============================================================================
        const { variables } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(variables.single.formula).toEqual(expect.arrayContaining([
            expect.objectContaining({ name: '!error', value: expect.stringContaining('failed'), isSelectedModuleVariable: true })
        ]))
    })

})

describe('bundled layout parameters', () => {
    test('the default hunting layout uses the shared inventory module', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: { hunt: huntLayout }, modules: [
            { id: 'inventoryChanges', name: 'Inventory changes', dependencies: [], source: 'var available = true; var incomplete = false; var huntingDeltaNoMarkup = 5; var huntingDeltaWithMarkup = 6;' }, ...huntingDependencies
        ] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [
            { name: 'inventoryTime', value: 1 }, { name: 'loot', value: [] },
            { name: 'inventorySessionSettings', value: { showMarkup: false } },
            ...['damageInflicted', 'targetDodgedAttack', 'targetEvadedAttack', 'lootStats', 'killsStats'].map(name => ({ name, value: emptyTemporalValue() }))
        ] as any })
        await builder.updateState('stream')
        await builder.updateShowingLayoutId('hunt')
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(huntLayout.dependencies).toContain('inventoryChanges')
        expect(result.renderData.layoutData.hunt['!error']).toBeUndefined()
        expect(result.renderData.layoutData.hunt).toMatchObject({ deltaNow: '5.00', dpp: '2.80', deltaBackColor1: 'green' })
    })

    test('demonstrates why an unavailable inventory module produces NaN when its missing total is converted', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const common = { inventoryHistory: [], inventorySessionBoundary: 0, inventorySessionSettings: {}, inventoryMarkups: {} }

        // ============================================================================
        // ACT
        // ============================================================================
        const result = evaluateSharedModules([DEFAULT_INVENTORY_CHANGES_MODULE, DEFAULT_INVENTORY_SETTINGS_MODULE], common as any)
        const inventory = result.outputs.inventoryChanges as any

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(inventory.available).toBe(false)
        expect(inventory.huntingDeltaNoMarkup).toBeUndefined()
        expect(Number(inventory.huntingDeltaNoMarkup).toFixed(2)).toBe('NaN')
    })

    test('demonstrates that an absent inventory timestamp throws when read directly', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const readTimestamp = new Function('return inventoryTime')

        // ============================================================================
        // ACT
        // ============================================================================
        const read = () => readTimestamp()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(read).toThrow(ReferenceError)
    })

    test('shows unavailable hunting totals when the inventory timestamp is absent or invalid', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const timestamps = [undefined, null, NaN]
        const results: any[] = []
        for (const timestamp of timestamps) {
            const api = new MockApiStorage()
            api.loadLastMock.mockResolvedValue({})
            api.loadItemsMock.mockResolvedValue({})
            api.loadStreamMock.mockResolvedValue({ layouts: { hunt: huntLayout }, modules: [
                { id: 'inventoryChanges', name: 'Inventory changes', dependencies: [], source: 'var available = true; var incomplete = false; var huntingDeltaNoMarkup = 5; var huntingDeltaWithMarkup = 6;' }, ...huntingDependencies
            ] } as any)
            const builder = new StreamDataBuilder(api as IApiStorage)
            builder.addBuilder({ getName: () => 'test', getVariables: async () => [
                ...(timestamp === undefined ? [] : [{ name: 'inventoryTime', value: timestamp }]),
                { name: 'loot', value: [] }, { name: 'inventorySessionSettings', value: { showMarkup: false } },
                ...['damageInflicted', 'targetDodgedAttack', 'targetEvadedAttack', 'lootStats', 'killsStats'].map(name => ({ name, value: emptyTemporalValue() }))
            ] as any })
            await builder.updateState('stream')
            results.push((await builder.getVariablesAndData()).renderData.layoutData.hunt)
        }

        // ============================================================================
        // ACT
        // ============================================================================
        const messages = results.map(data => renderHtmlTemplate(huntLayout.htmlTemplate, data))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results.every(data => data['!error'] === undefined && data.huntingAvailable === false && data.deltaNow === '' && data.dpp === '2.80')).toBe(true)
        expect(results.every(data => data.huntingError.includes('Inventory timestamp unavailable') && data.dps === '0.0')).toBe(true)
        expect(messages.every(html => html.includes('Inventory timestamp unavailable') && !html.includes('NaN'))).toBe(true)
    })

    test('shows an unavailable hunting state instead of NaN when inventory totals are missing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: { hunt: huntLayout }, modules: [
            { id: 'inventoryChanges', name: 'Inventory changes', dependencies: [], source: "var available = false; var error = 'Inventory baseline unavailable';" }, ...huntingDependencies
        ] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [
            { name: 'inventoryTime', value: 1 }, { name: 'loot', value: [] },
            { name: 'inventorySessionSettings', value: { showMarkup: false } },
            ...['damageInflicted', 'targetDodgedAttack', 'targetEvadedAttack', 'lootStats', 'killsStats'].map(name => ({ name, value: emptyTemporalValue() }))
        ] as any })
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()
        const data = result.renderData.layoutData.hunt

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(data.huntingAvailable).toBe(false)
        expect(data.huntingError).toContain('Inventory baseline unavailable')
        expect(data.deltaNow).toBe('')
        expect(data.return_).toBe('')
        expect(data.dpp).toBe('2.80')
        expect([data.deltaNow, data.return_, data.dpp]).not.toContain('NaN')
        expect(renderHtmlTemplate(huntLayout.htmlTemplate, data)).toContain('Inventory baseline unavailable')
    })

    test('rejects incomplete or malformed hunting module results without showing NaN', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sources = [
            'var available = true; var incomplete = true; var huntingDeltaNoMarkup = 4; var huntingDeltaWithMarkup = 4;',
            'var available = true; var incomplete = false; var huntingDeltaWithMarkup = 4;',
        ]
        const results: any[] = []
        for (const source of sources) {
            const api = new MockApiStorage()
            api.loadLastMock.mockResolvedValue({})
            api.loadItemsMock.mockResolvedValue({})
            api.loadStreamMock.mockResolvedValue({ layouts: { hunt: huntLayout }, modules: [{ id: 'inventoryChanges', name: 'Inventory changes', dependencies: [], source }, ...huntingDependencies] } as any)
            const builder = new StreamDataBuilder(api as IApiStorage)
            builder.addBuilder({ getName: () => 'test', getVariables: async () => [
                { name: 'inventoryTime', value: 1 }, { name: 'loot', value: [] }, { name: 'inventorySessionSettings', value: { showMarkup: false } },
                ...['damageInflicted', 'targetDodgedAttack', 'targetEvadedAttack', 'lootStats', 'killsStats'].map(name => ({ name, value: emptyTemporalValue() }))
            ] as any })
            await builder.updateState('stream')
            results.push((await builder.getVariablesAndData()).renderData.layoutData.hunt)
        }

        // ============================================================================
        // ACT
        // ============================================================================
        const messages = results.map(data => renderHtmlTemplate(huntLayout.htmlTemplate, data))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results.every(data => data.huntingAvailable === false && data.deltaNow === '' && data.return_ === '')).toBe(true)
        expect(messages.every(html => !html.includes('NaN') && html.includes('unavailable'))).toBe(true)
    })

    test('shows the dependency error when the inventory module is missing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: { hunt: huntLayout }, modules: [] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        await builder.updateState('stream')

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()
        const data = result.renderData.layoutData.hunt
        const html = renderHtmlTemplate(huntLayout.htmlTemplate, data)
        const sent: any[] = []
        builder.sendClientData = async delta => { sent.push(delta) }
        builder.setUsedLayouts(['hunt'])
        await builder.tick(0)

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(data.__layoutError).toContain('inventoryChanges')
        expect(html).toContain('inventoryChanges')
        expect(html).not.toContain('NaN')
        expect(sent[0].layoutData.hunt.__layoutError).toContain('inventoryChanges')
    })

    test('globals and skills formulas read parameters directly', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadLastMock.mockResolvedValue({})
        api.loadItemsMock.mockResolvedValue({})
        api.loadStreamMock.mockResolvedValue({ layouts: { globals: globalsLayout, skills: skillsLayout }, modules: [{ id: 'gameLogEvents', name: 'Events', dependencies: [], source: 'var sourceAvailable = true; var globalEvents = [];' }, { id: 'accountStatus', name: 'Account', dependencies: [], source: "var accountAvatar = 'Player';" }, { id: 'gameLogSummary', name: 'Summary', dependencies: [], source: 'var skillGains = []; var summarySourceAvailable = true;' }] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [
            { name: 'global', value: [] }, { name: 'raw', value: [] }, { name: 'avatar', value: 'Player' }, { name: 'skill', value: [] }
        ] })
        await builder.updateState('stream')
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.globals['!error']).toBeUndefined()
        expect(renderData.layoutData.skills['!error']).toBeUndefined()
        expect(renderData.layoutData.globals.isAll).toBe(true)
        expect(renderData.layoutData.skills.totalRow).toMatchObject({ count: 0, value: '0.0000' })
    })
})

 describe('variables overlay', () => {
    test('renders the bundled Variables layout from edited catalog output', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const stream = createInitialStreamState()
        const catalog = stream.modules!.find(module => module.id === 'variablesCatalog')!
        catalog.source = 'var available = true; var values = { customValue: "from module" }; var metadata = {}; var rows = [{ name: "customValue", value: "from module" }];'
        api.loadStreamMock.mockResolvedValue(stream)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'example', value: 'source' }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['entropiaflow.variables'])
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.variables']))
        const rows = (renderData.layoutData['entropiaflow.variables'] as any).filteredVariableRows
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'customValue', value: 'from module' })]))
        expect(rows).not.toEqual(expect.arrayContaining([expect.objectContaining({ name: 'example' })]))
    })
    test('isolates source records from an edited catalog module', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const catalog = { ...initialSharedModules().find(module => module.id === 'variablesCatalog')!, source: 'streamSourceRecords.values.example.nested = "changed"; var available = true; var values = streamSourceRecords.values; var metadata = streamSourceRecords.metadata; var rows = [];' }
        api.loadStreamMock.mockResolvedValue({ layouts: { copy: { name: 'Copy', dependencies: ['variablesCatalog'], formulaJavaScript: 'return { shown: variablesCatalog.values.example.nested };' } }, modules: [catalog] } as any)
        const builder = new StreamDataBuilder(api)
        builder.trustedPlainContext = true
        builder.directEvaluation = true
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'example', value: { nested: 'original' } }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['copy'])
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['copy']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.copy.shown).toBe('changed')
        expect((renderData.commonData.example as any).nested).toBe('original')
    })
    test('isolates catalog data from edits in another layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const catalog = initialSharedModules().find(module => module.id === 'variablesCatalog')!
        api.loadStreamMock.mockResolvedValue({ layouts: {
            first: { name: 'First', dependencies: ['variablesCatalog'], formulaJavaScript: 'variablesCatalog.values.example.nested = "changed"; return { value: variablesCatalog.values.example.nested };' },
            second: { name: 'Second', dependencies: ['variablesCatalog'], formulaJavaScript: 'return { value: variablesCatalog.values.example.nested };' },
        }, modules: [catalog] } as any)
        const builder = new StreamDataBuilder(api)
        builder.trustedPlainContext = true
        builder.directEvaluation = true
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'example', value: { nested: 'original' } }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['first', 'second'])
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['first', 'second']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.first.value).toBe('changed')
        expect(renderData.layoutData.second.value).toBe('original')
        expect((renderData.commonData.example as any).nested).toBe('original')
    })
    test('reports a missing catalog instead of inventing legacy rows', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { copy: { name: 'Copy', builtinDataSources: ['commonVariables'], htmlTemplate: '{{#variableRows}}{{name}}{{/variableRows}}' } }, modules: [] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'example', value: 'source' }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['copy'])
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.copy.variableRows).toBeUndefined()
        expect(renderData.layoutData.copy.__layoutError).toContain('variablesCatalog')
    })
    test('uses an edited catalog module and preserves explicit layout values', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const catalog = { ...initialSharedModules().find(module => module.id === 'variablesCatalog')!, source: 'var available = true; var values = { edited: streamSourceRecords.values.example }; var metadata = {}; var rows = [{ name: "edited", value: "custom" }];' }
        api.loadStreamMock.mockResolvedValue({ layouts: { copy: { name: 'Copy', dependencies: ['variablesCatalog'], builtinDataSources: ['commonVariables'], state: { variableRows: [{ name: 'mine', value: 'state' }] }, formulaJavaScript: 'return { raw: streamVariables.edited };', htmlTemplate: '{{raw}}' } }, modules: [catalog] } as any)
        const builder = new StreamDataBuilder(api)
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'example', value: 'source' }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['copy'])
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.copy.raw).toBe('source')
        expect(renderData.layoutData.copy.variableRows).toEqual([{ name: 'mine', value: 'state' }])
        expect(renderData.commonData.variableRows).toBeUndefined()
        expect(catalog.source).toContain('custom')
    })
    test('keeps the source input and its producer when a module shares its name', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { 'entropiaflow.variables': { name: 'Variables', dependencies: ['variablesCatalog'], author: 'test', lastModified: 0 } }, modules: [initialSharedModules().find(module => module.id === 'variablesCatalog'), { id: 'shared', name: 'Shared', source: 'var value = 7;', dependencies: [] }] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        builder.addBuilder({ getName: () => 'account', getVariables: async () => [{ name: 'shared', value: 'input' }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['entropiaflow.variables'])
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()
        const layout = result.renderData.layoutData['entropiaflow.variables']
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.streamVariables).toMatchObject({ shared: 'input' })
        expect(layout.streamVariableMetadata).toMatchObject({ shared: { source: 'account', description: '' } })
        expect(result.renderData.commonData.shared).toBe('input')
    })
    test('provides shared source and description metadata for stream variables', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { 'entropiaflow.variables': { name: 'Variables', dependencies: ['variablesCatalog'], author: 'test', lastModified: 0 } }, modules: [initialSharedModules().find(module => module.id === 'variablesCatalog')] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        builder.addBuilder({ getName: () => 'account', getVariables: async () => [{ name: 'avatar', value: 'Trader', description: 'Avatar name' }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['entropiaflow.variables'])
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((result.renderData.layoutData['entropiaflow.variables'].streamVariableMetadata as any).avatar).toEqual({ source: 'account', description: 'Avatar name' })
    })
    test('lists source inputs without shared module outputs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { 'entropiaflow.variables': { name: 'Variables', dependencies: ['variablesCatalog'], backgroundType: 0, author: 'test', lastModified: 0 } }, modules: [initialSharedModules().find(module => module.id === 'variablesCatalog'), { id: 'shared', name: 'Shared', source: 'var value = 7;', dependencies: [] }] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'example', value: 'hello' }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['entropiaflow.variables'])

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData()

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.layoutData['entropiaflow.variables'].variableRows).toEqual(expect.arrayContaining([{ name: 'example', value: 'hello' }]))
        expect(result.renderData.layoutData['entropiaflow.variables'].variableRows).not.toEqual(expect.arrayContaining([{ name: 'shared', value: '{"value":7}' }]))
        expect(result.renderData.layoutData['entropiaflow.variables'].streamVariables).toMatchObject({ example: 'hello' })
        expect(result.renderData.layoutData['entropiaflow.variables'].streamVariables).not.toHaveProperty('shared')
        expect(result.renderData.layoutData['entropiaflow.variables'].streamVariables).toHaveProperty('layoutSources.definitions')
        expect(result.renderData.layoutData['entropiaflow.variables'].streamVariables).not.toHaveProperty('layoutNavigation')
        expect(result.renderData.layoutData['entropiaflow.variables'].streamVariables).not.toHaveProperty('hunterItemsOutput')
        expect(result.renderData.layoutData['entropiaflow.variables'].streamVariableMetadata).toMatchObject({ example: { source: 'test', description: '' } })
    })
    test('supplies live variables to cloned Variables layouts without replacing user values', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        const template = '<div data-search-scope>{{#variableRows}}{{name}} {{value}}{{/variableRows}}</div>'
        const base = { name: 'Variables', dependencies: ['variablesCatalog'], backgroundType: 0, author: 'test', lastModified: 0, htmlTemplate: template }
        api.loadStreamMock.mockResolvedValue({ layouts: {
            'entropiaflow.variables': base,
            legacyClone: { ...base, name: 'Copy' },
            editedClone: { ...base, htmlTemplate: '{{#variableRows}}{{name}}{{/variableRows}}', builtinDataSources: ['commonVariables'] },
            unrelated: { ...base, htmlTemplate: '{{somethingElse}}' },
            custom: { ...base, state: { variableRows: [{ name: 'mine', value: 'custom' }] } },
        } } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        let currentValue = 'hello'
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'example', value: currentValue }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['legacyClone', 'editedClone', 'custom'])
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        currentValue = 'updated'
        builder.requestRefresh()
        const updated = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.legacyClone.variableRows).toEqual(expect.arrayContaining([{ name: 'example', value: 'hello' }]))
        expect(renderData.layoutData.editedClone.variableRows).toEqual(expect.arrayContaining([{ name: 'example', value: 'hello' }]))
        expect(renderData.layoutData.unrelated.variableRows).toBeUndefined()
        expect(renderData.layoutData.custom.variableRows).toEqual([{ name: 'mine', value: 'custom' }])
        expect(updated.renderData.layoutData.legacyClone.variableRows).toEqual(expect.arrayContaining([{ name: 'example', value: 'updated' }]))
    })

    test('supplies Variables rows to layout JavaScript before calculation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const api = new MockApiStorage()
        api.loadStreamMock.mockResolvedValue({ layouts: { copy: { name: 'Copy', dependencies: ['variablesCatalog'], builtinDataSources: ['commonVariables'], formulaJavaScript: 'return { found: variableRows.filter(function(row) { return row.name === "example"; }).length, raw: streamVariables.example };' } }, modules: [initialSharedModules().find(module => module.id === 'variablesCatalog')] } as any)
        const builder = new StreamDataBuilder(api as IApiStorage)
        builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'example', value: 'hello' }] })
        await builder.updateState('stream')
        builder.setUsedLayouts(['copy'])
        // ============================================================================
        // ACT
        // ============================================================================
        const { renderData } = await builder.getVariablesAndData()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(renderData.layoutData.copy.found).toBe(1)
        expect(renderData.layoutData.copy.raw).toBe('hello')
    })

})

test.each(['standalone', 'extension'])('updates Trader results after inventory or settings changes in %s mode', async mode => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    try {
        const api = new MockApiStorage()
        ;(api as any).traderSourceMode = mode
        api.loadLastMock.mockResolvedValue({ blacklist: [], permanentBlacklist: [], peds: [] })
        let trader = { favorites: [] as string[], options: { reserve: false, auction: false, aggregateRefined: false }, hidden: { show: false, name: [] as string[], container: [] as string[], value: -1 } }
        ;(api as any).loadTraderState = async () => trader
        api.loadItemsMock.mockResolvedValue({ map: {} } as any)
        const stream = createInitialStreamState()
        api.loadStreamMock.mockResolvedValue(stream)
        let revision = 'history-1'
        let history = [{ meta: { date: 1 }, itemlist: [{ id: 'one', n: 'Ore', q: '1', v: '2.00', c: 'CARRIED' }] }]
        const builder = new StreamDataBuilder(api)
        builder.directEvaluation = true
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: history as any }, { name: 'inventorySessionBoundary', value: 0 }, { name: 'inventorySessionSettings', value: {} }, { name: 'inventoryMarkups', value: {} }] })
        builder.trustedPlainContext = true
        builder.trackInventorySources(() => revision)
        const stages: string[] = []
        builder.timing = stage => stages.push(stage)
        await builder.updateState('stream')
        const requested = new Set(['entropiaflow.trader-owned-items'])
        await builder.getVariablesAndData(undefined, undefined, requested)
        stages.length = 0
        // ============================================================================
        // ACT
        // ============================================================================
        trader = { ...trader, hidden: { ...trader.hidden, name: ['Ore'] } }
        await builder.updateState('jotai-v1-inventory-hideCriteria')
        const changed = await builder.getVariablesAndData(undefined, undefined, requested)
        const changedStages = [...stages]
        stages.length = 0
        revision = 'history-2'
        history = [{ meta: { date: 2 }, itemlist: [{ id: 'two', n: 'Oil', q: '1', v: '3.00', c: 'CARRIED' }] }]
        const updated = await builder.getVariablesAndData(undefined, undefined, requested)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(changedStages.filter(stage => stage === 'module.direct.cache.hit')).toHaveLength(mode === 'standalone' ? 0 : 1)
        if (mode === 'standalone') expect(changed.renderData.commonData.inventoryChanges).toBeUndefined()
        expect((changed.renderData.commonData.traderInventory as any).owned).toEqual([])
        expect((changed.renderData.layoutData['entropiaflow.trader-owned-items'].ownedView as any).count).toBe(0)
        expect(stages).not.toContain('module.direct.cache.hit')
        expect((updated.renderData.commonData.traderInventory as any).owned).toEqual([expect.objectContaining({ n: 'Oil' })])
    } finally {
        if (!originalClone) delete (globalThis as any).structuredClone
    }
})

test('supplies legacy game-log values to editable layouts without publishing them as source facts', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        legacy: { name: 'Legacy', dependencies: ['gameLogSummary', 'gameLogStats'], htmlTemplate: '{{loot}} {{total}} {{killCount}}', formulaJavaScript: 'return { total: loot.length, killCount: killsStats.count };' },
        user: { name: 'User', state: { loot: 'mine' }, htmlTemplate: '{{loot}}' },
        inspector: { name: 'Inspector', dependencies: ['gameLogSummary'], builtinDataSources: ['layoutCatalog'], state: { layoutSnapshotIds: 'legacy' }, formulaJavaScript: 'return { snapshots: layoutSnapshots };' },
    }, modules: [
        { id: 'gameLogSummary', name: 'Summary', dependencies: [], source: 'var summarySourceAvailable = true; var lootTotals = [{name:"Ore"}];' },
        { id: 'gameLogStats', name: 'Statistics', dependencies: [], source: 'var statsSourceAvailable = true; var statistics = {killsStats:{count:7, total:7, history:[]}};' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData, variables } = await builder.getVariablesAndData(undefined, undefined, new Set(['legacy', 'user', 'inspector']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.commonData).not.toHaveProperty('loot')
    expect(renderData.commonData).not.toHaveProperty('killsStats')
    expect(Object.values(variables.single).flat().some(variable => variable.name === 'loot' || variable.name === 'killsStats')).toBe(false)
    expect(renderData.layoutData.legacy).toMatchObject({ loot: [{ name: 'Ore' }], total: 1, killCount: 7 })
    expect(renderData.layoutData.user.loot).toBe('mine')
    const row = (renderData.layoutData.inspector.snapshots as any).legacy.referencedVariables.find((item: any) => item.name === 'loot')
    expect(row).toMatchObject({ source: 'compatibility', description: expect.stringContaining('gameLogSummary.lootTotals') })
})

test('reports an unavailable module for a legacy game-log layout', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', dependencies: ['gameLogSummary'], htmlTemplate: '{{loot}}' } }, modules: [] } as any)
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'gameLog', getVariables: async () => [{ name: 'gameLogSource', value: { checkpoint: {}, events: [] } }] })
    await builder.updateState('stream')
    builder.setUsedLayouts(['legacy'])
    let published: any
    builder.sendClientData = async delta => { published = delta }
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['legacy']))
    await builder.tick(0)
    const html = renderHtmlTemplate('{{loot}}', renderData.layoutData.legacy)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.legacy.__layoutError).toContain('restore or enable gameLogSummary')
    expect(renderData.layoutData.legacy.__layoutError).toContain('gameLogSummary.lootTotals')
    expect(renderData.layoutData.legacy['!error']).toContain('gameLogSummary')
    expect(published.layoutData.legacy.__layoutError).toContain('gameLogSummary')
    expect(html).toContain('role="alert"')
    expect(html).toContain('gameLogSummary.lootTotals')
})

test('keeps legacy temporal formulas working with module statistics', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', dependencies: ['gameLogStats'], htmlTemplate: '{{recentKills}}' } }, modules: [
        { id: 'gameLogStats', name: 'Statistics', dependencies: [], source: 'var statsSourceAvailable = true; var statistics = {killsStats:{count:2, total:3, history:[{time:1,value:1},{time:2,value:2}]}};' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'legacy-formula', getVariables: async () => [{ name: 'recentKills', value: '=SUM(AFTER(killsStats, 0))' }] })
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['legacy']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.legacy.recentKills).toBe(3)
    expect(renderData.commonData).not.toHaveProperty('killsStats')
})

test('restricts module outputs and legacy aliases to declared layout dependencies', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        allowed: { name: 'Allowed', dependencies: ['accountStatus'], formulaJavaScript: 'return { observed: accountStatus.statusMessage, alias: message };' },
        denied: { name: 'Denied', dependencies: [], formulaJavaScript: 'return { observed: typeof accountStatus, alias: typeof message };' },
    }, modules: [{ id: 'accountStatus', name: 'Account status', dependencies: [], source: 'var statusMessage = "ready";' }] } as any)
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'sources', getVariables: async () => [{ name: 'accountStatusSource', value: {} }] as any })
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['allowed', 'denied']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.allowed).toMatchObject({ observed: 'ready', alias: 'ready' })
    expect(renderData.layoutData.denied).toMatchObject({ observed: 'undefined', alias: 'undefined' })
    expect(renderData.layoutData.denied['!error']).toContain('Add the accountStatus dependency')
    expect(layoutRenderContext(renderData.commonData, renderData.layoutData.allowed).accountStatus).toMatchObject({ statusMessage: 'ready' })
    expect(layoutRenderContext(renderData.commonData, renderData.layoutData.denied)).not.toHaveProperty('accountStatus')
    expect(renderHtmlTemplate('{{accountStatus.statusMessage}}', layoutRenderContext(renderData.commonData, renderData.layoutData.denied))).not.toContain('ready')
    expect(layoutRenderContext(renderData.commonData, undefined)).not.toHaveProperty('accountStatus')
    await expect(builder.validateLayout('denied', builder.getSavedLayouts().denied)).rejects.toThrow('Add the accountStatus dependency')
})

test('preserves a raw stream variable when a module has the same name', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { result: shared };' } }, modules: [{ id: 'shared', name: 'Shared', dependencies: [], source: 'var value = 7;' }] } as any)
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'source', getVariables: async () => [{ name: 'shared', value: 'raw' }] })
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.demo.result).toBe('raw')
    expect(renderData.layoutData.demo.__layoutError).toBeUndefined()
})

test('resolves a declared module whose ID is also a legacy alias', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', dependencies: ['message', 'accountStatus'], formulaJavaScript: 'return { result: message.value };' } }, modules: [
        { id: 'message', name: 'Message module', dependencies: [], source: 'var value = "module";' },
        { id: 'accountStatus', name: 'Account status', dependencies: [], source: 'var statusMessage = "status";' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.demo.result).toBe('module')
    expect(renderData.layoutData.demo.__layoutError).toBeUndefined()
})

test('resolves a declared legacy alias when an undeclared module uses its name', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        demo: { name: 'Demo', dependencies: ['accountStatus'], formulaJavaScript: 'return { result: message };' },
        inspector: { name: 'Inspector', dependencies: ['accountStatus'], state: { layoutSnapshotIds: 'demo' }, formulaJavaScript: 'return { snapshot: layoutSnapshots.demo };' },
        denied: { name: 'Denied', state: { layoutSnapshotIds: 'demo' }, formulaJavaScript: 'return { snapshot: layoutSnapshots.demo };' },
    }, modules: [
        { id: 'message', name: 'Message module', dependencies: [], source: 'var value = "module";' },
        { id: 'accountStatus', name: 'Account status', dependencies: [], source: 'var statusMessage = "status";' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo', 'inspector', 'denied']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.demo.result).toBe('status')
    expect(renderData.layoutData.demo.__layoutError).toBeUndefined()
    expect((renderData.layoutData.inspector.snapshot as any).data.message).toBe('status')
    expect((renderData.layoutData.denied.snapshot as any).data).not.toHaveProperty('message')
})

test('prefers a declared per-overlay module over a same-named legacy alias', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        demo: { name: 'Demo', backgroundType: 1, dependencies: ['message', 'accountStatus'], formulaJavaScript: 'return { result: message.value };' },
    }, modules: [
        { id: 'overlayAppearance', name: 'Appearance', dependencies: [], source: 'var backDark = overlayBackgroundType === 1;' },
        { id: 'message', name: 'Message module', dependencies: ['overlayAppearance'], source: 'if (!overlayAppearance.backDark) throw new Error("No dark background"); var value = "module";' },
        { id: 'accountStatus', name: 'Account status', dependencies: [], source: 'var statusMessage = "status";' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.demo.result).toBe('module')
    expect(renderData.layoutData.demo.__layoutError).toBeUndefined()
})

test('uses each overlay’s declared module output for its legacy alias', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        dark: { name: 'Dark', backgroundType: 1, dependencies: ['accountStatus'], formulaJavaScript: 'return { result: message };' },
        light: { name: 'Light', backgroundType: 0, dependencies: ['accountStatus'], formulaJavaScript: 'return { result: message };' },
    }, modules: [
        { id: 'overlayAppearance', name: 'Appearance', dependencies: [], source: 'var backDark = overlayBackgroundType === 1;' },
        { id: 'accountStatus', name: 'Account status', dependencies: ['overlayAppearance'], source: 'var sourceAvailable = false; var statusMessage = overlayAppearance.backDark ? "dark" : "light";' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['dark', 'light']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.dark.result).toBe('dark')
    expect(renderData.layoutData.light.result).toBe('light')
})

test('does not expose a global module result when its overlay evaluation fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        demo: { name: 'Demo', backgroundType: 1, dependencies: ['metrics'], htmlTemplate: '{{metrics.value}}' },
        inspector: { name: 'Inspector', dependencies: ['metrics'], state: { layoutSnapshotIds: 'demo' }, formulaJavaScript: 'return { snapshot: layoutSnapshots.demo };' },
    }, modules: [
        { id: 'overlayAppearance', name: 'Appearance', dependencies: [], source: 'var backDark = overlayBackgroundType === 1;' },
        { id: 'metrics', name: 'Metrics', dependencies: ['overlayAppearance'], source: 'if (overlayAppearance.backDark) throw new Error("Overlay failed"); var value = "stale";' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo', 'inspector']))
    const context = layoutRenderContext(renderData.commonData, renderData.layoutData.demo)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.commonData.metrics).toEqual({ value: 'stale' })
    expect(context).not.toHaveProperty('metrics')
    expect(context.__layoutError).toContain('Overlay failed')
    expect((renderData.layoutData.inspector.snapshot as any).data).not.toHaveProperty('metrics')
})

test('does not replace a failed declared module with a same-named legacy alias', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        demo: { name: 'Demo', backgroundType: 1, dependencies: ['message', 'accountStatus'], formulaJavaScript: 'return { result: typeof message };' },
    }, modules: [
        { id: 'overlayAppearance', name: 'Appearance', dependencies: [], source: 'var backDark = overlayBackgroundType === 1;' },
        { id: 'message', name: 'Message module', dependencies: ['overlayAppearance'], source: 'if (overlayAppearance.backDark) throw new Error("Overlay failed"); var value = "module";' },
        { id: 'accountStatus', name: 'Account status', dependencies: [], source: 'var statusMessage = "status";' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
    const context = layoutRenderContext(renderData.commonData, renderData.layoutData.demo)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(context).not.toHaveProperty('message')
    expect(context.__layoutError).toContain('Overlay failed')
})

test('does not publish invalid per-overlay legacy error and auction values', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        demo: { name: 'Demo', backgroundType: 1, dependencies: ['traderInventory'], formulaJavaScript: 'return { auction: typeof traderAuction, auctionError: typeof traderAuctionError, sourceError: typeof traderSourceError };' },
    }, modules: [
        { id: 'overlayAppearance', name: 'Appearance', dependencies: [], source: 'var backDark = overlayBackgroundType === 1;' },
        { id: 'traderInventory', name: 'Trader', dependencies: ['overlayAppearance'], source: 'var legacyAuction = null; var legacyAuctionError = 42; var sourceError = 123;' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.demo).toMatchObject({ auction: 'undefined', auctionError: 'undefined', sourceError: 'undefined' })
})

test('resolves layout-version data when a module has the same name', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        alias: { name: 'Alias', dependencies: ['layoutVersions'], state: { layoutDiffTarget: 'target' }, formulaJavaScript: 'return { result: layoutVersionData.targetName };' },
        module: { name: 'Module', dependencies: ['layoutVersionData'], formulaJavaScript: 'return { result: layoutVersionData.marker };' },
        target: { name: 'Target' },
        inspector: { name: 'Inspector', dependencies: ['layoutVersions'], state: { layoutSnapshotIds: 'alias' }, formulaJavaScript: 'return { snapshot: layoutSnapshots.alias };' },
        denied: { name: 'Denied', state: { layoutSnapshotIds: 'alias' }, formulaJavaScript: 'return { snapshot: layoutSnapshots.alias };' },
        moduleInspector: { name: 'Module inspector', dependencies: ['layoutVersionData'], state: { layoutSnapshotIds: 'module' }, formulaJavaScript: 'return { snapshot: layoutSnapshots.module };' },
        aliasInspector: { name: 'Alias inspector', dependencies: ['layoutVersions'], state: { layoutSnapshotIds: 'module' }, formulaJavaScript: 'return { snapshot: layoutSnapshots.module };' },
    }, modules: [
        { id: 'layoutVersions', name: 'Versions', dependencies: [], source: 'var output = { targetName: "target" };' },
        { id: 'layoutVersionData', name: 'Other module', dependencies: [], source: 'var marker = "module";' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['alias', 'module', 'inspector', 'denied', 'moduleInspector', 'aliasInspector']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.alias.result).toBe('target')
    expect(renderData.layoutData.module.result).toBe('module')
    expect(renderData.layoutData.alias.__layoutError).toBeUndefined()
    expect(renderData.layoutData.module.__layoutError).toBeUndefined()
    expect((renderData.layoutData.inspector.snapshot as any).data.layoutVersionData.targetName).toBe('target')
    expect((renderData.layoutData.denied.snapshot as any).data).not.toHaveProperty('layoutVersionData')
    expect((renderData.layoutData.moduleInspector.snapshot as any).data.layoutVersionData.marker).toBe('module')
    expect((renderData.layoutData.aliasInspector.snapshot as any).data).not.toHaveProperty('layoutVersionData')
})

test('publishes template data without granting another overlay its module output', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        allowed: { name: 'Allowed', dependencies: ['metrics'], htmlTemplate: '{{metrics.value}}' },
        denied: { name: 'Denied', htmlTemplate: '{{metrics.value}}' },
    }, modules: [{ id: 'metrics', name: 'Metrics', dependencies: [], source: 'var value = "secret-output";' }] } as any)
    const builder = new StreamDataBuilder(api)
    const publish = jest.fn().mockResolvedValue(undefined)
    builder.sendClientData = publish
    await builder.updateState('stream')
    builder.setUsedLayouts(['allowed', 'denied'])
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.tick()
    const published = publish.mock.calls[0][0]
    const allowed = layoutRenderContext(published.commonData, published.layoutData.allowed)
    const denied = layoutRenderContext(published.commonData, published.layoutData.denied)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderHtmlTemplate('{{metrics.value}}', allowed)).toContain('secret-output')
    expect(renderHtmlTemplate('{{metrics.value}}', denied)).not.toContain('secret-output')
    expect(denied.__layoutError).toContain('Add the metrics dependency')
})

test('bundled layouts declare the modules their calculations and templates use', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const stream = createInitialStreamState()
    api.loadStreamMock.mockResolvedValue(stream)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(Object.keys(stream.layouts)))
    const missingDeclarations = Object.entries(renderData.layoutData).flatMap(([id, data]) =>
        typeof data.__layoutError === 'string' && /^Add the .* dependency to use /.test(data.__layoutError) ? [`${id}: ${data.__layoutError}`] : [])
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(missingDeclarations).toEqual([])
})

test('does not grant layouts access to transitive module dependencies', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        dependent: { name: 'Dependent', dependencies: ['outer'], formulaJavaScript: 'return { result: outer.value, hidden: typeof inner };' },
    }, modules: [
        { id: 'inner', name: 'Inner', dependencies: [], source: 'var value = 7;' },
        { id: 'outer', name: 'Outer', dependencies: ['inner'], source: 'var value = inner.value;' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['dependent']))
    const context = layoutRenderContext(renderData.commonData, renderData.layoutData.dependent)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(context).toMatchObject({ result: 7, hidden: 'undefined', outer: { value: 7 } })
    expect(context).not.toHaveProperty('inner')
    expect(context.__layoutError).toContain('Add the inner dependency')
})

test.each([false, true])('scopes dynamically accessed module names per layout with direct evaluation %s', async direct => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const formula = 'return { observed: eval("typeof metrics"), value: eval("typeof metrics === \\\"undefined\\\" ? null : metrics.value") };'
    api.loadStreamMock.mockResolvedValue({ layouts: {
        allowed: { name: 'Allowed', dependencies: ['metrics'], formulaJavaScript: formula },
        denied: { name: 'Denied', formulaJavaScript: formula },
    }, modules: [{ id: 'metrics', name: 'Metrics', dependencies: [], source: 'var value = 7;' }] } as any)
    const builder = new StreamDataBuilder(api)
    builder.directEvaluation = direct
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['allowed', 'denied']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.allowed).toMatchObject({ observed: 'object', value: 7 })
    expect(renderData.layoutData.denied).toMatchObject({ observed: 'undefined', value: null })
})

test('does not expose another layout’s module output through snapshots', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: {
        target: { name: 'Target', dependencies: ['metrics'], formulaJavaScript: 'return { own: 1 };', htmlTemplate: '{{metrics.value}}' },
        inspector: { name: 'Inspector', state: { layoutSnapshotIds: 'target' }, formulaJavaScript: 'return { snapshot: layoutSnapshots.target };' },
        authorized: { name: 'Authorized', dependencies: ['metrics'], state: { layoutSnapshotIds: 'target' }, formulaJavaScript: 'return { snapshot: layoutSnapshots.target };' },
    }, modules: [{ id: 'metrics', name: 'Metrics', dependencies: [], source: 'var value = 7;' }] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['target', 'inspector', 'authorized']))
    const snapshot = renderData.layoutData.inspector.snapshot as any
    const authorized = renderData.layoutData.authorized.snapshot as any
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(snapshot.data).not.toHaveProperty('metrics')
    expect(snapshot.variables.some((variable: any) => variable.moduleId === 'metrics' || variable.source === 'module:metrics')).toBe(false)
    expect(authorized.data.metrics).toEqual({ value: 7 })
})

test('filters the layout-version compatibility value from snapshots without its dependency', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const snapshot = { data: { layoutVersionData: { targetName: 'Private' } }, variables: [], referencedVariables: [] }
    // ============================================================================
    // ACT
    // ============================================================================
    const denied = scopeLayoutSnapshot(snapshot, new Set(), ['layoutVersions'], {})
    const allowed = scopeLayoutSnapshot(snapshot, new Set(['layoutVersions']), ['layoutVersions'], {})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(denied.data).not.toHaveProperty('layoutVersionData')
    expect(allowed.data.layoutVersionData.targetName).toBe('Private')
})

test('preserves a snapshot image namespace when its target did not declare the image module', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const asset = { data: { image: { icon: 'asset' }, __excludedModuleIds: ['image'] }, variables: [] }
    const moduleValue = { data: { image: { value: 'module' }, __excludedModuleIds: [] }, variables: [{ name: 'image', source: 'module:image', moduleId: 'image' }] }
    // ============================================================================
    // ACT
    // ============================================================================
    const visibleAsset = scopeLayoutSnapshot(asset, new Set(), ['image'], {})
    const hiddenModule = scopeLayoutSnapshot(moduleValue, new Set(), ['image'], {})
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(visibleAsset.data.image).toEqual({ icon: 'asset' })
    expect(hiddenModule.data).not.toHaveProperty('image')
})

test('supplies inventory and account compatibility values from module outputs', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadItemsMock.mockResolvedValue({ map: { Ore: { markup: { value: '120', unit: '%' } } } } as any)
    const state = createInitialStreamState()
    state.modules!.push({ id: 'custom', name: 'Custom', dependencies: [], source: 'var total = items[0].quantity + Number(inventoryMarkups.Ore.value) + Number(delta);' })
    state.layouts.legacy = { name: 'Legacy', author: '', lastModified: 0, dependencies: ['accountStatus', 'currentInventory', 'inventorySettings', 'inventoryChanges'], htmlTemplate: '{{avatar}} {{message}} {{inventoryTime}} {{items}} {{inventoryMarkups}} {{delta}} {{deltaNoMarkup}}' }
    api.loadStreamMock.mockResolvedValue(state)
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'sources', getVariables: async () => [
        { name: 'inventoryHistory', value: [{ meta: { date: 12 }, avatarName: 'Avatar', itemlist: [{ n: 'Ore', q: '2', v: '1', c: 'CARRIED' }] }] },
        { name: 'accountStatusSource', value: { status: 'waiting', monitoring: true, avatar: 'Avatar', nextRefreshAt: 65000 } },
        { name: 'currentTime', value: 5000 }, { name: 'inventorySessionBoundary', value: 12 }, { name: 'inventorySessionSettings', value: {} },
    ] as any })
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData, variables } = await builder.getVariablesAndData(undefined, undefined, new Set(['legacy']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.legacy).toMatchObject({ avatar: 'Avatar', message: 'Next refresh in 1:00', inventoryTime: 12, items: [{ name: 'Ore', quantity: 2, value: 1, container: 'CARRIED' }], inventoryMarkups: { Ore: { value: '120', unit: '%' } }, delta: '0.00', deltaNoMarkup: '0.00' })
    expect(renderData.commonData.custom).toMatchObject({ total: 122 })
    for (const name of ['avatar', 'message', 'inventoryTime', 'items', 'inventoryMarkups', 'inventoryAvatarName', 'delta', 'deltaNoMarkup']) {
        expect(renderData.commonData).not.toHaveProperty(name)
        expect(Object.values(variables.single).flat().some(variable => variable.name === name)).toBe(false)
    }
})

test('reports invalid legacy delta inputs instead of publishing NaN', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', dependencies: ['inventoryChanges'], htmlTemplate: '{{deltaNoMarkup}}' } }, modules: [
        { id: 'inventoryChanges', name: 'Inventory changes', dependencies: [], source: 'var available = true; var deltaNoMarkup = "invalid";' },
    ] } as any)
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [] }] })
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['legacy']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.legacy).not.toHaveProperty('deltaNoMarkup')
    expect(renderData.layoutData.legacy.__layoutError).toContain('inventoryChanges.deltaNoMarkup')
    expect(JSON.stringify(renderData.layoutData.legacy)).not.toContain('NaN')
})

test('uses edited navigation module output without replacing its definition', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const source = 'var output = { layouts: [{ id: "custom", name: "From module" }], trash: [], roles: [], favorites: {}, canManage: false };'
    api.loadStreamMock.mockResolvedValue({ layouts: { picker: { name: 'Picker', dependencies: ['layoutNavigation'], formulaJavaScript: 'return { names: layoutNavigation.layouts.map(function(item) { return item.name; }) };' } }, modules: [{ id: 'layoutNavigation', name: 'Custom navigation', source, dependencies: [] }, { id: 'legacyConsumer', name: 'Legacy consumer', source: 'var name = layoutNavigation.layouts[0].name;', dependencies: [] }] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['picker']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.picker.names).toEqual(['From module'])
    expect(renderData.commonData.legacyConsumer).toMatchObject({ name: 'From module' })
    expect((renderData.commonData.layoutSources as any).definitions.picker.name).toBe('Picker')
    expect((await api.loadStream()).modules![0].source).toBe(source)
})

test('shows a missing navigation module in the built-in chooser', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const state = createInitialStreamState()
    state.modules = []
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue(state)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.chooser']))
    const data = result.renderData.layoutData['entropiaflow.chooser']
    const html = renderHtmlTemplate(state.layouts['entropiaflow.chooser'].htmlTemplate!, data)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(data.__layoutError).toContain('layoutNavigation')
    expect(html).toContain('layoutNavigation')
    expect(html).toContain('role="alert"')
})

test('isolates saved layout source records from module and layout mutations', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const navigation = initialSharedModules().find(module => module.id === 'layoutNavigation')!
    api.loadStreamMock.mockResolvedValue({ layouts: {
        victim: { name: 'Original' },
        editor: { name: 'Editor', formulaJavaScript: 'layoutSources.definitions.victim.name = "layout mutation"; return { done: true };' },
    }, modules: [
        { id: 'mutator', name: 'Mutator', dependencies: [], source: 'layoutSources.definitions.victim.name = "module mutation"; var done = true;' }, navigation,
    ] } as any)
    const builder = new StreamDataBuilder(api)
    builder.directEvaluation = true
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['editor']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(builder.getSavedLayouts().victim.name).toBe('Original')
    expect((renderData.commonData.layoutSources as any).definitions.victim.name).toBe('Original')
    expect((renderData.commonData.layoutNavigation as any).layouts.find((item: any) => item.id === 'victim').name).toBe('Original')
    expect(renderData.layoutData.editor.done).toBe(true)
})

test('allows layout validation while a legacy source is temporarily unavailable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const layout = { name: 'Legacy', dependencies: ['inventoryChanges'], htmlTemplate: '{{delta}}' }
    api.loadStreamMock.mockResolvedValue({ layouts: { legacy: layout }, modules: [{ id: 'inventoryChanges', name: 'Inventory changes', dependencies: [], source: 'var available = false; var error = "Inventory unavailable";' }] } as any)
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [] }] })
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['legacy']))
    const validation = builder.validateLayout('legacy', layout as any)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.renderData.layoutData.legacy.__layoutError).toContain('Inventory unavailable')
    expect(result.renderData.layoutData.legacy['!error']).toBeUndefined()
    await expect(validation).resolves.toBeUndefined()
})

test('calculates editable appearance and dependent modules independently per overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const appearance = initialSharedModules().find(module => module.id === 'overlayAppearance')!
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', images: [{ name: 'logoWhite', value: 'custom-white.svg' }], dependencies: ['overlayAppearance', 'theme'], formulaJavaScript: 'return { dark: overlayAppearance.backDark, logo: overlayAppearance.logoUrl, label: theme.label };', htmlTemplate: '{{dark}} {{logo}} {{label}}' } }, modules: [appearance, { id: 'theme', name: 'Theme', dependencies: ['overlayAppearance'], source: 'var label = overlayAppearance.backDark ? "dark" : "light";' }] } as any)
    ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'assets', getVariables: async () => [{ name: 'logoWhite', value: 'white.svg', isImage: true }, { name: 'logoBlack', value: 'black.svg', isImage: true }] })
    await builder.updateState('stream')
    await builder.registerOverlay('light', 'demo')
    await builder.registerOverlay('dark', 'demo')
    await builder.setOverlayBackground('light', 0)
    await builder.setOverlayBackground('dark', 1)
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData['overlay:light']).toMatchObject({ dark: false, logo: 'black.svg', label: 'light' })
    expect(renderData.layoutData['overlay:dark']).toMatchObject({ dark: true, logo: 'custom-white.svg', label: 'dark' })
    expect(renderData.commonData).not.toHaveProperty('backDark')
    expect(renderData.commonData).not.toHaveProperty('logoUrl')
})

test('does not reuse an edited appearance calculation across different dark backgrounds', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const appearance = { ...initialSharedModules().find(module => module.id === 'overlayAppearance')!, source: 'var output = { backDark: true, logoUrl: String(overlayBackgroundType) };' }
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', dependencies: ['overlayAppearance'], formulaJavaScript: 'return { logo: overlayAppearance.logoUrl };', htmlTemplate: '{{logo}}' } }, modules: [appearance] } as any)
    ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    await builder.registerOverlay('one', 'demo')
    await builder.registerOverlay('two', 'demo')
    await builder.setOverlayBackground('one', 1)
    await builder.setOverlayBackground('two', 2)
    builder.trustedPlainContext = true
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.renderData.layoutData['overlay:one'].logo).toBe('1')
    expect(result.renderData.layoutData['overlay:two'].logo).toBe('2')
    expect((await api.loadStream()).modules![0].source).toBe(appearance.source)
})

test('reports a missing appearance module for a legacy logo reference', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', htmlTemplate: '{{logoUrl}}' } }, modules: [] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['legacy']))
    const data = renderData.layoutData.legacy
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(data.__layoutError).toContain('overlayAppearance')
    expect(renderHtmlTemplate('{{logoUrl}}', data)).toContain('role="alert"')
})

test('preserves user-owned appearance names while exposing the overlay module', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const appearance = initialSharedModules().find(module => module.id === 'overlayAppearance')!
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', dependencies: ['overlayAppearance'], backgroundType: 1, state: { backDark: false, logoUrl: 'mine.svg' }, formulaJavaScript: 'return { userDark: backDark, userLogo: logoUrl, actualDark: overlayAppearance.backDark };', htmlTemplate: '{{userDark}} {{userLogo}} {{actualDark}}' } }, modules: [appearance] } as any)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.demo).toMatchObject({ userDark: false, userLogo: 'mine.svg', actualDark: true })
})

test('calculates layout version selections independently and keeps history private', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const versions = initialSharedModules().find(module => module.id === 'layoutVersions')!
    const older = { name: 'Older', htmlTemplate: 'old' }, newer = { name: 'Newer', htmlTemplate: 'new' }
    const comparison = { name: 'Comparison', dependencies: ['layoutVersions', 'summary'], formulaJavaScript: 'return { result: layoutVersions.targetName, oldResult: layoutVersionData.targetName, fromModule: summary.name };', htmlTemplate: '{{result}} {{oldResult}} {{fromModule}}' }
    const summary = { id: 'summary', name: 'Summary', dependencies: [], source: 'var name = layoutVersionData.targetName;' }
    api.loadStreamMock.mockResolvedValue({ layouts: { comparison, one: newer, two: older }, layoutEditing: { one: { undo: [older], redo: [], conversation: [{ role: 'user', text: 'private chat' }] } }, modules: [versions, summary] } as any)
    ;(api as any).saveOverlay = jest.fn().mockResolvedValue(undefined)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    await builder.registerOverlay('first', 'comparison', { layoutDiffTarget: 'one' })
    await builder.registerOverlay('second', 'comparison', { layoutDiffTarget: 'two' })
    api.loadStreamMock.mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['comparison']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData['overlay:first']).toMatchObject({ result: 'Newer', oldResult: 'Newer', fromModule: 'Newer', layoutVersions: { changes: expect.any(Array) } })
    expect(renderData.layoutData['overlay:second']).toMatchObject({ result: 'Older', oldResult: 'Older', fromModule: 'Older' })
    expect(JSON.stringify(renderData)).not.toContain('private chat')
    expect(renderData.commonData).not.toHaveProperty('layoutVersionData')
    expect(api.loadStreamMock).not.toHaveBeenCalled()
})

test('uses edited version module source and reports a deleted module', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    const versions = { ...initialSharedModules().find(module => module.id === 'layoutVersions')!, source: 'var output = { targetName: "custom " + layoutVersionSource.target, versions: [], changes: [] };' }
    const comparison = { name: 'Comparison', dependencies: ['layoutVersions'], state: { layoutDiffTarget: 'target' }, htmlTemplate: '{{layoutVersionData.targetName}}{{layoutVersionData.error}}' }
    const stream: any = { layouts: { comparison, target: { name: 'Target' } }, modules: [versions] }
    api.loadStreamMock.mockResolvedValue(stream)
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const present = await builder.getVariablesAndData(undefined, undefined, new Set(['comparison']))
    stream.modules = []
    await builder.updateState('stream')
    const missing = await builder.getVariablesAndData(undefined, undefined, new Set(['comparison']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect((present.renderData.layoutData.comparison.layoutVersionData as any).targetName).toBe('custom target')
    expect((missing.renderData.layoutData.comparison.layoutVersionData as any).error).toContain('restore or enable layoutVersions')
    expect(versions.source).toContain('custom ')
})

test('labels runtime source inputs in layout definition snapshots', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = new MockApiStorage() as any
    storage.loadCrafterState = jest.fn().mockResolvedValue({ catalog: ['Widget Blueprint'], favorites: [], blueprints: {} })
    const layouts = {
        inspector: { name: 'Inspector', builtinDataSources: ['layoutCatalog'], state: { layoutSnapshotIds: 'crafter' }, formulaJavaScript: 'return { snapshots: layoutSnapshots };' },
        crafter: { name: 'Crafter', formulaJavaScript: 'return { count: crafterSource.catalog.length };' },
    }
    storage.loadStreamMock.mockResolvedValue({ layouts, modules: [] })
    const builder = new StreamDataBuilder(storage)
    await builder.updateState('stream')
    await builder.prepareLayoutSources(layouts as any)
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['inspector', 'crafter']))
    const rows = (result.renderData.layoutData.inspector.snapshots as any).crafter.referencedVariables
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'crafterSource', source: 'crafter', description: 'Cached blueprint catalog, recipes, and favorites.' })]))
    expect(rows.filter((row: any) => row.name === 'crafterSource')).toHaveLength(1)
})

test('supplies the Crafter source only when a layout requests it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = new MockApiStorage() as any
    storage.loadCrafterState = jest.fn().mockResolvedValue({ catalog: ['Widget Blueprint'], favorites: [], blueprints: {} })
    const builder = new StreamDataBuilder(storage) as any
    await builder.updateState(undefined)
    const layouts = { crafter: { name: 'Crafter', author: '', lastModified: 0, htmlTemplate: '{{count}}', formulaJavaScript: 'return { count: crafterSource.catalog.length };' } }
    await builder.prepareLayoutSources(layouts)
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(layouts)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(storage.loadCrafterState).toHaveBeenCalledTimes(1)
    expect(result.renderData.commonData.crafterSource.catalog).toEqual(['Widget Blueprint'])
})

test('publishes the current per-blueprint queue state', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = new MockApiStorage() as any
    storage.loadCrafterState = jest.fn().mockResolvedValue({ catalog: ['A'], favorites: [], blueprints: {}, recipeLoads: { A: 'loading', B: 'queued' } })
    const builder = new StreamDataBuilder(storage) as any
    await builder.updateState(undefined)
    const layouts = { crafter: { name: 'Crafter', author: '', lastModified: 0, htmlTemplate: '{{state}}', formulaJavaScript: 'return { state: crafterSource.recipeLoads.A };' } }
    await builder.prepareLayoutSources(layouts)
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(layouts)
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.renderData.commonData.crafterSource.recipeLoads).toEqual({ A: 'loading', B: 'queued' })
    expect(result.renderData.layoutData.crafter.state).toBe('loading')
})

test('invalidates stream data when shared Crafter records change', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    await builder.updateState(undefined)
    // ============================================================================
    // ACT
    // ============================================================================
    const results = []
    for (const key of ['craft-webData', 'craft-blueprints', 'craft-stared']) {
        builder._isDirty = false
        await builder.updateState(key)
        results.push(builder._isDirty)
    }
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(results).toEqual([true, true, true])
})

test('does not load Crafter data for unrelated open layouts', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = new MockApiStorage() as any
    storage.loadCrafterState = jest.fn().mockResolvedValue({ catalog: [], favorites: [], blueprints: {} })
    const builder = new StreamDataBuilder(storage) as any
    await builder.updateState(undefined)
    const layouts = {
        crafter: { name: 'Crafter', author: '', lastModified: 0, htmlTemplate: '{{count}}', formulaJavaScript: 'return { count: crafterSource.catalog.length };' },
        other: { name: 'Other', author: '', lastModified: 0, htmlTemplate: 'Other' },
    }
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.getVariablesAndData(layouts, undefined, new Set(['other']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(storage.loadCrafterState).not.toHaveBeenCalled()
})

test('offers standalone Crafter setup guidance when no cache exists', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = new MockApiStorage() as any
    storage.traderSourceMode = 'standalone'
    storage.loadCrafterState = jest.fn().mockResolvedValue(undefined)
    const builder = new StreamDataBuilder(storage) as any
    await builder.updateState(undefined)
    const layouts = { crafter: { name: 'Crafter', author: '', lastModified: 0, htmlTemplate: '{{message}}', formulaJavaScript: "return { message: typeof crafterSource === 'undefined' ? 'unavailable' : 'ready' };" } }
    await builder.prepareLayoutSources(layouts, new Set(['crafter']))
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(layouts, undefined, new Set(['crafter']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect((result.renderData.commonData.crafterStatus as any).sourceError).toContain('Load the blueprint catalog')
    expect(result.renderData.commonData.crafterSourceAttempted).toBe(true)
    expect(result.renderData.commonData.crafterSourceError).toBeUndefined()
})

test('loads Crafter availability when its module is inspected', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = new MockApiStorage() as any
    storage.traderSourceMode = 'standalone'
    storage.loadCrafterState = jest.fn().mockResolvedValue(undefined)
    const builder = new StreamDataBuilder(storage)
    await builder.updateState('stream')
    await builder.updateShowingModuleId('crafterStatus')
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set())
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(storage.loadCrafterState).toHaveBeenCalledTimes(1)
    expect((renderData.commonData.crafterStatus as any).sourceError).toContain('Load the blueprint catalog')
})

test.each(['standalone', 'extension'])('resolves the former Crafter error per layout in %s mode', async mode => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = new MockApiStorage() as any
    storage.traderSourceMode = mode
    storage.loadCrafterState = jest.fn().mockResolvedValue(undefined)
    const status = initialSharedModules().find(module => module.id === 'crafterStatus')!
    storage.loadStreamMock.mockResolvedValue({ layouts: { legacy: { name: 'Legacy', dependencies: ['crafterStatus'], htmlTemplate: '{{crafterSourceError}}' } }, modules: [status] })
    const builder = new StreamDataBuilder(storage)
    await builder.updateState('stream')
    builder.setUsedLayouts(['legacy'])
    // ============================================================================
    // ACT
    // ============================================================================
    const { renderData } = await builder.getVariablesAndData(undefined, undefined, new Set(['legacy']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(renderData.layoutData.legacy.crafterSourceError).toContain(mode === 'standalone' ? 'Load the blueprint catalog' : 'Open the extension')
    expect(renderData.commonData.crafterSourceError).toBeUndefined()
})

test('renders independent Crafter filters for two overlay instances', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    const layout = createInitialStreamState().layouts['entropiaflow.crafter']
    api.loadStreamMock.mockResolvedValue({ layouts: { crafter: layout }, modules: initialSharedModules(), view: [], trashLayouts: {} })
    api.saveOverlay = jest.fn().mockResolvedValue(undefined)
    api.loadCrafterState = jest.fn().mockResolvedValue({ catalog: ['Iron Blueprint', 'Oil Blueprint'], favorites: [], blueprints: {} })
    const builder = new StreamDataBuilder(api)
    builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [] }, { name: 'inventorySessionBoundary', value: 0 }, { name: 'inventorySessionSettings', value: {} }] })
    await builder.updateState('stream')
    await builder.registerOverlay('first', 'crafter', { crafterScope: 'all', crafterQuery: 'iron' })
    await builder.registerOverlay('second', 'crafter', { crafterScope: 'all', crafterQuery: 'oil' })
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['crafter']))
    const first = result.renderData.layoutData['overlay:first'] as any
    const second = result.renderData.layoutData['overlay:second'] as any
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.crafterRows.map((row: any) => row.name)).toEqual(['Iron Blueprint'])
    expect(second.crafterRows.map((row: any) => row.name)).toEqual(['Oil Blueprint'])
})

test.each([false, true])('holds hunting return and its tooltip across refreshes until the next kill (edited: %s)', async edited => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    api.saveOverlay = async () => {}
    api.loadStreamMock.mockResolvedValue({ usedLayouts: ['hunt'], layouts: { hunt: edited ? { ...huntLayout, formulaJavaScript: '// Edited copy\n' + huntLayout.formulaJavaScript } : huntLayout }, modules: [
        { id: 'inventoryChanges', name: 'Inventory changes', dependencies: [], source: 'var available = true; var incomplete = false; var huntingDeltaNoMarkup = huntingDelta; var huntingDeltaWithMarkup = huntingDelta;' }, ...huntingDependencies,
    ] } as any)
    const builder = new StreamDataBuilder(api) as any
    let published: any
    builder.onDataChanged = async (_variables: any, data: any) => { published = data }
    const calculate = async () => { builder._isDirty = true; await builder.tick(); return published.layoutData['overlay:one'] }
    let snapshotTime = 10, delta = -5, kills = [{ time: 5, value: 1 }]
    let damage = { total: 2800, history: [{ time: 5, value: 2800 }] }
    const empty = { history: [] }
    builder.addBuilder({ getName: () => 'test', getVariables: async () => [
        { name: 'inventoryTime', value: snapshotTime }, { name: 'huntingDelta', value: delta }, { name: 'loot', value: [{ name: 'Oil', value: 10, quantity: 10 }] }, { name: 'inventorySessionSettings', value: { showMarkup: false } },
        ...['damageInflicted', 'targetDodgedAttack', 'targetEvadedAttack', 'lootStats'].map(name => ({ name, value: name === 'lootStats' ? { history: [{ time: 5, value: 10 }] } : name === 'damageInflicted' ? damage : empty })),
        { name: 'killsStats', value: { history: kills, count: kills.length, total: kills.length } },
    ] as any })
    await builder.updateState('stream')
    builder.setUsedLayouts(['hunt'])
    await builder.registerOverlay('one', 'hunt')
    // ============================================================================
    // ACT
    // ============================================================================
    const first = await calculate()
    damage = { total: 5600, history: [{ time: 15, value: 2800 }, ...damage.history] }
    const sameSnapshot = await calculate()
    damage = { total: 7000, history: [{ time: 15, value: 2800 }, { time: 5, value: 4200 }] }
    const revisedHistory = await calculate()
    damage = { total: 5600, history: [{ time: 15, value: 2800 }, { time: 5, value: 2800 }] }
    snapshotTime = 20; delta = -10
    const refreshed = await calculate()
    kills = [{ time: 25, value: 1 }, ...kills]
    const next = await calculate()
    kills = []
    const reset = await calculate()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.return_).toBe('66.67%')
    expect(first.dpp).toBe('2.80')
    expect(sameSnapshot.dpp).toBe('2.80')
    expect(sameSnapshot.afterDecay).toBeCloseTo(2800 / (2.8 * 100))
    expect(revisedHistory.dpp).toBe('2.80')
    expect(revisedHistory.afterDecay).toBeCloseTo(2800 / (2.8 * 100))
    expect(refreshed.dpp).toBe('2.80')
    expect(refreshed).toMatchObject({ return_: first.return_, loot_: first.loot_, decay_: first.decay_ })
    expect(next.return_).toBe('50.00%')
    expect(reset.return_).toBe('')
})

test('publishes the selected layout specification to its Definition overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    const definition = definitionSystemLayout()
    api.loadLastMock.mockResolvedValue({})
    api.loadItemsMock.mockResolvedValue({})
    api.loadStreamMock.mockResolvedValue({ layouts: { definition, target: { name: 'Target', layoutSpecification: '## Purpose\nShow data' } }, modules: [] })
    api.loadOverlay = async () => undefined
    api.saveOverlay = async () => {}
    const builder = new StreamDataBuilder(api) as any
    await builder.updateState('stream')
    await builder.registerOverlay('one', 'definition', { layoutSnapshotIds: 'target', definitionSection_specification: '1' })
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['definition']))
    const section = result.renderData.layoutData['overlay:one'].sections.find((item: any) => item.key === 'specification')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(section.expanded).toBe(true)
    expect(section.specification.text).toBe('## Purpose\nShow data')
})

test('bounds Definition self-inspection while its specification is expanded', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    const definition = { ...definitionSystemLayout(), layoutSpecification: 'Purpose: ' + 'x'.repeat(4096) }
    api.loadStreamMock.mockResolvedValue({ layouts: { definition }, modules: [] })
    api.loadOverlay = async () => undefined
    api.saveOverlay = async () => {}
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    await builder.registerOverlay('self', 'definition')
    await builder.changeOverlayState('self', { layoutSnapshotIds: 'definition', layoutSnapshotKey: 'overlay:self', definitionSection_variables: '1', definitionSection_specification: '1' })
    // ============================================================================
    // ACT
    // ============================================================================
    let result: Awaited<ReturnType<typeof builder.getVariablesAndData>> | undefined
    for (let i = 0; i < 6; i++) result = await builder.getVariablesAndData(undefined, undefined, new Set(['definition']))
    const data = result!.renderData.layoutData['overlay:self'] as any
    const snapshot = data.layoutSnapshots['overlay:self']
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(data.sections.find((section: any) => section.key === 'specification').specification.text).toBe(definition.layoutSpecification)
    expect(JSON.stringify(snapshot).length).toBeLessThan(300000)
})

test('exposes client trade notification delivery failures to the layout', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage()
    api.loadStreamMock.mockResolvedValue({ layouts: { view: { name: 'View', htmlTemplate: '<div data-chat-trade>{{chatTradeNotificationError}}</div>' } }, modules: [] } as any)
    Object.assign(api, { tradeNotificationDeliveryError: 'Could not show a trade notification.' })
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    // ============================================================================
    // ACT
    // ============================================================================
    const data = await builder.getVariablesAndData(undefined, undefined, new Set(['view']))
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(data.renderData.commonData.chatTradeNotificationError).toBe('Could not show a trade notification.')
})

test.each([false, true])('persists convergent calculated state independently for each overlay (direct: %s)', async direct => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    const saved = new Map<string, any>()
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ usedLayouts: ['demo'], layouts: { demo: { name: 'Demo', formulaJavaScript: "var old = typeof savedValue === 'string' ? savedValue : ''; return { value: old || 'ready', __stateUpdates: { savedValue: old || 'ready' } };" } }, modules: [] })
    api.loadOverlay = async (id: string) => saved.get(id)
    api.saveOverlay = jest.fn(async (id: string, value: any) => { saved.set(id, JSON.parse(JSON.stringify(value))) })
    const builder = new StreamDataBuilder(api) as any
    builder.directEvaluation = direct
    let published: any
    builder.onDataChanged = async (_variables: any, data: any) => { published = data }
    const calculate = async () => { builder._isDirty = true; await builder.tick(); return published }
    await builder.updateState('stream')
    builder.setUsedLayouts(['demo'])
    await builder.registerOverlay('one', 'demo')
    await builder.registerOverlay('two', 'demo', { savedValue: 'other' })
    api.saveOverlay.mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    const first = await calculate()
    await calculate()
    builder.unregisterOverlay('one')
    await builder.registerOverlay('one', 'demo')
    const restored = await calculate()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved.get('one').state.savedValue).toBe('ready')
    expect(saved.get('two').state.savedValue).toBe('other')
    expect(first.layoutData['overlay:one'].value).toBe('ready')
    expect(first.layoutData['overlay:one'].__stateUpdates).toBeUndefined()
    expect(restored.layoutData['overlay:one'].value).toBe('ready')
    expect(api.saveOverlay).toHaveBeenCalledTimes(1)
})

test('rejects non-converging calculation state without saving', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ usedLayouts: ['demo'], layouts: { demo: { name: 'Demo', formulaJavaScript: "return { __stateUpdates: { flag: typeof flag === 'string' && flag === '1' ? '0' : '1' } };" } }, modules: [] })
    api.saveOverlay = jest.fn(async () => {})
    const builder = new StreamDataBuilder(api) as any
    let published: any
    builder.onDataChanged = async (_variables: any, data: any) => { published = data }
    await builder.updateState('stream')
    builder.setUsedLayouts(['demo'])
    await builder.registerOverlay('one', 'demo')
    api.saveOverlay.mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.tick()
    const result = published
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(String(result.layoutData['overlay:one']['!error'])).toContain('did not converge')
    expect(api.saveOverlay).not.toHaveBeenCalled()
})

test('keeps previews read-only and reports a calculation state save failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: "return { __stateUpdates: { stored: 'yes' } };" } }, modules: [] })
    api.saveOverlay = jest.fn(async () => {})
    const builder = new StreamDataBuilder(api) as any
    let published: any
    builder.onDataChanged = async (_variables: any, data: any) => { published = data }
    await builder.updateState('stream')
    builder.setUsedLayouts(['demo'])
    await builder.registerOverlay('one', 'demo')
    api.saveOverlay.mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.getVariablesAndData()
    const previewWrites = api.saveOverlay.mock.calls.length
    api.saveOverlay.mockRejectedValue(new Error('disk unavailable'))
    await builder.tick()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(previewWrites).toBe(0)
    expect(String(published.layoutData['overlay:one']['!error'])).toContain('disk unavailable')
    expect(builder.overviewOverlayState('one', 'demo').stored).toBeUndefined()
})

test('preserves a newer user state change while a calculation write is pending', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    const saved = new Map<string, any>()
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: "return { __stateUpdates: { answer: 'calculated' } };" } }, modules: [] })
    let release!: () => void, started!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const writing = new Promise<void>(resolve => { started = resolve })
    let delay = false
    api.saveOverlay = async (id: string, value: any) => { if (delay) { delay = false; started(); await blocked } saved.set(id, JSON.parse(JSON.stringify(value))) }
    const builder = new StreamDataBuilder(api)
    await builder.updateState('stream')
    builder.setUsedLayouts(['demo'])
    await builder.registerOverlay('one', 'demo')
    delay = true
    // ============================================================================
    // ACT
    // ============================================================================
    const tick = builder.tick()
    await writing
    await builder.changeOverlayState('one', 'answer', 'user', undefined, true)
    release()
    await tick
    await builder.flushOverlayWrites()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved.get('one').state.answer).toBe('user')
    expect(builder.overviewOverlayState('one', 'demo')?.answer).toBe('user')
})

test.each([false, true])('applies opted-in state independently in isolated and direct execution (direct: %s)', async direct => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const api = new MockApiStorage() as any
    const saved = new Map<string, any>()
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: "return { value: 4, __reuseWithinRefresh: true, __stateUpdates: { saved: 'yes' } };" } }, modules: [] })
    api.saveOverlay = async (id: string, value: any) => { saved.set(id, JSON.parse(JSON.stringify(value))) }
    const builder = new StreamDataBuilder(api) as any
    builder.directEvaluation = direct
    await builder.updateState('stream')
    builder.setUsedLayouts(['demo'])
    builder.trustedPlainContext = true
    await builder.registerOverlay('one', 'demo')
    await builder.registerOverlay('two', 'demo')
    const calculate = jest.spyOn(builder, 'getLayoutVariables')
    let published: any
    builder.onDataChanged = async (_variables: any, data: any) => { published = data }
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.tick()
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.get('one').state.saved).toBe('yes')
        expect(saved.get('two').state.saved).toBe('yes')
        // The definition has a different background input; direct execution never reuses results.
        expect(calculate).toHaveBeenCalledTimes(direct ? 5 : 4)
        expect(published.layoutData['overlay:one'].__reuseWithinRefresh).toBeUndefined()
    } finally { if (!originalClone) delete (globalThis as any).structuredClone }
})

test('does not reuse an opted-in result when an input contains an accessor', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const api = new MockApiStorage() as any
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { value: input.value, __reuseWithinRefresh: true };' } }, modules: [] })
    api.saveOverlay = async () => {}
    let reads = 0
    const input = { get value() { return ++reads } }
    const builder = new StreamDataBuilder(api) as any
    builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'input', value: input }] })
    await builder.updateState('stream')
    builder.trustedPlainContext = true
    await builder.registerOverlay('one', 'demo')
    await builder.registerOverlay('two', 'demo')
    const calculate = jest.spyOn(builder, 'getLayoutVariables')
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calculate).toHaveBeenCalledTimes(3)
        expect(result.renderData.layoutData['overlay:one'].value).not.toBe(result.renderData.layoutData['overlay:two'].value)
    } finally { if (!originalClone) delete (globalThis as any).structuredClone }
})

test('does not share opted-in results across different overlay inputs', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const api = new MockApiStorage() as any
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: "return { value: typeof label === 'string' ? label : 'missing', __reuseWithinRefresh: true };" } }, modules: [] })
    api.saveOverlay = async () => {}
    const builder = new StreamDataBuilder(api) as any
    await builder.updateState('stream')
    builder.trustedPlainContext = true
    await builder.registerOverlay('one', 'demo', { label: 'first' })
    await builder.registerOverlay('two', 'demo', { label: 'second' })
    const calculate = jest.spyOn(builder, 'getLayoutVariables')
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calculate).toHaveBeenCalledTimes(3)
        expect(result.renderData.layoutData['overlay:one'].value).toBe('first')
        expect(result.renderData.layoutData['overlay:two'].value).toBe('second')
    } finally { if (!originalClone) delete (globalThis as any).structuredClone }
})

test('distinguishes shared references when reusing opted-in overlay calculations', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const api = new MockApiStorage() as any
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: "return { same: typeof input === 'object' && input.a === input.b, __reuseWithinRefresh: true };" } }, modules: [] })
    api.saveOverlay = async () => {}
    const builder = new StreamDataBuilder(api) as any
    await builder.updateState('stream')
    builder.trustedPlainContext = true
    const shared = { value: 1 }
    await builder.registerOverlay('one', 'demo', { input: { a: shared, b: shared } })
    await builder.registerOverlay('two', 'demo', { input: { a: { value: 1 }, b: { value: 1 } } })
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.renderData.layoutData['overlay:one'].same).toBe(true)
        expect(result.renderData.layoutData['overlay:two'].same).toBe(false)
    } finally { if (!originalClone) delete (globalThis as any).structuredClone }
})

test('does not persist a calculated state update if recalculation fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: "if (typeof saved === 'string') throw new Error('recalculation failed'); return { __stateUpdates: { saved: 'yes' } };" } }, modules: [] })
    api.saveOverlay = jest.fn(async () => {})
    const builder = new StreamDataBuilder(api) as any
    let published: any
    builder.onDataChanged = async (_variables: any, data: any) => { published = data }
    await builder.updateState('stream')
    builder.setUsedLayouts(['demo'])
    await builder.registerOverlay('one', 'demo')
    api.saveOverlay.mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.tick()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(String(published.layoutData['overlay:one']['!error'])).toContain('recalculation failed')
    expect(api.saveOverlay).not.toHaveBeenCalled()
    expect(builder.overviewOverlayState('one', 'demo').saved).toBeUndefined()
})

test('retains inventory ownership only for isolated verified plain layout inputs', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    const markExposed = jest.fn()
    builder._inventoryOwnership = { isSafe: () => true, markExposed }
    builder.trustedPlainContext = true
    const layout = { name: 'Custom', formulaJavaScript: 'return { result: input.value };' }
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const input = { value: 1 }
        const plain = await builder.getLayoutVariables({ input }, layout)
        const changed = await builder.getLayoutVariables({ input }, { ...layout, formulaJavaScript: 'input.value = 9; return { result: input.value };' })
        const afterPlain = markExposed.mock.calls.length
        await builder.getLayoutVariables({ input: { get value() { return 2 } } }, layout)
        const afterAccessor = markExposed.mock.calls.length
        await builder.getLayoutVariables({ input: { value: 2 }, unusual: () => 0 }, layout)
        const afterFunction = markExposed.mock.calls.length
        await builder.getLayoutVariables({ input: new Proxy({ value: 2 }, {}) }, layout)
        const afterProxy = markExposed.mock.calls.length
        builder.directEvaluation = true
        await builder.getLayoutVariables({ input: { value: 3 } }, layout)
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(plain).toEqual([{ name: 'result', value: 1 }])
        expect(changed).toEqual([{ name: 'result', value: 9 }])
        expect(input.value).toBe(1)
        expect(afterPlain).toBe(0)
        expect(afterAccessor).toBe(1)
        expect(afterFunction).toBe(2)
        expect(afterProxy).toBe(3)
        expect(markExposed).toHaveBeenCalledTimes(4)
    } finally { if (!originalClone) delete (globalThis as any).structuredClone }
})

test.each([
    ['objects', () => Array.from({ length: 5001 }, (_, value) => ({ value })), 5001],
    ['scalar array', () => Array.from({ length: 50001 }, () => 0), 50001],
    ['text', () => 'x'.repeat(4_000_001), 4_000_001],
] as [string, () => unknown, number][])('does not reuse opted-in calculations when %s exceed fingerprint limits', async (_kind, makeInput, expected) => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const originalClone = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    if (!originalClone) Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: (value: unknown) => deserialize(serialize(value)) })
    const api = new MockApiStorage() as any
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: 'return { count: input.length, __reuseWithinRefresh: true };' } }, modules: [] })
    api.saveOverlay = async () => {}
    const input = makeInput()
    const builder = new StreamDataBuilder(api) as any
    builder.addBuilder({ getName: () => 'test', getVariables: async () => [{ name: 'input', value: input }] })
    await builder.updateState('stream')
    builder.trustedPlainContext = true
    await builder.registerOverlay('one', 'demo')
    await builder.registerOverlay('two', 'demo')
    const calculate = jest.spyOn(builder, 'getLayoutVariables')
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calculate).toHaveBeenCalledTimes(3)
        expect(result.renderData.layoutData['overlay:one'].count).toBe(expected)
        expect(result.renderData.layoutData['overlay:two'].count).toBe(expected)
    } finally { if (!originalClone) delete (globalThis as any).structuredClone }
})

test('does not revoke inventory ownership for a cancelled layout calculation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const builder = new StreamDataBuilder(new MockApiStorage()) as any
    const markExposed = jest.fn()
    builder._inventoryOwnership = { isSafe: () => true, markExposed }
    builder.trustedPlainContext = true
    const controller = new AbortController()
    controller.abort()
    const layout = { name: 'Custom', formulaJavaScript: 'return { result: input.value };' }
    // ============================================================================
    // ACT
    // ============================================================================
    const result = builder.getLayoutVariables({ input: { get value() { return 1 } } }, layout, undefined, 0, controller.signal)
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(markExposed).not.toHaveBeenCalled()
})

test('keeps calculation session state only while its overlay is open', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    const saved = new Map<string, any>()
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ usedLayouts: ['demo'], layouts: { demo: { name: 'Demo', formulaJavaScript: "var value = typeof sessionValue === 'string' ? sessionValue : 'initial'; return { value: value, __sessionStateUpdates: { sessionValue: 'updated' } };" } }, modules: [] })
    api.loadOverlay = async (id: string) => saved.get(id)
    api.saveOverlay = jest.fn(async (id: string, value: any) => { saved.set(id, JSON.parse(JSON.stringify(value))) })
    const builder = new StreamDataBuilder(api) as any
    let published: any
    builder.onDataChanged = async (_variables: any, data: any) => { published = data }
    const calculate = async () => { builder._isDirty = true; await builder.tick(); return published }
    await builder.updateState('stream')
    builder.setUsedLayouts(['demo'])
    await builder.registerOverlay('one', 'demo')
    api.saveOverlay.mockClear()
    // ============================================================================
    // ACT
    // ============================================================================
    const first = await calculate()
    const priorSession = builder._overlaySessionState.get('one')
    builder.unregisterOverlay('one')
    const afterClose = builder._overlaySessionState.has('one')
    await builder.registerOverlay('one', 'demo')
    const freshSession = builder._overlaySessionState.get('one')
    const reopened = await calculate()
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first.layoutData['overlay:one'].value).toBe('updated')
    expect(priorSession).toEqual({ sessionValue: 'updated' })
    expect(afterClose).toBe(false)
    expect(freshSession).toEqual({})
    expect(reopened.layoutData['overlay:one'].value).toBe('updated')
    expect(saved.get('one').state.sessionValue).toBeUndefined()
    expect(api.saveOverlay).not.toHaveBeenCalled()
})

test('a prepared overlay gets data without being saved until it is registered', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const api = new MockApiStorage() as any
    const saved: string[] = []
    api.loadItemsMock.mockResolvedValue({ map: {} })
    api.loadStreamMock.mockResolvedValue({ layouts: { demo: { name: 'Demo', formulaJavaScript: "return { ready: 'yes' };" } }, modules: [] })
    api.loadOverlay = async () => undefined
    api.saveOverlay = async (id: string) => { saved.push(id) }
    const builder = new StreamDataBuilder(api) as any
    builder.directEvaluation = true
    await builder.updateState('stream')
    const data = async () => (await builder.getVariablesAndData(undefined, undefined, new Set(['demo']))).renderData.layoutData['overlay:spare']
    // ============================================================================
    // ACT
    // ============================================================================
    await builder.prepareOverlay('spare', 'demo')
    const prepared = await data()
    const savedWhilePrepared = [...saved]
    await builder.registerOverlay('spare', 'demo')
    const savedWhenShown = [...saved]
    await builder.prepareOverlay('discarded', 'demo')
    builder.unregisterOverlay('discarded')
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(prepared.ready).toBe('yes')
    expect(savedWhilePrepared).toEqual([])
    expect(savedWhenShown).toEqual(['spare'])
    expect(builder._overlayInstances.discarded).toBeUndefined()
})
