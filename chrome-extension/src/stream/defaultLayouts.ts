import builtinLayoutSpecifications from './builtinLayoutSpecifications.json'
import { MENU_CSS_TEMPLATE, PREVIOUS_CHOOSER_FORMULA, PREVIOUS_ERROR_CHOOSER_HTML, PRE_SIGN_IN_CHOOSER_FORMULA, PRE_SIGN_IN_CHOOSER_HTML, PRIOR_STANDARD_CHOOSER_HTML, STANDARD_CHOOSER_CARD_CSS, STANDARD_CHOOSER_FORMULA, STANDARD_CHOOSER_HTML } from './chooserTemplate'
import { BACKGROUNDS_LAYOUT_ID, backgroundsSystemLayout } from './backgroundsLayout'
import type { StreamExportLayout, StreamSavedLayout } from './data'
import { exportToSavedLayout } from './data.convert'
import { initialSharedModules } from './defaultFormulaModules'
import type { StreamStateIn } from '../view/application/state/stream'
import defaultLayout from '../view/application/helpers/layout/default.entropiaflow.layout.json'
import huntLayout from '../view/application/helpers/layout/hunt.entropiaflow.layout.json'
import miningLayout from '../view/application/helpers/layout/mining.entropiaflow.layout.json'
import anglerLayout from '../view/application/helpers/layout/angler.entropiaflow.layout.json'
import clockLayout from '../view/application/helpers/layout/clock.entropiaflow.layout.json'
import fishCatalogLayout from '../view/application/helpers/layout/fish-catalog.entropiaflow.layout.json'
import hunterItemsLayout from '../view/application/helpers/layout/hunter-items.entropiaflow.layout.json'
import traderOwnedItemsLayout from '../view/application/helpers/layout/trader-owned-items.entropiaflow.layout.json'
import chatTradeLayout from '../view/application/helpers/layout/chat-trade.entropiaflow.layout.json'
import traderAuctionLayout from '../view/application/helpers/layout/trader-auction.entropiaflow.layout.json'
import lootLayout from '../view/application/helpers/layout/loot.entropiaflow.layout.json'
import globalsLayout from '../view/application/helpers/layout/globals.entropiaflow.layout.json'
import variablesLayout from '../view/application/helpers/layout/variables.entropiaflow.layout.json'
import historyLayout from '../view/application/helpers/layout/collector-history.entropiaflow.layout.json'
import inventoryLayout from '../view/application/helpers/layout/inventory.entropiaflow.layout.json'
import crafterLayout from '../view/application/helpers/layout/crafter-blueprints.entropiaflow.layout.json'
import craftingLayout from '../view/application/helpers/layout/crafting.entropiaflow.layout.json'
import receivedDamageLayout from '../view/application/helpers/layout/received-damage.entropiaflow.layout.json'
import skillsLayout from '../view/application/helpers/layout/skills.entropiaflow.layout.json'

function loadBuiltinLayout(layout: StreamExportLayout): StreamSavedLayout {
    const saved = exportToSavedLayout(JSON.parse(JSON.stringify(layout)))
    return { ...saved, readonly: true, stared: false }
}

/** Creates independent default stream state for either runtime. */
function createInitialStreamState(): StreamStateIn {
    const state: StreamStateIn = {
        definitionVersion: 2,
        traderModuleInitialized: true,
        accountStatusModuleInitialized: true,
        currentInventoryModuleInitialized: true,
        inventorySettingsModuleInitialized: true,
        gameLogEventsModuleInitialized: true,
        gameLogStatsModuleInitialized: true,
        gameLogSummaryModuleInitialized: true,
        layoutNavigationModuleInitialized: true,
        overlayAppearanceModuleInitialized: true,
        layoutVersionsModuleInitialized: true,
        hunterItemsModuleInitialized: true,
        variablesCatalogModuleInitialized: true,
        crafterStatusModuleInitialized: true,
        modules: initialSharedModules(),
        advanced: false,
        defaultAuthor: undefined!,
        view: [],
        layouts: {
            [BACKGROUNDS_LAYOUT_ID]: backgroundsSystemLayout(),
            'entropiaflow.chooser': { name: 'Layout Chooser', author: 'Entropia Flow', lastModified: 0, description: 'Choose layouts and overlay groups.', roles: ['design'], purpose: 'chooser', readonly: false, stared: false, resizeMode: 'reflow', dependencies: ['layoutNavigation'], htmlTemplate: STANDARD_CHOOSER_HTML, cssTemplate: MENU_CSS_TEMPLATE + '\n.layout-root[style*="overflow: auto"] .menu-container { width: 100%; height: 100%; min-height: 0; max-height: none; }' + STANDARD_CHOOSER_CARD_CSS, formulaJavaScript: STANDARD_CHOOSER_FORMULA },
            'entropiaflow.default': loadBuiltinLayout(defaultLayout),
            'entropiaflow.hunt': loadBuiltinLayout(huntLayout as StreamExportLayout),
            'entropiaflow.mining': loadBuiltinLayout(miningLayout as StreamExportLayout),
            'entropiaflow.angler': loadBuiltinLayout(anglerLayout as StreamExportLayout),
            'entropiaflow.fish-catalog': loadBuiltinLayout(fishCatalogLayout as StreamExportLayout),
            'entropiaflow.clock': loadBuiltinLayout(clockLayout as StreamExportLayout),
            'entropiaflow.inventory-change': loadBuiltinLayout(hunterItemsLayout as StreamExportLayout),
            'entropiaflow.trader-owned-items': loadBuiltinLayout(traderOwnedItemsLayout as StreamExportLayout),
            'entropiaflow.chat-trade': loadBuiltinLayout(chatTradeLayout as StreamExportLayout),
            'entropiaflow.trader-auction': loadBuiltinLayout(traderAuctionLayout as StreamExportLayout),
            'entropiaflow.loot': loadBuiltinLayout(lootLayout as StreamExportLayout),
            'entropiaflow.globals': loadBuiltinLayout(globalsLayout as StreamExportLayout),
            'entropiaflow.skills': loadBuiltinLayout(skillsLayout),
            'entropiaflow.received-damage': loadBuiltinLayout(receivedDamageLayout as StreamExportLayout),
            'entropiaflow.inventory': loadBuiltinLayout(inventoryLayout),
            'entropiaflow.variables': loadBuiltinLayout(variablesLayout as StreamExportLayout),
            'entropiaflow.crafter': loadBuiltinLayout(crafterLayout as StreamExportLayout),
            'entropiaflow.crafting': loadBuiltinLayout(craftingLayout as StreamExportLayout),
            'entropiaflow.history': loadBuiltinLayout(historyLayout as StreamExportLayout),
        },
        trashLayouts: {},
    }
    applyBuiltinLayoutSpecifications(state.layouts)
    return state
}

/** Attach authored requirements to the matching bundled definitions. */
/** Built-ins that are no longer shipped. Saved read-only copies go; a user's own copies stay. */
const RETIRED_BUILTIN_LAYOUT_IDS = ['entropiaflow.refined']
export function removeRetiredBuiltinLayouts(stream: { layouts?: Record<string, { readonly?: boolean }>, trashLayouts?: Record<string, { readonly?: boolean }> }): boolean {
    let changed = false
    for (const records of [stream.layouts, stream.trashLayouts]) for (const id of RETIRED_BUILTIN_LAYOUT_IDS) {
        if (records?.[id]?.readonly) { delete records[id]; changed = true }
    }
    return changed
}

function applyBuiltinLayoutSpecifications(layouts: StreamStateIn['layouts']): void {
    for (const [id, specification] of Object.entries(builtinLayoutSpecifications)) {
        if (layouts[id]) layouts[id].layoutSpecification = specification
    }
}

/** Populate missing requirements only when a saved definition uniquely matches its bundled source. */
function inheritBuiltinLayoutSpecifications(layouts: StreamStateIn['layouts'], builtins: StreamStateIn['layouts']): boolean {
    let changed = false
    const fields = ['description', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'scannerWorkflow', 'dependencies', 'builtinDataSources', 'images', 'roles', 'purpose'] as const
    for (const [id, layout] of Object.entries(layouts)) {
        if (layout.layoutSpecification !== undefined) continue
        const candidates = layout.clonedFrom
            ? Object.entries(builtins).filter(([sourceId]) => sourceId === layout.clonedFrom)
            : Object.entries(builtins).filter(([, source]) => source.name === layout.name)
        const matches = candidates.filter(([sourceId, source]) => (sourceId !== id || !layout.clonedFrom) && !!source.layoutSpecification
            && (layout.resizeMode ?? 'scale') === (source.resizeMode ?? 'scale')
            && fields.every(field => JSON.stringify(layout[field]) === JSON.stringify(source[field])))
        if (matches.length !== 1) continue
        layout.layoutSpecification = matches[0][1].layoutSpecification
        changed = true
    }
    return changed
}

/** Upgrade only the unchanged built-in chooser, preserving edited layouts. */
function upgradeNavigationChooser(layout?: StreamSavedLayout): boolean {
    const builtin = createInitialStreamState().layouts['entropiaflow.chooser']
    if (!layout) return false
    let changed = false
    const oldAnglerFormula = PRE_SIGN_IN_CHOOSER_FORMULA.replace('🎣 Fisher', '🎣 Angler')
    if ([PREVIOUS_CHOOSER_FORMULA, PRE_SIGN_IN_CHOOSER_FORMULA, oldAnglerFormula].includes(layout.formulaJavaScript ?? '')) { layout.formulaJavaScript = STANDARD_CHOOSER_FORMULA; changed = true }
    if (![PRIOR_STANDARD_CHOOSER_HTML, PREVIOUS_ERROR_CHOOSER_HTML, PRE_SIGN_IN_CHOOSER_HTML].includes(layout.htmlTemplate ?? '') || layout.cssTemplate !== builtin.cssTemplate || layout.formulaJavaScript !== STANDARD_CHOOSER_FORMULA) return changed
    layout.htmlTemplate = STANDARD_CHOOSER_HTML
    layout.dependencies = [...new Set([...(layout.dependencies ?? []), 'layoutNavigation'])]
    return true
}

/** Replace legacy layout-owned content without touching unrelated stream settings. */
function resetLegacyDefinitions(existing: StreamStateIn): StreamStateIn {
    if (existing.definitionVersion === 2) return existing;
    const defaults = createInitialStreamState();
    const layouts = Object.fromEntries(Object.entries(defaults.layouts).map(([id, layout]) => [id, {
        ...layout, stared: existing.layouts?.[id]?.stared ?? layout.stared,
    }]));
    return { ...existing, definitionVersion: 2, layouts, trashLayouts: {}, layoutEditing: {}, overlayInstances: {}, layoutAlias: undefined,
        view: (existing.view ?? []).filter(id => !!layouts[id]) };
}

export { createInitialStreamState, applyBuiltinLayoutSpecifications, inheritBuiltinLayoutSpecifications, resetLegacyDefinitions, upgradeNavigationChooser }
