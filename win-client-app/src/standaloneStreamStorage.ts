import { migrateInventoryChangeStream, migrateInventoryChangeFavorites, migrateInventoryChangeId } from '../../chrome-extension/src/stream/inventoryChangeMigration';
import { loadCrafterState, saveCrafterAction, updateCrafterItem, loadCrafterMaterial, refreshCrafterRecipeItems, CrafterAction, CrafterRecipeQueue, fetchCrafterRecipe, storeCrafterRecipe, parseCrafterQueueAction, selectMissingCrafterRecipes } from '../../chrome-extension/src/stream/crafterStorage';
import { LAYOUT_DIFF_ID, layoutDiffLayout } from './layoutDiffLayout';
import { DiagnosticQueue, type Step } from '../../chrome-extension/src/stream/queueDiagnostics';
import { markItemActionTiming } from '../../chrome-extension/src/stream/itemActionTiming';
import { savedToExportLayout, exportToSavedLayout, removeLegacyLayoutSpecifications, definitionOnly } from '../../chrome-extension/src/stream/data.convert';
import type { StreamExportLayout, StreamSavedLayout, SharedFormulaModule } from '../../chrome-extension/src/stream/data';
import { usesCommonVariables } from '../../chrome-extension/src/stream/data';
import type { StreamStateIn } from '../../chrome-extension/src/view/application/state/stream';
import type { RoleFavorites } from '../../chrome-extension/src/view/application/state/role';
import { createInitialStreamState, applyBuiltinLayoutSpecifications, inheritBuiltinLayoutSpecifications, upgradeNavigationChooser, removeRetiredBuiltinLayouts } from '../../chrome-extension/src/stream/defaultLayouts';
import { LEGACY_STANDARD_CHOOSER_HTML, MENU_CSS_TEMPLATE, PREVIOUS_CHOOSER_CARD_CSS, PREVIOUS_ERROR_CHOOSER_HTML, PRE_SIGN_IN_CHOOSER_HTML, PREVIOUS_STANDARD_CHOOSER_HTML, PRIOR_STANDARD_CHOOSER_HTML, STANDARD_CHOOSER_CARD_CSS, STANDARD_CHOOSER_FORMULA, PREVIOUS_CHOOSER_FORMULA, STANDARD_CHOOSER_HTML } from '../../chrome-extension/src/stream/chooserTemplate';
import { STORAGE_VIEW_LAST, STORAGE_VIEW_ITEMS, STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';
import { defaultRefinedItems, updateRefinedMarkup } from '../../chrome-extension/src/stream/refinedMarkup';
import { updateHunterInclusion, updateHunterMarkup } from '../../chrome-extension/src/stream/hunterItemActions';
import { multiIncludes } from '../../chrome-extension/src/common/filter';
import { updateChatTradeNotifications } from '../../chrome-extension/src/stream/chatTradeNotifications';
import { TraderItemAction, updateTraderPreference, updateTraderItem } from '../../chrome-extension/src/stream/traderItemActions';
import { TRADER_FAVORITES_KEY, TRADER_OPTIONS_KEY, TRADER_HIDDEN_KEY, defaultTraderOptions, defaultTraderHidden, changeTraderFavorite } from '../../chrome-extension/src/stream/traderFavorites';
import { validateCss, validateNoAutoplay } from './overlayValidation';
import type IStorageArea from '../../chrome-extension/src/chrome/IStorageArea';
import { getUsedVariablesInTemplate } from '../../chrome-extension/src/stream/templateVariables';
import { validateFormulaJavaScript } from '../../chrome-extension/src/view/services/streamAgentService';
import { DESIGN_LAYOUT_ID, MODULES_LAYOUT_ID, SKILL_SCANNER_LAYOUT_ID, designSystemLayout, modulesLayout } from './menuLayout';
import { skillScannerLayout } from './skillScan';
import { DEFINITION_LAYOUT_ID } from './editorOpen';
import { definitionSystemLayout } from './definitionLayout';
import { CONVERSATION_LAYOUT_ID, conversationSystemLayout } from './conversationLayout';
import legacyDefinitionTemplate from './legacyDefinitionTemplate.json';
import { initializeAccountStatusModule, initializeCrafterStatusModule, initializeCurrentInventoryModule, initializeGameLogEventsModule, initializeGameLogStatsModule, initializeGameLogSummaryModule, initializeHunterItemsModule, initializeInventorySettingsModule, initializeLayoutNavigationModule, initializeLayoutVersionsModule, initializeOverlayAppearanceModule, initializeTraderModule, initializeVariablesCatalogModule } from '../../chrome-extension/src/stream/defaultFormulaModules';
import { developmentClient } from './buildMode';

const FAVORITES_KEY = 'jotai-v1-favorites';

const notificationReplies = new Map<string, (status: string) => void>();
async function showClientNotification(platform: string, title: string, body: string): Promise<void> {
    if (platform !== 'Darwin') { await Neutralino.os.showNotification(title, body); return; }
    const host = globalThis as any;
    const deadline = Date.now() + 3000;
    while (!host.webkit?.messageHandlers?.flowNotifications && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    const bridge = host.webkit?.messageHandlers?.flowNotifications;
    if (!bridge) throw new Error('Mac notifications are unavailable. Restart the client.');
    host.__flowNotificationResult = (id: string, status: string) => notificationReplies.get(id)?.(status);
    const id = crypto.randomUUID();
    const status = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => { notificationReplies.delete(id); reject(new Error('Mac notification request timed out.')); }, 15000);
        notificationReplies.set(id, result => { clearTimeout(timer); notificationReplies.delete(id); resolve(result); });
        try { bridge.postMessage({ id, title, body }); } catch (error) { clearTimeout(timer); notificationReplies.delete(id); reject(error); }
    });
    if (status === 'denied') throw new Error('Allow notifications for Entropia Flow Dev in macOS System Settings > Notifications.');
    if (status !== 'sent') throw new Error('Mac notifications are unavailable. Check notification settings and restart the client.');
}

/** Storage interface used by the existing stream builder in standalone mode. */
class StandaloneStreamStorage {
    /** The bundled Definition only reads shared inputs; edited formulas are excluded. */
    readonly cacheSafeLayoutSources = [definitionSystemLayout().formulaJavaScript];
    readonly traderSourceMode = 'standalone' as const;
    private readonly mutations = new DiagnosticQueue('standalone-storage');
    private readonly recipes = new CrafterRecipeQueue(async (name, isManual) => {
        if (!isManual()) {
            const blueprints = await this.area.get('craft-blueprints') ?? {};
            if (!isManual() && !selectMissingCrafterRecipes(blueprints, [name]).length) return;
        }
        const result = await fetchCrafterRecipe(name);
        await this.mutate(() => storeCrafterRecipe(this.area, name, result), 'crafter-recipe-save');
    });
    private seenTrades = new Set<string>();
    tradeNotificationDeliveryError = '';
    private catalogCheck?: (layoutId: string) => Promise<boolean | undefined>;
    constructor(private readonly area: IStorageArea, private readonly development = developmentClient, private readonly platform = typeof NL_OS === 'undefined' ? '' : NL_OS) {}

    setCatalogCheck(check: (layoutId: string) => Promise<boolean | undefined>): void { this.catalogCheck = check; }

    async loadMiningSession(): Promise<import('../../chrome-extension/src/stream/miningSession').MiningSession | undefined> { return this.area.get('mining-session'); }
    async saveMiningSession(state: import('../../chrome-extension/src/stream/miningSession').MiningSession): Promise<void> { await this.mutate(() => this.area.set('mining-session', state), 'mining-session'); }

    async loadCraftingSession(): Promise<import('../../chrome-extension/src/stream/craftingSession').CraftingSessionState | undefined> {
        return this.area.get('crafting-session');
    }
    async saveCraftingSession(state: import('../../chrome-extension/src/stream/craftingSession').CraftingSessionState): Promise<void> {
        await this.mutate(() => this.area.set('crafting-session', state), 'crafting-session');
    }

    get clientLayoutNavigation() {
        const layouts = [{ id: 'entropiaflow.client.mining', name: 'Mining Map', author: 'Entropia Flow', description: '', roles: ['miner'], readonly: true }, { id: 'entropiaflow.client.mining-resources', name: 'Mining Resources', author: 'Entropia Flow', description: '', roles: ['miner'], readonly: true }, { id: 'entropiaflow.client.ocr', name: 'Scanner', author: 'Entropia Flow', description: '', roles: ['tools'], readonly: true }];
        if (this.platform === 'Windows' || this.platform === 'Darwin') layouts.push({ id: 'entropiaflow.client.skill-scanner', name: 'Skill Scanner', author: 'Entropia Flow', description: '', roles: ['tools'], readonly: true });
        return layouts;
    }

    private tradeKey(row: {serial: number, time: number, channel: string, player: string, message: string}): string {
        return JSON.stringify([row.serial, row.time, row.channel, row.player, row.message]);
    }

    initializeTradeNotifications(rows: Array<{serial: number, time: number, channel: string, player: string, message: string}>): void {
        this.seenTrades = new Set(rows.map(row => this.tradeKey(row)));
    }

    async processTradeNotifications(rows: Array<{serial: number, time: number, channel: string, player: string, message: string}>): Promise<void> {
        try { await this.mutate(async step => {
            const state = await step('trade-read', () => this.area.get('jotai-v1-trade')) as any;
            const fresh = rows.filter(row => !this.seenTrades.has(this.tradeKey(row)));
            this.initializeTradeNotifications(rows);
            if (!state?.notifications?.length || !fresh.length) return;
            const grouped = new Map<string, string[]>();
            const filters = new Set<string>(state.notifications.map((notification: { filter: string }) => notification.filter));
            for (const row of fresh) {
                const text = `${row.time} ${row.channel} ${row.player} ${row.message}`.toLowerCase();
                for (const filter of filters) if (multiIncludes(filter.toLowerCase(), text, true)) {
                    const messages = grouped.get(filter) ?? [];
                    messages.push(`[${row.channel}] ${row.player}: ${row.message}`); grouped.set(filter, messages);
                }
            }
            let failure = '';
            for (const [filter, messages] of grouped) {
                try { await step('notification', () => showClientNotification(this.platform, `New Trade Matches: ${filter}`, messages.join('\n'))); }
                catch (error) { failure = error instanceof Error ? error.message : 'Could not show a trade notification. Check system notification permissions.'; }
            }
            if (grouped.size) this.tradeNotificationDeliveryError = failure;
        }, 'trade-notifications'); } catch {
            this.tradeNotificationDeliveryError = 'Trade notifications are unavailable. Check client storage and retry.';
        }
    }

    async loadTradeNotifications() { return (await this.area.get('jotai-v1-trade'))?.notifications ?? []; }

    async loadCrafterState(): Promise<(NonNullable<Awaited<ReturnType<typeof loadCrafterState>>> & { recipeLoads?: Record<string, 'queued' | 'loading' | 'failed'> }) | undefined> {
        const state = await loadCrafterState(this.area);
        if (state) this.recipes.reconcile(state.blueprints);
        const recipeLoads = this.recipes.snapshot();
        return Object.keys(recipeLoads).length ? { ...(state ?? { catalog: [], refreshedAt: undefined, catalogError: undefined, blueprints: {}, favorites: [] }), recipeLoads } : state;
    }
    setCrafterQueueChanged(callback: () => void): void { this.recipes.onChange(callback); }

    async loadCrafterMaterial(name: string, kind: 'item' | 'rawMaterials' | 'usage'): Promise<void> {
        const result = await loadCrafterMaterial(await this.loadItems(), name, kind);
        await this.mutate(async () => {
            const current = await this.loadItems();
            const item = current.map[name] ?? { markup: {} };
            const fetched = result.state.map[name].web?.[kind];
            const value = result.failed && item.web?.[kind]?.data ? { ...fetched, data: item.web[kind].data } : fetched;
            await this.area.set(STORAGE_VIEW_ITEMS, { ...current, map: { ...current.map, [name]: { ...item, web: { ...item.web, [kind]: value } } } });
            if (result.failed) throw new Error('Material data unavailable. Retry.');
        }, 'crafter-material');
    }

    async saveCrafterItemAction(action: CrafterAction & { unit?: string }): Promise<void> {
        await this.mutate(async () => { const current = await this.loadItems(); await this.area.set(STORAGE_VIEW_ITEMS, updateCrafterItem(current, action)); }, 'crafter-item');
    }

    async saveCrafterAction(action: CrafterAction): Promise<void> {
        if (action.type === 'crafter-queue-set') {
            const { owner, names } = parseCrafterQueueAction(action);
            await this.mutate(async () => {
                const blueprints = await this.area.get('craft-blueprints') ?? {};
                this.recipes.reconcile(blueprints);
                this.recipes.replace(owner, selectMissingCrafterRecipes(blueprints, names));
            }, 'crafter-queue');
            return;
        }
        if (action.type === 'crafter-recipe-load' || action.type === 'crafter-recipe-ensure') {
            const name = typeof action.name === 'string' ? action.name.trim() : '';
            if (!name) throw new Error('Blueprint name is required.');
            if (action.type === 'crafter-recipe-ensure') {
                const existing = (await this.area.get('craft-blueprints'))?.[name]?.web?.blueprint;
                if (existing?.data || existing?.errors || existing?.loading) return;
            }
            await this.recipes.load(name);
            if (action.type === 'crafter-recipe-load') {
                const blueprints = await this.area.get('craft-blueprints');
                await refreshCrafterRecipeItems(blueprints?.[name], item => this.loadCrafterMaterial(item, 'item'));
            }
            return;
        }
        await this.mutate(() => saveCrafterAction(this.area, action), 'crafter-action');
    }

    async loadTraderState() {
        const [favorites, options, hidden] = await Promise.all([this.area.get(TRADER_FAVORITES_KEY), this.area.get(TRADER_OPTIONS_KEY), this.area.get(TRADER_HIDDEN_KEY)]);
        return { favorites: favorites?.name ?? [], options: options ?? defaultTraderOptions, hidden: hidden ?? defaultTraderHidden };
    }

    async saveTraderFavorite(name: string, favorite: boolean): Promise<void> {
        await this.mutate(async () => {
            const current = await this.area.get(TRADER_FAVORITES_KEY) ?? { name: [] };
            await this.area.set(TRADER_FAVORITES_KEY, changeTraderFavorite(current, name, favorite));
        }, 'trader-favorite');
    }

    async saveTraderAction(action: TraderItemAction): Promise<void> {
        if (action.type === 'trader-chat-test') {
            await showClientNotification(this.platform, 'Entropia Flow', 'Trade notifications are enabled.');
            this.tradeNotificationDeliveryError = '';
            return;
        }
        await this.mutate(async () => {
            if (action.type === 'trader-chat-add' || action.type === 'trader-chat-remove') {
                const current = await this.area.get('jotai-v1-trade');
                await this.area.set('jotai-v1-trade', updateChatTradeNotifications(current, { type: action.type === 'trader-chat-add' ? 'add' : 'remove', value: action.value ?? '' }));
                return;
            }
            if (action.type === 'trader-refresh') return;
            markItemActionTiming(action.timing, 'save-start');
            if (action.type === 'trader-reserve' || action.type === 'trader-notes') {
                const current = await this.loadItems();
                await this.area.set(STORAGE_VIEW_ITEMS, updateTraderItem(current, action));
            } else {
                const options = await this.area.get(TRADER_OPTIONS_KEY);
                const hidden = await this.area.get(TRADER_HIDDEN_KEY);
                const next = updateTraderPreference(action, options, hidden);
                await this.area.set(next.key === 'options' ? TRADER_OPTIONS_KEY : TRADER_HIDDEN_KEY, next.value);
            }
            markItemActionTiming(action.timing, 'save-end');
        }, 'trader-action');
    }

    private async mutate<T>(operation: (step: Step) => Promise<T>, category = 'other'): Promise<T> {
        return this.mutations.run(category, operation);
    }

    async loadLast() {
        const saved = await this.area.get(STORAGE_VIEW_LAST);
        return {
            expanded: saved?.expanded ?? false,
            sortType: saved?.sortType ?? 0,
            showMarkup: saved?.showMarkup ?? false,
            showActions: saved?.showActions ?? false,
            blacklist: saved?.blacklist ?? [],
            permanentBlacklist: saved?.permanentBlacklist ?? [],
            peds: saved?.peds ?? [],
            notificationsDone: saved?.notificationsDone ?? [],
            c: { anyInventory: false, date: 0 },
        };
    }

    async loadItems() {
        const saved = await this.area.get(STORAGE_VIEW_ITEMS);
        return saved ?? defaultRefinedItems();
    }

    async saveRefinedMarkup(name: string, value: string, unit: string): Promise<void> {
        await this.mutate(async () => {
            const current = await this.loadItems() as Parameters<typeof updateRefinedMarkup>[0];
            await this.area.set(STORAGE_VIEW_ITEMS, updateRefinedMarkup(current, name, value, unit));
        }, 'refined-markup');
    }

    async saveHunterSessionLast(last: any): Promise<void> {
        const { c: _computed, ...persisted } = last;
        await this.mutate(() => this.area.set(STORAGE_VIEW_LAST, persisted), 'hunter-session');
    }

    async saveHunterInclusion(name: string, included: boolean): Promise<void> {
        await this.mutate(async () => {
            const current = await this.area.get(STORAGE_VIEW_LAST) ?? {};
            await this.area.set(STORAGE_VIEW_LAST, updateHunterInclusion(current, name, included));
        }, 'hunter-inclusion');
    }

    async saveHunterMarkup(name: string, value: string, unit: string): Promise<void> {
        await this.mutate(async () => {
            const current = await this.loadItems();
            await this.area.set(STORAGE_VIEW_ITEMS, updateHunterMarkup(current, name, value, unit));
        }, 'hunter-markup');
    }

    async loadStream(): Promise<StreamStateIn> {
        const existing = await this.area.get(STORAGE_VIEW_STREAM);
        if (existing) {
            const defaults = createInitialStreamState();
            defaults.layouts[DESIGN_LAYOUT_ID] = designSystemLayout();
            defaults.layouts[MODULES_LAYOUT_ID] = modulesLayout();
            defaults.layouts[DEFINITION_LAYOUT_ID] = definitionSystemLayout();
            defaults.layouts[CONVERSATION_LAYOUT_ID] = conversationSystemLayout();
            defaults.layouts[LAYOUT_DIFF_ID] = layoutDiffLayout();
            if (this.platform === 'Windows' || this.platform === 'Darwin') defaults.layouts[SKILL_SCANNER_LAYOUT_ID] = skillScannerLayout();
            applyBuiltinLayoutSpecifications(defaults.layouts);
            let changed = removeLegacyLayoutSpecifications(existing)
            changed = migrateInventoryChangeStream(existing) || changed;
            changed = initializeTraderModule(existing) || changed;
            changed = initializeAccountStatusModule(existing) || changed;
            changed = initializeCurrentInventoryModule(existing) || changed;
            changed = initializeInventorySettingsModule(existing) || changed;
            changed = initializeGameLogEventsModule(existing) || changed;
            changed = initializeGameLogStatsModule(existing) || changed;
            changed = initializeGameLogSummaryModule(existing) || changed;
            changed = initializeLayoutNavigationModule(existing) || changed;
            changed = initializeOverlayAppearanceModule(existing) || changed;
            changed = initializeLayoutVersionsModule(existing) || changed;
            changed = initializeHunterItemsModule(existing) || changed;
            changed = initializeVariablesCatalogModule(existing) || changed;
            changed = initializeCrafterStatusModule(existing) || changed;
            const comparisonLayout = existing.layouts?.[LAYOUT_DIFF_ID];
            const comparisonDefault = defaults.layouts[LAYOUT_DIFF_ID];
            if (comparisonLayout) {
                if (comparisonLayout.name === 'Layout diff') { comparisonLayout.name = comparisonDefault.name; changed = true; }
                if (!comparisonLayout.roles?.includes('design') || comparisonLayout.roles.length !== 1) { comparisonLayout.roles = ['design']; changed = true; }
                if (comparisonLayout.htmlTemplate?.includes('<h2>Layout diff: {{layoutVersions.targetName}}</h2>')) {
                    comparisonLayout.htmlTemplate = comparisonLayout.htmlTemplate.replace('<h2>Layout diff: {{layoutVersions.targetName}}</h2>', '<h2>Layout Comparer: {{layoutVersions.targetName}}</h2>'); changed = true;
                }
            }
            const previousComparisonTemplate = comparisonDefault.htmlTemplate?.replace('{{#layoutVersions.firstVersions}}', '{{#layoutVersions.versions}}').replace('{{/layoutVersions.firstVersions}}', '{{/layoutVersions.versions}}').replace('{{#layoutVersions.empty}}<p>No earlier or alternative version is available to compare.</p>{{/layoutVersions.empty}}', '');
            if (comparisonLayout?.htmlTemplate === previousComparisonTemplate) { comparisonLayout.htmlTemplate = comparisonDefault.htmlTemplate; changed = true; }
            if (comparisonLayout?.htmlTemplate === comparisonDefault.htmlTemplate?.replace(/layoutVersions\./g, 'layoutVersionData.') && comparisonLayout.cssTemplate === comparisonDefault.cssTemplate && !comparisonLayout.formulaJavaScript) {
                comparisonLayout.htmlTemplate = comparisonDefault.htmlTemplate;
                comparisonLayout.dependencies = [...new Set([...(comparisonLayout.dependencies ?? []), 'layoutVersions'])];
                changed = true;
            }
            if (removeRetiredBuiltinLayouts(existing)) changed = true;
            const chooser = existing.layouts?.['entropiaflow.chooser'];
            if (upgradeNavigationChooser(chooser)) changed = true;
            const previousChooserFormula = PREVIOUS_CHOOSER_FORMULA.replace("miner:'⛏️ Miner', ", '');
            if (chooser?.formulaJavaScript === previousChooserFormula) { chooser.formulaJavaScript = STANDARD_CHOOSER_FORMULA; changed = true; }
            const oldChooserCss = MENU_CSS_TEMPLATE + '\n.menu-container { width: 100%; height: 100%; min-height: 0; max-height: none; }';
            const oldChooser = chooser?.htmlTemplate === LEGACY_STANDARD_CHOOSER_HTML && chooser.cssTemplate === oldChooserCss;
            const previousChooser = chooser?.htmlTemplate === PREVIOUS_STANDARD_CHOOSER_HTML && chooser.cssTemplate === oldChooserCss + PREVIOUS_CHOOSER_CARD_CSS;
            const unsizedChooser = (chooser?.htmlTemplate === STANDARD_CHOOSER_HTML || chooser?.htmlTemplate === PRIOR_STANDARD_CHOOSER_HTML || chooser?.htmlTemplate === PREVIOUS_ERROR_CHOOSER_HTML || chooser?.htmlTemplate === PRE_SIGN_IN_CHOOSER_HTML) && chooser.cssTemplate === oldChooserCss + STANDARD_CHOOSER_CARD_CSS;
            const previousCurrentChooser = chooser?.htmlTemplate === PRIOR_STANDARD_CHOOSER_HTML && chooser.cssTemplate === defaults.layouts['entropiaflow.chooser'].cssTemplate;
            if (chooser && (oldChooser || previousChooser || unsizedChooser || previousCurrentChooser) && chooser.formulaJavaScript === STANDARD_CHOOSER_FORMULA) {
                chooser.htmlTemplate = defaults.layouts['entropiaflow.chooser'].htmlTemplate;
                chooser.cssTemplate = defaults.layouts['entropiaflow.chooser'].cssTemplate;
                chooser.dependencies = [...new Set([...(chooser.dependencies ?? []), 'layoutNavigation'])];
                changed = true;
            }
            if (chooser && chooser.layoutSpecification === undefined && chooser.formulaJavaScript === defaults.layouts['entropiaflow.chooser'].formulaJavaScript && chooser.htmlTemplate === defaults.layouts['entropiaflow.chooser'].htmlTemplate && chooser.cssTemplate === defaults.layouts['entropiaflow.chooser'].cssTemplate) { chooser.layoutSpecification = defaults.layouts['entropiaflow.chooser'].layoutSpecification; changed = true; }
            for (const collection of [existing.layouts, existing.trashLayouts]) {
                for (const id of ['entropiaflow.chooser', CONVERSATION_LAYOUT_ID, DEFINITION_LAYOUT_ID]) {
                    const layout = collection?.[id];
                    if (layout && layout.purpose == null) {
                        layout.purpose = defaults.layouts[id].purpose;
                        changed = true;
                    }
                }
            }
            if (existing.definitionVersion === 2) {
                for (const collection of [existing.layouts, existing.trashLayouts]) {
                    for (const [id, layout] of Object.entries(collection ?? {}) as [string, StreamSavedLayout][]) {
                        const definition = definitionOnly(layout);
                        if (Object.keys(definition).length !== Object.keys(layout).length) { collection[id] = definition; changed = true; }
                    }
                }
            }
            // Read-only built-ins use bundled behavior while local choices remain intact.
            // This is a read-time view; it does not require rewriting existing storage.
            for (const [id, builtin] of Object.entries(defaults.layouts)) {
                const saved = existing.layouts[id];
                if (!saved?.readonly) continue;
                if (id === SKILL_SCANNER_LAYOUT_ID && (saved.scannerWorkflow !== builtin.scannerWorkflow || saved.author !== builtin.author)) changed = true;
                existing.layouts[id] = { ...saved, name: builtin.name, author: builtin.author, layoutSpecification: builtin.layoutSpecification, resizeMode: builtin.resizeMode ?? saved.resizeMode, htmlTemplate: builtin.htmlTemplate, cssTemplate: builtin.cssTemplate,
                    formulaJavaScript: builtin.formulaJavaScript, dependencies: builtin.dependencies, builtinDataSources: builtin.builtinDataSources,
                    ...(id === SKILL_SCANNER_LAYOUT_ID ? { scannerWorkflow: builtin.scannerWorkflow, author: builtin.author } : {}),
                    ...(['entropiaflow.mining', 'entropiaflow.inventory-change'].includes(id) ? { roles: builtin.roles, description: builtin.description, images: builtin.images } : {}) };
            }
            // Upgrade unmodified copies of earlier built-in Definition templates.
            for (const layout of Object.values(existing.layouts) as StreamSavedLayout[]) {
                const oldFrame = layout.htmlTemplate === '<div data-definition-layout class="definition-layout"><div data-definition-frame></div></div>' && layout.cssTemplate === '.definition-layout,[data-definition-frame]{width:100%;height:100%;min-width:350px;min-height:300px} [data-definition-frame] iframe{width:100%;height:100%;border:0;display:block}' && !layout.formulaJavaScript;
                const oldTemplate = layout.htmlTemplate === legacyDefinitionTemplate.htmlTemplate && layout.cssTemplate === legacyDefinitionTemplate.cssTemplate && !layout.formulaJavaScript;
                if (oldFrame || oldTemplate) {
                    const replacement = definitionSystemLayout();
                    layout.htmlTemplate = replacement.htmlTemplate;
                    layout.cssTemplate = replacement.cssTemplate;
                    layout.formulaJavaScript = replacement.formulaJavaScript;
                    layout.builtinDataSources = undefined;
                }
            }
            for (const id of [LAYOUT_DIFF_ID, 'entropiaflow.backgrounds', 'entropiaflow.inventory', 'entropiaflow.variables', 'entropiaflow.crafter', 'entropiaflow.crafting', 'entropiaflow.mining', 'entropiaflow.angler', 'entropiaflow.fish-catalog', 'entropiaflow.clock', 'entropiaflow.history', 'entropiaflow.inventory-change', 'entropiaflow.trader-auction', 'entropiaflow.trader-owned-items', 'entropiaflow.chat-trade', 'entropiaflow.received-damage', DEFINITION_LAYOUT_ID, CONVERSATION_LAYOUT_ID]) {
                if (!existing.layouts[id] && !existing.trashLayouts?.[id]) {
                    existing.layouts[id] = defaults.layouts[id];
                    changed = true;
                }
            }
            if ((this.platform === 'Windows' || this.platform === 'Darwin') && !existing.layouts[SKILL_SCANNER_LAYOUT_ID]) { existing.layouts[SKILL_SCANNER_LAYOUT_ID] = defaults.layouts[SKILL_SCANNER_LAYOUT_ID]; changed = true; }
            if (!existing.layouts[MODULES_LAYOUT_ID] && !existing.trashLayouts?.[MODULES_LAYOUT_ID]) { existing.layouts[MODULES_LAYOUT_ID] = defaults.layouts[MODULES_LAYOUT_ID]; changed = true; }
            // Legacy copies predate explicit data-source metadata. Preserve the
            // dependency when a later edit writes their loaded stream state.
            for (const [id, layout] of Object.entries(existing.layouts) as [string, StreamSavedLayout][]) {
                if (id !== 'entropiaflow.variables' && !layout.builtinDataSources && usesCommonVariables(id, layout, defaults.layouts['entropiaflow.variables'])) {
                    layout.builtinDataSources = ['commonVariables'];
                }
            }
            changed = inheritBuiltinLayoutSpecifications(existing.layouts, defaults.layouts) || changed;
            changed = inheritBuiltinLayoutSpecifications(existing.trashLayouts ?? {}, defaults.layouts) || changed;
            if (changed) await this.area.set(STORAGE_VIEW_STREAM, existing);
            return existing;
        }
        const initial = createInitialStreamState();
        initial.layouts[DESIGN_LAYOUT_ID] = designSystemLayout();
        initial.layouts[MODULES_LAYOUT_ID] = modulesLayout();
        initial.layouts[DEFINITION_LAYOUT_ID] = definitionSystemLayout();
        initial.layouts[CONVERSATION_LAYOUT_ID] = conversationSystemLayout();
        initial.layouts[LAYOUT_DIFF_ID] = layoutDiffLayout();
        if (this.platform === 'Windows' || this.platform === 'Darwin') initial.layouts[SKILL_SCANNER_LAYOUT_ID] = skillScannerLayout();
        applyBuiltinLayoutSpecifications(initial.layouts);
        await this.area.set(STORAGE_VIEW_STREAM, initial);
        return initial;
    }

    async loadFavorites(): Promise<RoleFavorites> {
        return migrateInventoryChangeFavorites((await this.area.get(FAVORITES_KEY)) ?? {});
    }

    async saveFavorites(favorites: RoleFavorites): Promise<void> {
        await this.area.set(FAVORITES_KEY, favorites);
    }

    async createLayout(id: string, layout: StreamSavedLayout): Promise<void> { return this.mutate(() => this.createLayoutUnlocked(id, layout), 'create-layout'); }

    async saveModule(originalId: string, module: SharedFormulaModule): Promise<void> {
        return this.mutate(async () => {
            const stream = await this.loadStream();
            const modules = stream.modules ?? [];
            const previous = modules.find(item => item.id === originalId);
            if (originalId && !previous) throw new Error('Module not found');
            const reserved = new Set('await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield output self window sharedModuleErrors sharedModuleOutputs hunterInventoryModuleId moduleSources moduleManagerInfo Array Boolean Date Error Infinity JSON Math NaN Number Object RegExp String undefined eval arguments __proto__ constructor prototype'.split(' '));
            if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(module.id) || reserved.has(module.id)) throw new Error('Enter a valid, non-reserved JavaScript identifier for the module ID.');
            if (modules.some(item => item.id === module.id && item.id !== originalId)) throw new Error('Module ID already exists.');
            if (typeof module.name !== 'string' || !module.name.trim() || typeof module.source !== 'string' || !Array.isArray(module.dependencies) || module.dependencies.some(id => typeof id !== 'string')) throw new Error('A name, source and dependencies are required.');
            const dependencies = [...new Set(module.dependencies.map(id => id.trim()).filter(Boolean))];
            if (dependencies.includes(module.id) || dependencies.some(id => !modules.some(item => item.id === id && item.id !== originalId))) throw new Error('Dependencies must name existing, different modules.');
            const reachesCurrent = (id: string, seen: Set<string>): boolean => {
                if (id === originalId || id === module.id) return true;
                if (seen.has(id)) return false;
                seen.add(id);
                return (modules.find(item => item.id === id)?.dependencies ?? []).some(next => reachesCurrent(next, seen));
            };
            if (dependencies.some(id => reachesCurrent(id, new Set()))) throw new Error('Module dependencies must not form a cycle.');
            validateFormulaJavaScript(module.source);
            const saved = { ...previous, ...module, dependencies, lastModified: Date.now() };
            stream.modules = modules.map(item => item.id === originalId ? saved : originalId && originalId !== module.id && item.dependencies.includes(originalId) ? { ...item, dependencies: item.dependencies.map(id => id === originalId ? module.id : id), lastModified: Date.now() } : item);
            if (!previous) stream.modules.push(saved);
            if (originalId && originalId !== module.id) {
                for (const collection of [stream.layouts, stream.trashLayouts ?? {}]) for (const layout of Object.values(collection)) if (layout.dependencies?.includes(originalId)) { layout.dependencies = layout.dependencies.map(id => id === originalId ? module.id : id); layout.lastModified = Date.now(); }
                if ((stream.hunterModuleId ?? 'inventoryChanges') === originalId) stream.hunterModuleId = module.id;
            }
            await this.area.set(STORAGE_VIEW_STREAM, stream);
        }, 'save-module');
    }

    async deleteModule(id: string): Promise<void> {
        return this.mutate(async () => {
            const stream = await this.loadStream();
            if (!(stream.modules ?? []).some(item => item.id === id)) throw new Error('Module not found');
            stream.modules = (stream.modules ?? []).filter(item => item.id !== id);
            await this.area.set(STORAGE_VIEW_STREAM, stream);
        }, 'delete-module');
    }

    private async createLayoutUnlocked(id: string, layout: StreamSavedLayout): Promise<void> {
        const stream = await this.loadStream();
        if (!id || stream.layouts[id] || stream.trashLayouts?.[id]) throw new Error('Layout ID is empty or already in use');
        const copy = definitionOnly(structuredClone(layout));
        removeLegacyLayoutSpecifications({ layouts: { [id]: copy } });
        stream.layouts[id] = copy;
        if (copy.stared) stream.view = [...new Set([...stream.view, id])];
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }

    async exportLayout(id: string): Promise<string> {
        const layout = (await this.loadStream()).layouts[id];
        if (!layout) throw new Error('Layout not found');
        const favorites = await this.loadFavorites();
        const favoriteRoles = Object.entries(favorites).filter(([, ids]) => ids.includes(id)).map(([role]) => role);
        return JSON.stringify(savedToExportLayout(layout, favoriteRoles), null, 2);
    }

    async importLayout(id: string, content: string): Promise<void> {
        let data: StreamExportLayout;
        try { data = this.parseImportedLayout(content); }
        catch (error) {
            // Shown to the user as is: it describes their own file.
            throw Object.assign(new Error(error instanceof Error ? error.message : 'Invalid layout file'), { name: 'LayoutImportError' });
        }
        await this.mutate(async () => {
            const favorites = await this.loadFavorites();
            const stream = await this.loadStream();
            const [existing] = Object.entries(stream.layouts)
                .filter(([, layout]) => !layout.readonly && layout.name === data.name)
                .sort(([, a], [, b]) => (b.lastModified ?? 0) - (a.lastModified ?? 0));
            const target = existing?.[0] ?? id;
            const previous = structuredClone({ layout: existing?.[1], history: stream.layoutEditing?.[target] });
            if (existing) await this.replaceLayoutUnlocked(target, exportToSavedLayout(data));
            else await this.createLayoutUnlocked(target, exportToSavedLayout(data));
            if (data.favoriteRoles?.length) {
                try {
                    for (const role of data.favoriteRoles) {
                        const ids = Object.prototype.hasOwnProperty.call(favorites, role) ? favorites[role] : [];
                        Object.defineProperty(favorites, role, { value: [...new Set([...ids, target])], enumerable: true, writable: true, configurable: true });
                    }
                    await this.saveFavorites(favorites);
                } catch (error) {
                    const current = await this.loadStream();
                    if (previous.layout) {
                        current.layouts[target] = previous.layout;
                        if (previous.history) current.layoutEditing![target] = previous.history;
                        else delete current.layoutEditing?.[target];
                    } else {
                        delete current.layouts[target];
                        current.view = current.view.filter(layoutId => layoutId !== target);
                    }
                    await this.area.set(STORAGE_VIEW_STREAM, current);
                    throw error;
                }
            }
        });
    }

    /** Replace a definition in place, so its overlays and favorites follow it and the old one can be undone. */
    private async replaceLayoutUnlocked(id: string, imported: StreamSavedLayout): Promise<void> {
        const stream = await this.loadStream();
        const layout = stream.layouts[id];
        const next: StreamSavedLayout = { ...definitionOnly(structuredClone(imported)), readonly: false, stared: layout.stared, lastModified: Date.now() };
        if (layout.clonedFrom && !next.clonedFrom) next.clonedFrom = layout.clonedFrom;
        removeLegacyLayoutSpecifications({ layouts: { [id]: next } });
        stream.layoutEditing ??= {};
        const history = stream.layoutEditing[id] ??= { undo: [], redo: [] };
        history.undoMessages ??= Array(history.undo.length).fill(undefined);
        history.undoMessages.push(history.currentMessage);
        history.currentMessage = 'Import layout';
        history.redoMessages = [];
        history.undo.push(this.editableSnapshot(layout));
        history.redo = [];
        stream.layouts[id] = next;
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }

    private parseImportedLayout(content: string): StreamExportLayout {
        let data: StreamExportLayout;
        try { data = JSON.parse(content) as StreamExportLayout; }
        catch { throw new Error('The file is not valid JSON.'); }
        if (data && typeof data.schema === 'number' && data.schema !== 2) throw new Error(`Unsupported layout schema ${data.schema}; schema 2 is required.`);
        if (!data || data.schema !== 2 || ['parameters', 'state', 'backgroundType'].some(key => Object.prototype.hasOwnProperty.call(data, key)) || typeof data.name !== 'string' || typeof data.author !== 'string' || typeof data.lastModified !== 'number' || !Number.isFinite(data.lastModified)) throw new Error('Invalid or unsupported layout file');
        for (const key of ['description', 'layoutSpecification', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'scannerWorkflow'] as const) if (data[key] !== undefined && typeof data[key] !== 'string') throw new Error(`Invalid ${key}`);
        if (data.resizeMode !== undefined && data.resizeMode !== 'scale' && data.resizeMode !== 'reflow') throw new Error('Invalid resize mode');
        if (data.purpose !== undefined && !['normal', 'chooser', 'customization-chat', 'layout-definition'].includes(data.purpose)) throw new Error('Invalid layout purpose');
        for (const list of [data.roles, data.dependencies, data.favoriteRoles]) if (list !== undefined && (!Array.isArray(list) || list.some(item => typeof item !== 'string'))) throw new Error('Invalid layout list');
        for (const flag of [data.readonly, data.stared]) if (flag !== undefined && typeof flag !== 'boolean') throw new Error('Invalid layout flag');
        if (data.builtinDataSources !== undefined && (!Array.isArray(data.builtinDataSources) || data.builtinDataSources.some(item => item !== 'commonVariables' && item !== 'layoutCatalog' && item !== 'layoutChooser'))) throw new Error('Invalid built-in data source');
        for (const list of [data.images]) if (list !== undefined && (!Array.isArray(list) || list.some(item => !item || typeof item.name !== 'string' || typeof item.value !== 'string' || (item.description !== undefined && typeof item.description !== 'string')))) throw new Error('Invalid layout variables');
        if (data.htmlTemplate !== undefined) getUsedVariablesInTemplate(data.htmlTemplate);
        if (data.cssTemplate !== undefined) { getUsedVariablesInTemplate(data.cssTemplate); validateCss(data.cssTemplate); }
        if (data.formulaJavaScript !== undefined) validateFormulaJavaScript(data.formulaJavaScript);
        if (data.scannerWorkflow !== undefined) validateFormulaJavaScript(data.scannerWorkflow);
        return data;
    }

    async cloneLayout(sourceId: string, id: string, name: string, author: string | undefined, lastModified: number): Promise<void> { return this.mutate(() => this.cloneLayoutUnlocked(sourceId, id, name, author, lastModified), 'clone-layout'); }

    private async cloneLayoutUnlocked(sourceId: string, id: string, name: string, author: string | undefined, lastModified: number): Promise<void> {
        const stream = await this.loadStream();
        const source = stream.layouts[sourceId];
        if (!source) throw new Error('Layout not found');
        if (!id || stream.layouts[id] || stream.trashLayouts?.[id]) throw new Error('Layout ID is empty or already in use');
        const { clonedFrom: ancestor, ...definition } = definitionOnly(structuredClone(source));
        stream.layouts[id] = { ...definition, clonedFrom: ancestor || sourceId, ...(sourceId === 'entropiaflow.variables' ? { builtinDataSources: ['commonVariables'] } : {}), name, author: author ?? stream.defaultAuthor, lastModified, readonly: false, stared: false };
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }

    async deleteLayout(id: string): Promise<void> { return this.mutate(() => this.deleteLayoutUnlocked(id), 'delete-layout'); }

    private async deleteLayoutUnlocked(id: string): Promise<void> {
        const stream = await this.loadStream();
        const layout = stream.layouts[id];
        if (!layout) throw new Error('Layout not found');
        if (layout.readonly) throw new Error('Read-only layouts cannot be deleted');
        stream.trashLayouts ??= {};
        stream.trashLayouts[id] = layout;
        delete stream.layouts[id];
        stream.view = stream.view.filter(layoutId => layoutId !== id);
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }

    async restoreLayout(id: string): Promise<void> { return this.mutate(() => this.restoreLayoutUnlocked(id), 'restore-layout'); }

    private async restoreLayoutUnlocked(id: string): Promise<void> {
        const stream = await this.loadStream();
        const layout = stream.trashLayouts?.[id];
        if (!layout) throw new Error('Layout not found in trash');
        if (stream.layouts[id]) throw new Error('Layout ID is already in use');
        stream.layouts[id] = layout;
        delete stream.trashLayouts[id];
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }

    async permanentlyDeleteLayout(id: string): Promise<void> { return this.mutate(() => this.permanentlyDeleteLayoutUnlocked(id), 'permanent-delete-layout'); }

    private async permanentlyDeleteLayoutUnlocked(id: string): Promise<void> {
        const stream = await this.loadStream();
        if (!stream.trashLayouts?.[id]) throw new Error('Layout not found in trash');
        delete stream.trashLayouts[id];
        if (stream.layoutEditing) delete stream.layoutEditing[id];
        await this.area.set(STORAGE_VIEW_STREAM, stream);
        await this.area.remove(`layout-agent-status:${id}`);
    }

    async setLayoutManagerNotice(message: string): Promise<void> { await this.area.set('layout-manager-notice', message); }
    async loadLayoutManagerNotice(): Promise<string> { return (await this.area.get('layout-manager-notice') as string | undefined) ?? ''; }

    async setLayoutAgentStatus(id: string, status: { state: 'updating' | 'ready' | 'error', detail?: string; startedAt?: number; requestId?: string; failure?: { code: number; model: string; requestId: string } }): Promise<void> {
        await this.area.set(`layout-agent-status:${id}`, status);
    }

    async loadLayoutAgentStatus(id: string): Promise<{ state: 'updating' | 'ready' | 'error', detail?: string; startedAt?: number; requestId?: string; failure?: { code: number; model: string; requestId: string } }> {
        return (await this.area.get(`layout-agent-status:${id}`) as { state: 'updating' | 'ready' | 'error', detail?: string; startedAt?: number; requestId?: string; failure?: { code: number; model: string; requestId: string } } | undefined) ?? { state: 'ready' };
    }

    async loadLayoutConversation(id: string): Promise<{ role: 'user' | 'assistant' | 'system', text: string }[]> {
        const stream = await this.loadStream();
        if (!stream.layouts[id]) throw new Error('Layout not found');
        return structuredClone(stream.layoutEditing?.[id]?.conversation ?? []);
    }

    async saveLayoutConversation(id: string, conversation: { role: 'user' | 'assistant' | 'system', text: string }[]): Promise<void> { return this.mutate(() => this.saveLayoutConversationUnlocked(id, conversation), 'save-conversation'); }

    private async saveLayoutConversationUnlocked(id: string, conversation: { role: 'user' | 'assistant' | 'system', text: string }[]): Promise<void> {
        if (!Array.isArray(conversation) || conversation.some(message => !message || !['user', 'assistant', 'system'].includes(message.role) || typeof message.text !== 'string')) throw new Error('Invalid conversation');
        const stream = await this.loadStream();
        if (!stream.layouts[id] || stream.layouts[id].readonly) throw new Error('Layout is missing or read-only');
        stream.layoutEditing ??= {};
        const editing = stream.layoutEditing[id] ??= { undo: [], redo: [] };
        editing.conversation = structuredClone(conversation);
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }

    private editableSnapshot(layout: StreamSavedLayout): Partial<StreamSavedLayout> {
        const { name, description, layoutSpecification, author, roles, dependencies, formulaJavaScript, htmlTemplate, cssTemplate, scannerWorkflow, images, resizeMode, purpose } = layout;
        return structuredClone({ name, description, layoutSpecification, author, roles, dependencies, formulaJavaScript, htmlTemplate, cssTemplate, scannerWorkflow, images, resizeMode: resizeMode ?? 'scale', purpose: purpose ?? 'normal' });
    }

    private restoreSnapshot(layout: StreamSavedLayout, snapshot: Partial<StreamSavedLayout>): void {
        const keys = ['name', 'description', 'layoutSpecification', 'author', 'roles', 'dependencies', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'scannerWorkflow', 'images', 'resizeMode', 'purpose'] as const;
        for (const key of keys) {
            if ((key === 'author' || key === 'resizeMode') && !Object.prototype.hasOwnProperty.call(snapshot, key)) continue;
            (layout as any)[key] = structuredClone(snapshot[key]);
        }
    }

    async applyLayoutResult(id: string, changes: Partial<StreamSavedLayout>, current: () => boolean = () => true, message?: string, expected?: StreamSavedLayout): Promise<void> { return this.mutate(() => this.applyLayoutResultUnlocked(id, changes, current, message, expected), 'apply-layout'); }

    async applyLayoutSettings(id: string, changes: Partial<StreamSavedLayout>, rawValue?: string): Promise<void> {
        return this.mutate(async () => {
            const keys = changes && typeof changes === 'object' && !Array.isArray(changes) ? Object.keys(changes) : [];
            if (keys.length !== 1 || !['name', 'description', 'purpose', 'roles', 'dependencies', 'resizeMode'].includes(keys[0])) throw new Error('Invalid layout setting.');
            const stream = await this.loadStream();
            if (!stream.layouts[id] || stream.layouts[id].readonly) throw new Error('Layout is missing or read-only');
            if (keys[0] === 'name' && (typeof changes.name !== 'string' || !changes.name.trim())) throw new Error('Name cannot be empty.');
            if (keys[0] === 'description' && typeof changes.description !== 'string') throw new Error('Invalid description');
            if (keys[0] === 'description' && (stream.layouts[id].description ?? '').replace(/\r\n?/g, '\n') === changes.description) return;
            if (keys[0] === 'roles' && (!Array.isArray(changes.roles) || changes.roles.some(value => typeof value !== 'string'))) throw new Error('Invalid roles');
            if (keys[0] === 'dependencies') {
                if (!Array.isArray(changes.dependencies) || changes.dependencies.some(value => typeof value !== 'string')) throw new Error('Invalid dependencies');
            }
            if ((keys[0] === 'roles' || keys[0] === 'dependencies') && typeof rawValue === 'string' && (stream.layouts[id][keys[0]] ?? []).join(', ') === rawValue) return;
            if (keys[0] === 'dependencies') {
                const known = new Set((stream.modules ?? []).map(module => module.id));
                const missing = changes.dependencies!.filter(id => !known.has(id));
                if (missing.length) throw new Error(`Unknown shared module: ${missing.join(', ')}`);
            }
            await this.applyLayoutResultUnlocked(id, changes, () => true, keys[0] === 'name' ? 'Rename layout' : 'Update layout settings');
        }, 'apply-layout-settings');
    }

    private async applyLayoutResultUnlocked(id: string, changes: Partial<StreamSavedLayout>, current: () => boolean, message?: string, expected?: StreamSavedLayout): Promise<void> {
        const stream = await this.loadStream();
        const layout = stream.layouts[id];
        if (!layout || layout.readonly) throw new Error('Layout is missing or read-only');
        if (expected && JSON.stringify(layout) !== JSON.stringify(expected)) throw new Error('The layout changed during the request. Please retry.');
        if (message !== undefined && (typeof message !== 'string' || !message.trim() || message.length > 100 || /[\r\n]/.test(message))) throw new Error('Invalid change message');
        if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('Invalid layout result');
        const textFields = ['name', 'description', 'layoutSpecification', 'author', 'formulaJavaScript', 'htmlTemplate', 'cssTemplate', 'scannerWorkflow'];
        const listFields = ['roles', 'dependencies'];
        for (const [key, value] of Object.entries(changes)) {
            if (textFields.includes(key)) {
                if ((key === 'author' && typeof value !== 'string') || (value !== undefined && typeof value !== 'string')) throw new Error(`Invalid ${key}`);
            } else if (listFields.includes(key)) {
                if (value !== undefined && (!Array.isArray(value) || value.some(item => typeof item !== 'string'))) throw new Error(`Invalid ${key}`);
            } else if (key === 'resizeMode') {
                if (value !== 'scale' && value !== 'reflow') throw new Error('Invalid resize mode');
            } else if (key === 'purpose') {
                if (typeof value !== 'string' || !['normal', 'chooser', 'customization-chat', 'layout-definition'].includes(value)) throw new Error('Invalid layout purpose');
            } else if (key === 'images') {
                if (value !== undefined && (!Array.isArray(value) || value.some(item => !item || typeof item.id !== 'number' || typeof item.name !== 'string' || typeof item.value !== 'string' || (item.description !== undefined && typeof item.description !== 'string')))) throw new Error(`Invalid ${key}`);
            } else throw new Error(`Cannot change ${key} as part of a layout result`);
        }
        if (changes.htmlTemplate !== undefined) { getUsedVariablesInTemplate(changes.htmlTemplate); validateNoAutoplay(changes.htmlTemplate); }
        if (changes.cssTemplate !== undefined) { getUsedVariablesInTemplate(changes.cssTemplate); validateCss(changes.cssTemplate); }
        if (changes.formulaJavaScript !== undefined) validateFormulaJavaScript(changes.formulaJavaScript);
        if (changes.scannerWorkflow !== undefined) validateFormulaJavaScript(changes.scannerWorkflow);
        const before = this.editableSnapshot(layout);
        const next = { ...layout };
        const allowed = this.editableSnapshot(changes as StreamSavedLayout);
        for (const key of Object.keys(changes)) {
            if (Object.prototype.hasOwnProperty.call(allowed, key)) (next as any)[key] = (allowed as any)[key];
        }
        if (JSON.stringify(before) === JSON.stringify(this.editableSnapshot(next))) return;
        stream.layoutEditing ??= {};
        const history = stream.layoutEditing[id] ??= { undo: [], redo: [] };
        history.undoMessages ??= Array(history.undo.length).fill(undefined);
        history.undoMessages.push(history.currentMessage);
        history.redoMessages = [];
        history.currentMessage = message;
        history.undo.push(before);
        history.redo = [];
        next.lastModified = Date.now();
        stream.layouts[id] = next;
        if (!current()) throw new Error('Layout work was interrupted');
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }

    private async moveLayoutHistory(id: string, direction: 'undo' | 'redo', current: () => boolean): Promise<void> { return this.mutate(() => this.moveLayoutHistoryUnlocked(id, direction, current), 'layout-history'); }

    private async moveLayoutHistoryUnlocked(id: string, direction: 'undo' | 'redo', current: () => boolean): Promise<void> {
        const stream = await this.loadStream();
        const layout = stream.layouts[id];
        if (!layout || layout.readonly) throw new Error('Layout is missing or read-only');
        const history = stream.layoutEditing?.[id];
        const snapshot = history?.[direction].pop();
        if (!snapshot || !history) throw new Error(`Nothing to ${direction}`);
        history.undoMessages ??= Array(history.undo.length + (direction === 'undo' ? 1 : 0)).fill(undefined);
        history.redoMessages ??= Array(history.redo.length + (direction === 'redo' ? 1 : 0)).fill(undefined);
        const fromMessages = direction === 'undo' ? history.undoMessages : history.redoMessages;
        const toMessages = direction === 'undo' ? history.redoMessages : history.undoMessages;
        toMessages.push(history.currentMessage);
        history.currentMessage = fromMessages.pop();
        history[direction === 'undo' ? 'redo' : 'undo'].push(this.editableSnapshot(layout));
        this.restoreSnapshot(layout, snapshot);
        layout.lastModified = Date.now();
        if (!current()) throw new Error('Layout work was interrupted');
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }

    async undoLayout(id: string, current: () => boolean = () => true): Promise<void> { await this.moveLayoutHistory(id, 'undo', current); }
    async redoLayout(id: string, current: () => boolean = () => true): Promise<void> { await this.moveLayoutHistory(id, 'redo', current); }

    async saveOverlay(id: string, overlay: import('../../chrome-extension/src/stream/data').OverlayInstance): Promise<void> {
        return this.mutate(async step => {
            let confirmed = false;
            if (this.catalogCheck) try { confirmed = await step('catalog-check', () => this.catalogCheck!(overlay.definitionId)) === true; } catch { /* Use the authoritative storage read. */ }
            if (!confirmed && !this.clientLayoutNavigation.some(layout => layout.id === overlay.definitionId)) {
                const stored = await step('catalog-read', () => this.area.get(STORAGE_VIEW_STREAM)) as StreamStateIn | undefined;
                const stream = stored?.definitionVersion === 2 && stored.layouts?.[overlay.definitionId] ? stored : await step('catalog-load', () => this.loadStream());
                if (!stream.layouts[overlay.definitionId]) throw new Error('Overlay definition is unavailable');
            }
            await step('overlay-write', () => this.area.set(`overlay-instance:${id}`, overlay));
        }, 'overlay-save');
    }

    async loadOverlay(id: string): Promise<import('../../chrome-extension/src/stream/data').OverlayInstance | undefined> {
        const overlay = await this.area.get(`overlay-instance:${id}`);
        return overlay ? { ...overlay, definitionId: migrateInventoryChangeId(overlay.definitionId) } : overlay;
    }

    async saveLayout(layoutId: string, layout: StreamSavedLayout): Promise<void> { return this.mutate(() => this.saveLayoutUnlocked(layoutId, layout), 'save-layout'); }

    private async saveLayoutUnlocked(layoutId: string, layout: StreamSavedLayout): Promise<void> {
        const stream = await this.loadStream();
        if (!stream.layouts[layoutId]) return;
        const copy = definitionOnly(structuredClone(layout));
        removeLegacyLayoutSpecifications({ layouts: { [layoutId]: copy } });
        stream.layouts[layoutId] = copy;
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }
}

export { StandaloneStreamStorage };
