import { describe, expect, it } from 'bun:test';
import { CrafterRecipeQueue, mergeCrafterBlueprintEdits, selectMissingCrafterRecipes, storeCrafterRecipe } from '../../chrome-extension/src/stream/crafterStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { layoutSettingChange } from './layoutManagementActions';
import { StreamDataBuilder } from '../../chrome-extension/src/background/client/streamDataBuilder';
import { LEGACY_TRADER_FORMULA_SOURCE } from '../../chrome-extension/src/stream/defaultTraderInventoryModule';
import { STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';
import { DESIGN_LAYOUT_ID, buildMenuData } from './menuLayout';
import { LEGACY_VARIABLES_TEMPLATE } from '../../chrome-extension/src/stream/data';
import { DEFINITION_LAYOUT_ID } from './editorOpen';
import legacyDefinitionTemplate from './legacyDefinitionTemplate.json';
import { LEGACY_STANDARD_CHOOSER_HTML, MENU_CSS_TEMPLATE, PREVIOUS_CHOOSER_CARD_CSS, PREVIOUS_STANDARD_CHOOSER_HTML, STANDARD_CHOOSER_CARD_CSS, STANDARD_CHOOSER_FORMULA, PREVIOUS_CHOOSER_FORMULA, STANDARD_CHOOSER_HTML } from '../../chrome-extension/src/stream/chooserTemplate';

function makeStorage() {
    const records = new Map<string, unknown>();
    return {
        get: async (name: string) => records.has(name) ? structuredClone(records.get(name)) : undefined,
        set: async (name: string, value: unknown) => { records.set(name, structuredClone(value)); },
        remove: async (name: string) => { records.delete(name); },
        clear: async () => { records.clear(); },
    };
}

it('limits concurrent recipe downloads and deduplicates names', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let active = 0, maximum = 0;
    const started: string[] = [], releases = new Map<string, () => void>();
    const queue = new CrafterRecipeQueue(async name => {
        started.push(name); maximum = Math.max(maximum, ++active);
        await new Promise<void>(resolve => releases.set(name, resolve));
        active--;
    });
    // ============================================================================
    // ACT
    // ============================================================================
    const requests = ['a', 'b', 'c', 'd', 'a'].map(name => queue.load(name));
    await Promise.resolve();
    const first = [...started];
    releases.get('a')!();
    while (!releases.has('d')) await new Promise(resolve => setTimeout(resolve, 0));
    for (const name of ['b', 'c', 'd']) releases.get(name)!();
    await Promise.all(requests);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first).toEqual(['a', 'b', 'c']);
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    expect(maximum).toBe(3);
});

it('cancels only unstarted recipes no longer needed by any list', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const started: string[] = [], releases = new Map<string, () => void>();
    const queue = new CrafterRecipeQueue(async name => {
        started.push(name);
        await new Promise<void>(resolve => releases.set(name, resolve));
    }, 1);
    // ============================================================================
    // ACT
    // ============================================================================
    queue.replace('first', ['a', 'b', 'c']);
    queue.replace('second', ['c']);
    await Promise.resolve();
    const before = queue.snapshot();
    queue.replace('first', []);
    releases.get('a')!();
    while (!releases.has('c')) await new Promise(resolve => setTimeout(resolve, 0));
    releases.get('c')!();
    while (Object.keys(queue.snapshot()).length) await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(before).toEqual({ a: 'loading', b: 'queued', c: 'queued' });
    expect(started).toEqual(['a', 'c']);
});

it('queues only distinct recipes that have no materials or recorded failure', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const blueprints = {
        custom: { user: { materials: [{ name: 'Ore', quantity: '1' }] } },
        loaded: { web: { blueprint: { data: { value: { materials: [{ name: 'Ore', quantity: 1 }] } } } } },
        failed: { web: { blueprint: { errors: [{ message: 'offline' }] } } },
        incomplete: { web: { blueprint: { data: { value: { materials: [] } } } } },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    const missing = selectMissingCrafterRecipes(blueprints, ['custom', 'loaded', 'failed', 'incomplete', 'new', 'new']);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(missing).toEqual(['incomplete', 'new']);
});

it('retains a failed queue state until an explicit retry succeeds', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let calls = 0;
    const queue = new CrafterRecipeQueue(async () => { if (++calls === 1) throw new Error('offline'); });
    // ============================================================================
    // ACT
    // ============================================================================
    queue.replace('list', ['A']);
    while (queue.snapshot().A !== 'failed') await new Promise(resolve => setTimeout(resolve, 0));
    queue.replace('list', ['A']);
    const beforeRetry = calls;
    await queue.load('A');
    await new Promise(resolve => setTimeout(resolve, 0));
    queue.replace('list', []);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeRetry).toBe(1);
    expect(calls).toBe(2);
    expect(queue.snapshot()).toEqual({});
});

it('clears a failed queue state when a valid recipe is saved elsewhere', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const queue = new CrafterRecipeQueue(async () => { throw new Error('offline'); });
    queue.replace('list', ['A']);
    while (queue.snapshot().A !== 'failed') await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ACT
    // ============================================================================
    queue.reconcile({ A: { user: { materials: [{ name: 'Ore', quantity: '1' }] } } });
    queue.replace('list', []);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(queue.snapshot()).toEqual({});
});

it('honors a manual load that joins an automatic request before it is skipped', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let release!: () => void, entered!: () => void, fetched = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const queue = new CrafterRecipeQueue(async (_name, isManual) => { entered(); await gate; if (isManual()) fetched++; });
    // ============================================================================
    // ACT
    // ============================================================================
    queue.replace('list', ['A']);
    await started;
    const manual = queue.load('A');
    release(); await manual;
    queue.replace('list', []);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(fetched).toBe(1);
});

it('merges view edits with recipes loaded by another process', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const before = { A: { user: { notes: 'old' } } };
    const edited = { A: { user: { notes: 'new' } } };
    const latest = { A: { user: { notes: 'old' }, web: { blueprint: { data: 'recipe' } } }, B: { web: { blueprint: { data: 'other' } } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const merged = mergeCrafterBlueprintEdits(before, edited, latest);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(merged).toEqual({ A: { user: { notes: 'new' }, web: { blueprint: { data: 'recipe' } } }, B: { web: { blueprint: { data: 'other' } } } });
});

it('applies intentional blueprint deletions without deleting concurrent recipes', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const before = { A: { user: { notes: 'remove' } }, B: { user: { notes: 'keep' } } };
    const edited = { B: { user: { notes: 'keep' } } };
    const latest = { ...before, C: { web: { blueprint: { data: 'new' } } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const merged = mergeCrafterBlueprintEdits(before, edited, latest);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(merged).toEqual({ B: before.B, C: latest.C });
});

it('stores a downloaded recipe without losing newer blueprint edits', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    await area.set('craft-blueprints', { Widget: { user: { materials: [{ name: 'Ore', quantity: '2' }] } }, Other: { user: { notes: 'keep' } } });
    const result = { data: { value: { item: { name: 'Widget' }, materials: [{ name: 'Ore', quantity: 1 }] } } };
    // ============================================================================
    // ACT
    // ============================================================================
    await storeCrafterRecipe(area, 'Widget', result);
    // ============================================================================
    // ASSERT
    // ============================================================================
    const saved = await area.get('craft-blueprints') as any;
    expect(saved.Widget.user.materials[0].quantity).toBe('2');
    expect(saved.Widget.web.blueprint.data.value.materials[0].quantity).toBe(1);
    expect(saved.Other.user.notes).toBe('keep');
});

describe('standalone stream storage', () => {
    it('uses bundled names and authors for built-ins while preserving copies', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area, false, 'Windows');
        const stream = await storage.loadStream();
        stream.layouts['entropiaflow.hunt'].name = 'Entropia Flow Hunting';
        stream.layouts['entropiaflow.hunt'].author = 'Old author';
        stream.layouts.copy = { ...stream.layouts['entropiaflow.hunt'], readonly: false, name: 'Entropia Flow Copy', author: 'Player' };
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = await storage.loadStream();
        const bundled = [...Object.entries(restored.layouts).filter(([id]) => id !== 'copy').map(([, layout]) => layout), ...storage.clientLayoutNavigation];
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const layout of bundled) {
            expect(layout.author).toBe('Entropia Flow');
            expect(layout.name).not.toMatch(/^Entropia Flow(?:\s|$)/i);
        }
        expect(restored.layouts.copy).toMatchObject({ name: 'Entropia Flow Copy', author: 'Player' });
    });
    it('updates the unmodified current chooser sizing without changing a copy', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const chooser = stream.layouts['entropiaflow.chooser'];
        const oldCss = MENU_CSS_TEMPLATE + '\n.menu-container { width: 100%; height: 100%; min-height: 0; max-height: none; }' + STANDARD_CHOOSER_CARD_CSS;
        chooser.cssTemplate = oldCss;
        stream.layouts.copy = { ...chooser, name: 'Copy' };
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.chooser'].cssTemplate).not.toBe(oldCss);
        expect(loaded.layouts.copy.cssTemplate).toBe(oldCss);
    });
    it('saves overlay state without rebuilding the layout catalog when the definition is already stored', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        await storage.loadStream();
        storage.loadStream = async () => { throw new Error('Catalog rebuild should not be needed'); };
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveOverlay('test-overlay', { definitionId: 'entropiaflow.hunt', state: { value: 'saved' }, backgroundType: 0 });
        const saved = await storage.loadOverlay('test-overlay');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved?.state).toEqual({ value: 'saved' });
    });
    it('uses a confirmed current catalog check and falls back when it is unavailable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        await storage.loadStream();
        const get = area.get.bind(area);
        let reads = 0, checks = 0, available = true;
        area.get = async key => { if (key === STORAGE_VIEW_STREAM) reads++; return get(key); };
        storage.setCatalogCheck(async id => { checks++; return available && id === 'entropiaflow.hunt' ? true : undefined; });
        const overlay = { definitionId: 'entropiaflow.hunt', state: { value: 'saved' }, backgroundType: 0 };
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveOverlay('first', overlay);
        const readsAfterConfirmedCheck = reads;
        available = false;
        await storage.saveOverlay('second', overlay);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readsAfterConfirmedCheck).toBe(0);
        expect(reads).toBe(1);
        expect(checks).toBe(2);
        expect(await storage.loadOverlay('second')).toEqual(overlay);
    });
    it('does not save an overlay whose custom definition was removed', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        stream.layouts.custom = { ...stream.layouts['entropiaflow.hunt'], name: 'custom' };
        await area.set(STORAGE_VIEW_STREAM, stream);
        storage.setCatalogCheck(async () => false);
        delete stream.layouts.custom;
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const save = storage.saveOverlay('orphan', { definitionId: 'custom', state: {}, backgroundType: 0 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(save).rejects.toThrow('Overlay definition is unavailable');
        expect(await storage.loadOverlay('orphan')).toBeUndefined();
    });
    it('updates the previous unmodified chooser role styling and preserves copies', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const chooser = stream.layouts['entropiaflow.chooser'];
        chooser.htmlTemplate = PREVIOUS_STANDARD_CHOOSER_HTML;
        chooser.cssTemplate = MENU_CSS_TEMPLATE + '\n.menu-container { width: 100%; height: 100%; min-height: 0; max-height: none; }' + PREVIOUS_CHOOSER_CARD_CSS;
        stream.layouts.copy = { ...chooser, name: 'Copy' };
        await area.set(STORAGE_VIEW_STREAM, stream);

        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.chooser'].htmlTemplate).toBe(STANDARD_CHOOSER_HTML);
        expect(loaded.layouts['entropiaflow.chooser'].htmlTemplate).toContain('aria-pressed="{{active}}"');
        expect(loaded.layouts['entropiaflow.chooser'].cssTemplate).toContain('.chooser-cards .role-tab:hover { border-color:');
        expect(loaded.layouts.copy.htmlTemplate).toBe(PREVIOUS_STANDARD_CHOOSER_HTML);
    });
    it('updates the untouched standard chooser while preserving custom layouts and state', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const chooser = stream.layouts['entropiaflow.chooser'];
        chooser.htmlTemplate = LEGACY_STANDARD_CHOOSER_HTML;
        chooser.cssTemplate = MENU_CSS_TEMPLATE + '\n.menu-container { width: 100%; height: 100%; min-height: 0; max-height: none; }';
        stream.layouts.copy = { ...chooser, name: 'Copy' };
        stream.layouts.custom = { ...chooser, name: 'Custom', htmlTemplate: 'custom content' };
        await area.set(STORAGE_VIEW_STREAM, stream);

        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        const persisted = await area.get(STORAGE_VIEW_STREAM);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.chooser'].htmlTemplate).toBe(STANDARD_CHOOSER_HTML);
        expect(persisted.layouts['entropiaflow.chooser'].htmlTemplate).toBe(STANDARD_CHOOSER_HTML);
        expect(loaded.layouts.copy.htmlTemplate).toBe(LEGACY_STANDARD_CHOOSER_HTML);
        expect(loaded.layouts.custom.htmlTemplate).toBe('custom content');
        expect(STANDARD_CHOOSER_HTML).toContain('class="menu-grid"');
        expect(STANDARD_CHOOSER_HTML).toContain('class="menu-item-author"');
        expect(STANDARD_CHOOSER_HTML).toContain('data-stream-action="layout-favorite"');
        expect(STANDARD_CHOOSER_HTML).toContain('class="chooser-card-description"');
    });
    it('does not replace an edited standard chooser', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const chooser = stream.layouts['entropiaflow.chooser'];
        chooser.htmlTemplate = LEGACY_STANDARD_CHOOSER_HTML;
        chooser.cssTemplate = 'personal styling';
        await area.set(STORAGE_VIEW_STREAM, stream);

        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.chooser'].htmlTemplate).toBe(LEGACY_STANDARD_CHOOSER_HTML);
        expect(loaded.layouts['entropiaflow.chooser'].cssTemplate).toBe('personal styling');
    });
    it('records root ancestry in development and release clones and excludes it from exports', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const dev = new StandaloneStreamStorage(area, true);
        const release = new StandaloneStreamStorage(area, false);
        // ============================================================================
        // ACT
        // ============================================================================
        await dev.cloneLayout('entropiaflow.hunt', 'first', 'First', '', 1);
        await dev.cloneLayout('first', 'second', 'Second', '', 2);
        await release.cloneLayout('second', 'release-copy', 'Release', '', 3);
        const loaded = await new StandaloneStreamStorage(area, true).loadStream();
        const exported = JSON.parse(await dev.exportLayout('second'));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts.first.clonedFrom).toBe('entropiaflow.hunt');
        expect(loaded.layouts.second.clonedFrom).toBe('entropiaflow.hunt');
        expect(loaded.layouts['release-copy'].clonedFrom).toBe('entropiaflow.hunt');
        expect(exported.clonedFrom).toBeUndefined();
    });
    it('repairs missing built-in purposes without replacing content or overriding explicit choices', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        for (const id of ['entropiaflow.chooser', DEFINITION_LAYOUT_ID, 'entropiaflow.layout-conversation']) delete stream.layouts[id].purpose;
        stream.layouts['entropiaflow.chooser'].htmlTemplate = 'custom chooser';
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        const persisted = await area.get(STORAGE_VIEW_STREAM);
        await storage.applyLayoutResult('entropiaflow.chooser', { purpose: 'normal' });
        const changed = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.chooser'].purpose).toBe('chooser');
        expect(loaded.layouts[DEFINITION_LAYOUT_ID].purpose).toBe('layout-definition');
        expect(loaded.layouts['entropiaflow.layout-conversation'].purpose).toBe('customization-chat');
        expect(persisted.layouts['entropiaflow.chooser'].purpose).toBe('chooser');
        expect(loaded.layouts['entropiaflow.chooser'].htmlTemplate).toBe('custom chooser');
        expect(changed.layouts['entropiaflow.chooser'].purpose).toBe('normal');
    });
    it('persists an explicit purpose through cloning and export', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        await storage.cloneLayout('entropiaflow.chooser', 'copy', 'Copy', 'Player', 1);
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.applyLayoutResult('copy', { purpose: 'customization-chat' });
        const saved = (await storage.loadStream()).layouts.copy;
        const exported = JSON.parse(await storage.exportLayout('copy'));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.purpose).toBe('customization-chat');
        expect(exported.purpose).toBe('customization-chat');
        await expect(storage.applyLayoutResult('copy', { purpose: 'invalid' as any })).rejects.toThrow('Invalid layout purpose');
    });
    it('respects chooser deletion and restoration', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const migrated = await storage.loadStream();
        await storage.saveOverlay('chooser-overlay', { definitionId: 'entropiaflow.chooser', state: { kept: 'yes' }, backgroundType: 1 });
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.deleteLayout('entropiaflow.chooser');
        const trashed = await storage.loadStream();
        await storage.restoreLayout('entropiaflow.chooser');
        const restored = await storage.loadStream();
        await storage.deleteLayout('entropiaflow.chooser');
        await storage.permanentlyDeleteLayout('entropiaflow.chooser');
        const deleted = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(migrated.layouts['entropiaflow.chooser'].readonly).toBe(false);
        expect(migrated.layouts['entropiaflow.chooser'].htmlTemplate).toContain('data-stream-action="layout-select"');
        expect((await storage.loadOverlay('chooser-overlay'))?.state).toEqual({ kept: 'yes' });
        expect(trashed.layouts['entropiaflow.chooser']).toBeUndefined();
        expect(restored.layouts['entropiaflow.chooser']).toBeDefined();
        expect(deleted.layouts['entropiaflow.chooser']).toBeUndefined();
        expect(deleted.trashLayouts['entropiaflow.chooser']).toBeUndefined();
    });
    it('upgrades the unedited saved Trader formula through the standalone builder load path', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const state = await storage.loadStream();
        state.modules!.find(module => module.id === 'traderInventory')!.source = LEGACY_TRADER_FORMULA_SOURCE;
        await area.set(STORAGE_VIEW_STREAM, state);
        const builder = new StreamDataBuilder(storage);
        builder.addBuilder({ getName: () => 'inventory', getVariables: async () => [{ name: 'inventoryHistory', value: [{ itemlist: [{ n: 'Ore', q: '1', v: '1', c: 'CARRIED' }] }] as any }] });
        // ============================================================================
        // ACT
        // ============================================================================
        await builder.updateState('stream');
        const result = await builder.getVariablesAndData();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((result.renderData.commonData.traderInventory as any).owned[0].hidden).toEqual({ name: false, container: false, value: false, any: false });
        expect((await storage.loadStream()).modules!.find(module => module.id === 'traderInventory')!.source).toBe(LEGACY_TRADER_FORMULA_SOURCE);
    });
    it.each(['Windows', 'Darwin'])('exposes client scanners to the standard and cloned chooser on %s', async platform => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area, false, platform);
        const stream = await storage.loadStream();
        const chooser = stream.layouts['entropiaflow.chooser'];
        chooser.state = { ...chooser.state, activeOverlayRole: 'tools' };
        stream.layouts.copy = { ...structuredClone(chooser), name: 'My chooser' };
        await area.set(STORAGE_VIEW_STREAM, stream);
        const builder = new StreamDataBuilder(storage);
        await builder.updateState('stream');
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await builder.getVariablesAndData();
        const navigation = result.renderData.commonData.layoutNavigation as any;
        const standard = (result.renderData.layoutData['entropiaflow.chooser'] as any).chooserData;
        const copy = (result.renderData.layoutData.copy as any).chooserData;
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const id of ['entropiaflow.client.ocr', 'entropiaflow.client.skill-scanner']) {
            expect(navigation.layouts.filter((layout: any) => layout.id === id)).toHaveLength(1);
            expect(standard.rows.some((row: any) => row.id === id)).toBe(true);
            expect(copy.rows.some((row: any) => row.id === id)).toBe(true);
            const saved = (await storage.loadStream()).layouts[id];
            if (id === 'entropiaflow.client.skill-scanner') {
                expect(saved.readonly).toBe(true);
                expect(saved.scannerWorkflow).toContain("function gridMachine");
                expect(saved.scannerWorkflow).not.toContain("action: 'findGrid'");
            } else expect(saved).toBeUndefined();
        }
    });
    it('adds Skill Scanner to existing Mac installations', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area, false, 'Darwin');
        const stream = await storage.loadStream();
        delete stream.layouts['entropiaflow.client.skill-scanner'];
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored.layouts['entropiaflow.client.skill-scanner'].scannerWorkflow).toContain('function gridMachine');
    });
    it.each(['Windows', 'Darwin'])('makes Mining available to existing and cloned choosers on %s', async platform => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area, false, platform);
        const stream = await storage.loadStream();
        const chooser = stream.layouts['entropiaflow.chooser'];
        const previousFormula = PREVIOUS_CHOOSER_FORMULA.replace("miner:'⛏️ Miner', ", '');
        chooser.formulaJavaScript = previousFormula;
        stream.layouts.copy = { ...structuredClone(chooser), name: 'My chooser' };
        await area.set(STORAGE_VIEW_STREAM, stream);
        const builder = new StreamDataBuilder(storage);
        await builder.updateState('stream');
        await builder.registerOverlay('standard-miner', 'entropiaflow.chooser', { activeOverlayRole: 'miner' });
        await builder.registerOverlay('custom-miner', 'copy', { activeOverlayRole: 'miner' });
        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        const result = await builder.getVariablesAndData();
        const navigation = result.renderData.commonData.layoutNavigation as any;
        const standard = (result.renderData.layoutData['overlay:standard-miner'] as any).chooserData;
        const custom = (result.renderData.layoutData['overlay:custom-miner'] as any).chooserData;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.chooser'].formulaJavaScript).toBe(STANDARD_CHOOSER_FORMULA);
        expect(loaded.layouts.copy.formulaJavaScript).toBe(previousFormula);
        expect(navigation.roles.filter((role: string) => role === 'miner')).toHaveLength(1);
        expect(standard.roles.find((role: any) => role.id === 'miner')).toMatchObject({ label: '⛏️ Miner', active: true });
        expect(standard.rows.map((row: any) => row.id)).toContain('entropiaflow.client.mining');
        expect(custom.rows.map((row: any) => row.id)).toContain('entropiaflow.client.mining');
    });
    it('clones the scanner workflow as an editable layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage(), false, 'Windows');
        const original = (await storage.loadStream()).layouts['entropiaflow.client.skill-scanner'];
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.cloneLayout('entropiaflow.client.skill-scanner', 'custom-scanner', 'My scanner', 'Player', 1);
        const copy = (await storage.loadStream()).layouts['custom-scanner'];
        await storage.applyLayoutResult('custom-scanner', { scannerWorkflow: 'return { done: true, result: [] };' });
        const changed = (await storage.loadStream()).layouts['custom-scanner'];
        const exported = await storage.exportLayout('entropiaflow.client.skill-scanner');
        await storage.importLayout('imported-scanner', exported);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(copy.readonly).toBe(false);
        expect(copy.scannerWorkflow).toBe(original.scannerWorkflow);
        expect(changed.scannerWorkflow).toBe('return { done: true, result: [] };');
        expect((await storage.loadStream()).layouts['entropiaflow.client.skill-scanner'].scannerWorkflow).toBe(original.scannerWorkflow);
        expect((await storage.loadStream()).layouts['imported-scanner'].scannerWorkflow).toBe(original.scannerWorkflow);
        expect(copy.author).toBe('Player');
    });
    it('restores the skill scanner overlay background after a stream restart', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage(), layoutId = 'entropiaflow.client.skill-scanner', overlayId = 'scanner-overlay';
        const first = new StreamDataBuilder(new StandaloneStreamStorage(area, false, 'Windows'));
        await first.updateState('stream');
        await first.registerOverlay(overlayId, layoutId);
        await first.setOverlayBackground(overlayId, 6);
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = new StreamDataBuilder(new StandaloneStreamStorage(area, false, 'Windows'));
        await restored.updateState('stream');
        await restored.registerOverlay(overlayId, layoutId);
        const state = await restored.getVariablesAndData();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((state.renderData.layoutData[`overlay:${overlayId}`] as any).__backgroundType).toBe(6);
    });

    it('exposes both scanners and Miner layouts on macOS', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage(), false, 'Darwin');
        // ============================================================================
        // ACT
        // ============================================================================
        const ids = storage.clientLayoutNavigation.map(layout => layout.id);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ids).toEqual(['entropiaflow.client.mining', 'entropiaflow.client.mining-resources', 'entropiaflow.client.ocr', 'entropiaflow.client.skill-scanner']);
        expect(storage.clientLayoutNavigation.find(layout => layout.id === 'entropiaflow.client.mining')?.name).toBe('Mining Map');
    });
    it('updates the saved read-only Variables layout to its bundled reflow mode', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        stream.layouts['entropiaflow.variables'].resizeMode = 'scale';
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const updated = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(updated.layouts['entropiaflow.variables'].resizeMode).toBe('reflow');
    });
    it('upgrades unmodified legacy copies without changing edited copies', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const old = { ...stream.layouts[DEFINITION_LAYOUT_ID], ...legacyDefinitionTemplate, readonly: false, formulaJavaScript: undefined, builtinDataSources: undefined };
        stream.layouts.old = { ...old, name: 'Old' };
        stream.layouts.edited = { ...old, name: 'Edited', cssTemplate: old.cssTemplate + '\n/* my changes */' };
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts.old.builtinDataSources).toBeUndefined();
        expect(loaded.layouts.old.formulaJavaScript).toContain('sections');
        expect(loaded.layouts.edited.cssTemplate).toBe(old.cssTemplate + '\n/* my changes */');
        expect(loaded.layouts.edited.formulaJavaScript).toBeUndefined();
    });
    it('uses ordinary catalog variables for an existing read-only Definition', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        delete stream.layouts[DEFINITION_LAYOUT_ID].builtinDataSources;
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored.layouts[DEFINITION_LAYOUT_ID].builtinDataSources).toBeUndefined();
    });
    it('uses the current copy control for the read-only Definition without overwriting an edited copy', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const layout = stream.layouts[DEFINITION_LAYOUT_ID];
        const current = layout.htmlTemplate!;
        const previous = current.replace(' data-action-unit="{{#copyCompressed}}gzip{{/copyCompressed}}"', '');
        layout.htmlTemplate = previous;
        stream.layouts.edited = { ...layout, htmlTemplate: previous + '<!-- edited -->' };
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored.layouts[DEFINITION_LAYOUT_ID].htmlTemplate).toBe(current);
        expect(restored.layouts.edited.htmlTemplate).toBe(previous + '<!-- edited -->');
    });
    it('loads old frame-only Definition copies using the ordinary layout content', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        stream.layouts.copy = { ...stream.layouts[DEFINITION_LAYOUT_ID], name: 'Copy', readonly: false,
            htmlTemplate: '<div data-definition-layout class="definition-layout"><div data-definition-frame></div></div>',
            cssTemplate: '.definition-layout,[data-definition-frame]{width:100%;height:100%;min-width:350px;min-height:300px} [data-definition-frame] iframe{width:100%;height:100%;border:0;display:block}', formulaJavaScript: undefined };
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const copy = (await storage.loadStream()).layouts.copy;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(copy.name).toBe('Copy');
        expect(copy.readonly).toBe(false);
        expect(copy.htmlTemplate).toContain('data-state-input="layoutSnapshotIds"');
        expect(copy.builtinDataSources).toBeUndefined();
        expect(copy.htmlTemplate).not.toContain('data-definition-frame');
    });
    it('installs Layout Definition in the chooser for new and existing streams', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const original = await storage.loadStream();
        const initial = original.layouts[DEFINITION_LAYOUT_ID];
        delete original.layouts[DEFINITION_LAYOUT_ID];
        await area.set(STORAGE_VIEW_STREAM, original);
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = await storage.loadStream();
        await storage.cloneLayout(DEFINITION_LAYOUT_ID, 'definition-clone', 'Definition copy', '', 1);
        const clone = (await storage.loadStream()).layouts['definition-clone'];
        const chooser = buildMenuData({ activeRole: 'all', searchQuery: 'Layout Definition' }, { layouts: restored.layouts }, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial?.readonly).toBe(true);
        expect(restored.layouts[DEFINITION_LAYOUT_ID]?.resizeMode).toBe('reflow');
        expect(chooser.layouts).toHaveLength(1);
        expect(chooser.layouts[0]).toMatchObject({ id: DEFINITION_LAYOUT_ID, name: 'Layout Definition', author: 'Entropia Flow' });
        expect(clone.formulaJavaScript).toBe(restored.layouts[DEFINITION_LAYOUT_ID].formulaJavaScript);
        expect(clone.builtinDataSources).toBeUndefined();
    });
    it('installs the Trader module once and preserves its later deletion', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const prior = await storage.loadStream();
        delete prior.traderModuleInitialized;
        prior.modules = prior.modules!.filter(module => module.id !== 'traderInventory');
        await area.set(STORAGE_VIEW_STREAM, prior);
        // ============================================================================
        // ACT
        // ============================================================================
        const migrated = await storage.loadStream();
        const installed = migrated.modules!.some(module => module.id === 'traderInventory');
        migrated.modules = migrated.modules!.filter(module => module.id !== 'traderInventory');
        await area.set(STORAGE_VIEW_STREAM, migrated);
        const reloaded = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(installed).toBe(true);
        expect(reloaded.modules!.some(module => module.id === 'traderInventory')).toBe(false);
    });
    it('preserves default modules deleted before the first reload', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage(); const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const removed = ['accountStatus', 'currentInventory', 'inventorySettings', 'gameLogEvents', 'gameLogStats', 'gameLogSummary', 'layoutNavigation', 'overlayAppearance', 'layoutVersions', 'hunterItems', 'variablesCatalog', 'crafterStatus'];
        stream.modules = stream.modules!.filter(module => !removed.includes(module.id));
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const reloaded = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(reloaded.modules!.map(module => module.id)).toEqual(['inventoryChanges', 'traderInventory']);
    });
    it('renames and places the existing comparison layout in Design', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage(); const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const comparison = stream.layouts['entropiaflow.layout-diff'];
        comparison.name = 'Layout diff'; comparison.roles = [];
        comparison.htmlTemplate = comparison.htmlTemplate!.replace('Layout Comparer:', 'Layout diff:');
        stream.layouts.copy = { ...comparison, name: 'My comparison', readonly: false };
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        const menu = (role: string) => buildMenuData({ activeRole: role, searchQuery: '' }, { layouts: loaded.layouts }, true).layouts;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.layout-diff'].name).toBe('Layout Comparer');
        expect(loaded.layouts['entropiaflow.layout-diff'].htmlTemplate).toContain('Layout Comparer:');
        expect(menu('design').map(item => item.id)).toContain('entropiaflow.layout-diff');
        expect(menu('tools').map(item => item.id)).not.toContain('entropiaflow.layout-diff');
        expect(loaded.layouts.copy.name).toBe('My comparison');
    });
    it('upgrades the untouched comparison template while preserving an edited one', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage(); const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const comparison = stream.layouts['entropiaflow.layout-diff'];
        comparison.htmlTemplate = comparison.htmlTemplate!.replace(/layoutVersions\./g, 'layoutVersionData.');
        comparison.dependencies = [];
        const oldTemplate = comparison.htmlTemplate;
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const upgraded = await storage.loadStream();
        upgraded.layouts['entropiaflow.layout-diff'].htmlTemplate = oldTemplate + '<!-- user edit -->';
        await area.set(STORAGE_VIEW_STREAM, upgraded);
        const retained = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(upgraded.layouts['entropiaflow.layout-diff'].dependencies).toContain('layoutVersions');
        expect(retained.layouts['entropiaflow.layout-diff'].htmlTemplate).toBe(oldTemplate + '<!-- user edit -->');
    });
    it('renames the built-in chat without renaming user copies or losing overlay state', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage(); const storage = new StandaloneStreamStorage(area);
        const stream = await storage.loadStream();
        const builtin = stream.layouts['entropiaflow.layout-conversation'];
        builtin.name = 'Layout Conversation';
        stream.layouts.copy = { ...builtin, name: 'My chat', readonly: false };
        stream.overlayInstances = { test: { definitionId: 'entropiaflow.layout-conversation', state: { conversationTarget: 'copy' }, backgroundType: 1 } } as any;
        await area.set(STORAGE_VIEW_STREAM, stream);
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.layouts['entropiaflow.layout-conversation'].name).toBe('Customization chat');
        expect(result.layouts.copy.name).toBe('My chat');
        expect((result.overlayInstances as any).test.state.conversationTarget).toBe('copy');
    });
    it('adds the conversation layout to existing streams without changing saved layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const saved = await storage.loadStream();
        delete saved.layouts['entropiaflow.layout-conversation'];
        saved.layouts['entropiaflow.hunt'].name = 'Saved hunting';
        await area.set(STORAGE_VIEW_STREAM, saved);
        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        const chooser = buildMenuData({ activeRole: 'all', searchQuery: 'customization' }, { layouts: loaded.layouts }, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.layout-conversation']).toMatchObject({ readonly: true, resizeMode: 'reflow' });
        expect(loaded.layouts['entropiaflow.hunt'].name).toBe('Hunting');
        expect(JSON.stringify(chooser)).toContain('entropiaflow.layout-conversation');
    });
    it('keeps the design systems layout editable and respects permanent deletion', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const initial = await storage.loadStream();
        initial.layouts['entropiaflow.hunt'].name = 'Saved hunting';
        await area.set(STORAGE_VIEW_STREAM, initial);
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = await storage.loadStream();
        await storage.cloneLayout(DESIGN_LAYOUT_ID, 'design-copy', 'Copy', '', 1);
        const clone = (await storage.loadStream()).layouts['design-copy'];
        const chooser = buildMenuData({ activeRole: 'all', searchQuery: 'design' }, { layouts: restored.layouts, favorites: { all: [DESIGN_LAYOUT_ID] } }, true);
        await storage.deleteLayout(DESIGN_LAYOUT_ID);
        await storage.permanentlyDeleteLayout(DESIGN_LAYOUT_ID);
        const afterDeletion = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored.layouts[DESIGN_LAYOUT_ID].readonly).toBe(false);
        expect(restored.layouts[DESIGN_LAYOUT_ID].resizeMode).toBe('reflow');
        expect(clone.readonly).toBe(false);
        expect(clone.htmlTemplate).toContain('data-stream-action="design-select"');
        expect(afterDeletion.layouts[DESIGN_LAYOUT_ID]).toBeUndefined();
        expect(restored.layouts['entropiaflow.hunt'].name).toBe('Hunting');
        expect(chooser.layouts).toHaveLength(1);
        expect(chooser.layouts[0]).toMatchObject({ id: DESIGN_LAYOUT_ID, author: 'Entropia Flow', isFav: true });
        expect(restored.layouts[DESIGN_LAYOUT_ID].cssTemplate).not.toContain('#entropia-flow-client-menu');
    });
    it('persists item favorites independently of layout favorites', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        await storage.saveFavorites({ trader: ['layout'] });
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveTraderFavorite('Ore', true);
        await storage.saveTraderFavorite('Oil', true);
        await storage.saveTraderFavorite('Ore', false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((await storage.loadTraderState()).favorites).toEqual(['Oil']);
        expect(await storage.loadFavorites()).toEqual({ trader: ['layout'] });
        await expect(storage.saveTraderFavorite('', true)).rejects.toThrow();
    });
    it('waits for an earlier Trader save before refreshing its state', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const set = area.set;
        let release!: () => void;
        let started!: () => void;
        const entered = new Promise<void>(resolve => { started = resolve; });
        const blocked = new Promise<void>(resolve => { release = resolve; });
        area.set = async (name, value) => { if (name === 'jotai-v1-inventory-hideCriteria') { started(); await blocked; } await set(name, value); };
        const storage = new StandaloneStreamStorage(area);
        // ============================================================================
        // ACT
        // ============================================================================
        const save = storage.saveTraderAction({ type: 'trader-hide-name', name: 'Ore', value: 'true' });
        await entered;
        let refreshed = false;
        const refresh = storage.saveTraderAction({ type: 'trader-refresh' }).then(() => { refreshed = true; });
        await Promise.resolve();
        const beforeSave = refreshed;
        release();
        await Promise.all([save, refresh]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeSave).toBe(false);
        expect(refreshed).toBe(true);
        expect((await storage.loadTraderState()).hidden.name).toContain('Ore');
    });
    it('persists Trader options, hidden criteria, reserve and notes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveTraderAction({ type: 'trader-option', name: 'reserve', value: 'true' });
        await storage.saveTraderAction({ type: 'trader-hide-name', name: 'Ore', value: 'true' });
        await storage.saveTraderAction({ type: 'trader-reserve', name: 'Ore', value: '3' });
        await storage.saveTraderAction({ type: 'trader-notes', name: 'Ore', value: 'Sell later' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((await storage.loadTraderState()).options.reserve).toBe(true);
        expect((await storage.loadTraderState()).hidden.name).toEqual(['Ore']);
        expect((await storage.loadItems()).map.Ore).toMatchObject({ reserveAmount: '3', notes: 'Sell later' });
        await expect(storage.saveTraderAction({ type: 'trader-reserve', name: 'Ore', value: '-3' })).rejects.toThrow();
    });
    it('persists a layout resize mode across cloning and export', async () => {
        // ARRANGE
        const storage = new StandaloneStreamStorage(makeStorage());
        await storage.loadStream();
        await storage.cloneLayout('entropiaflow.hunt', 'editable-mode', 'Editable', '', 1);
        // ACT
        await storage.applyLayoutResult('editable-mode', { resizeMode: 'reflow' });
        await storage.cloneLayout('editable-mode', 'mode-copy', 'Copy', '', 2);
        const copy = (await storage.loadStream()).layouts['mode-copy'];
        const exported = JSON.parse(await storage.exportLayout('mode-copy'));
        await storage.importLayout('mode-import', JSON.stringify({ ...exported, name: 'Imported mode' }));
        const imported = (await storage.loadStream()).layouts['mode-import'];
        // ASSERT
        expect(copy.resizeMode).toBe('reflow');
        expect(exported.resizeMode).toBe('reflow');
        expect(imported.resizeMode).toBe('reflow');
        await expect(storage.applyLayoutResult('editable-mode', { resizeMode: 'bad' } as any)).rejects.toThrow();
    });
    it('preserves stored line endings and history when an unchanged description is saved', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        await storage.loadStream();
        await storage.cloneLayout('entropiaflow.hunt', 'dialog-line-endings', 'Editable', 'Author', 1);
        const original = 'First line\r\nSecond line\r\n';
        await storage.applyLayoutResult('dialog-line-endings', { description:original });
        const before = await storage.loadStream();
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.applyLayoutSettings('dialog-line-endings', { description:'First line\nSecond line\n' });
        const after = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(after.layouts['dialog-line-endings']).toEqual(before.layouts['dialog-line-endings']);
        expect(after.layoutEditing?.['dialog-line-endings']).toEqual(before.layoutEditing?.['dialog-line-endings']);
    });
    it('preserves absent settings when their displayed defaults are saved unchanged', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        await storage.loadStream();
        await storage.cloneLayout('entropiaflow.hunt', 'dialog-defaults', 'Editable', 'Author', 1);
        const original = await storage.loadStream();
        delete original.layouts['dialog-defaults'].purpose;
        delete original.layouts['dialog-defaults'].resizeMode;
        await area.set(STORAGE_VIEW_STREAM, original);
        const before = await storage.loadStream();
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.applyLayoutSettings('dialog-defaults', { purpose:'normal' });
        await storage.applyLayoutSettings('dialog-defaults', { resizeMode:'scale' });
        const after = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(after.layouts['dialog-defaults']).toEqual(before.layouts['dialog-defaults']);
        expect(after.layoutEditing?.['dialog-defaults']).toEqual(before.layoutEditing?.['dialog-defaults']);
    });
    it('preserves unchanged list settings and their history even for legacy values', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        await storage.loadStream();
        await storage.cloneLayout('entropiaflow.hunt', 'dialog-legacy-lists', 'Editable', 'Author', 1);
        await storage.applyLayoutResult('dialog-legacy-lists', { roles:['hunter', 'hunter', ' trader '], dependencies:['missingModule'] });
        const before = await storage.loadStream();
        const roles = before.layouts['dialog-legacy-lists'].roles!.join(', ');
        const dependencies = before.layouts['dialog-legacy-lists'].dependencies!.join(', ');
        // ============================================================================
        // ACT
        // ============================================================================
        const save = storage.applyLayoutSettings.bind(storage) as any;
        const errors = [];
        for (const [field, value] of [['roles', roles], ['dependencies', dependencies]]) {
            try { await save('dialog-legacy-lists', layoutSettingChange(field, value), value); } catch (error) { errors.push(error); }
        }
        const after = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(errors).toEqual([]);
        expect(after.layouts['dialog-legacy-lists']).toEqual(before.layouts['dialog-legacy-lists']);
        expect(after.layoutEditing?.['dialog-legacy-lists']).toEqual(before.layoutEditing?.['dialog-legacy-lists']);
    });
    it('rejects missing dependency IDs without saving settings or undo history', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        await storage.loadStream();
        await storage.cloneLayout('entropiaflow.hunt', 'dialog-dependencies', 'Editable', 'Author', 1);
        await storage.saveModule('', { id:'dialogModule', name:'Dialog module', source:'var value = 1;', dependencies:[] });
        const before = await storage.loadStream();
        // ============================================================================
        // ACT
        // ============================================================================
        const invalid = await storage.applyLayoutSettings('dialog-dependencies', { dependencies:['dialogModule', 'missingModule'] }).catch(error => error);
        const invalidName = await storage.applyLayoutSettings('dialog-dependencies', { name:'  ' }).catch(error => error);
        const invalidAuthor = await storage.applyLayoutSettings('dialog-dependencies', { author:'Someone else' }).catch(error => error);
        const unchanged = await storage.loadStream();
        await storage.applyLayoutSettings('dialog-dependencies', { dependencies:['dialogModule'] });
        const valid = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(invalid.message).toContain('missingModule');
        expect(invalidName.message).toContain('Name cannot be empty');
        expect(invalidAuthor.message).toContain('Invalid layout setting');
        expect(unchanged.layouts['dialog-dependencies']).toEqual(before.layouts['dialog-dependencies']);
        expect(unchanged.layoutEditing?.['dialog-dependencies']).toEqual(before.layoutEditing?.['dialog-dependencies']);
        expect(valid.layouts['dialog-dependencies'].dependencies).toEqual(['dialogModule']);
    });
    it('persists dialog settings through the chat edit history and undoes them', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        await storage.loadStream();
        await storage.cloneLayout('entropiaflow.hunt', 'dialog-info', 'Before', 'Original author', 1);
        await storage.saveModule('', { id:'first', name:'First', source:'var a = 1;', dependencies:[] });
        await storage.saveModule('', { id:'second', name:'Second', source:'var b = 1;', dependencies:[] });
        const before = (await storage.loadStream()).layouts['dialog-info'];
        const inputs: Array<[string, string]> = [['name', 'After'], ['description', 'Details'], ['purpose', 'chooser'], ['roles', 'hunter, miner'], ['dependencies', 'first, second'], ['resizeMode', 'reflow']];
        // ============================================================================
        // ACT
        // ============================================================================
        for (const [field, value] of inputs) await storage.applyLayoutSettings('dialog-info', layoutSettingChange(field, value));
        const updated = (await storage.loadStream()).layouts['dialog-info'];
        for (const _input of inputs) await storage.undoLayout('dialog-info');
        const restored = (await storage.loadStream()).layouts['dialog-info'];
        const readonlyError = await storage.applyLayoutSettings('entropiaflow.hunt', layoutSettingChange('description', 'No')).catch(error => error);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(updated).toMatchObject({ name:'After', description:'Details', purpose:'chooser', roles:['hunter', 'miner'], dependencies:['first', 'second'], resizeMode:'reflow', author:'Original author' });
        expect(restored).toMatchObject({ name:before.name, description:before.description, purpose:before.purpose, roles:before.roles, dependencies:before.dependencies, resizeMode:before.resizeMode, author:before.author });
        expect(readonlyError.message).toContain('read-only');
    });
    it('applies and undoes editing-model changes to all layout information', async () => {
        // ARRANGE
        const storage = new StandaloneStreamStorage(makeStorage());
        await storage.loadStream();
        await storage.cloneLayout('entropiaflow.hunt', 'model-info', 'Editable', 'Before', 1);
        const before = (await storage.loadStream()).layouts['model-info'];
        const changes = { description: 'After', author: 'New author', roles: ['miner'], dependencies: ['other'], resizeMode: 'reflow' as const };
        // ACT
        await storage.applyLayoutResult('model-info', changes);
        const updated = (await storage.loadStream()).layouts['model-info'];
        await storage.undoLayout('model-info');
        const undone = (await storage.loadStream()).layouts['model-info'];
        // ASSERT
        expect(updated).toMatchObject(changes);
        expect(undone.author).toBe(before.author);
        expect(undone.roles).toEqual(before.roles);
        expect(undone.dependencies).toEqual(before.dependencies);
        expect(undone.resizeMode).toBe(before.resizeMode ?? 'scale');
    });
    it('creates and persists the shared default layouts on first load', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);

        // ============================================================================
        // ACT
        // ============================================================================
        const initial = await storage.loadStream();
        initial.layouts['entropiaflow.default'].name = 'Local edit';
        initial.layouts['entropiaflow.default'].description = '<h1>Goal</h1>';
        await storage.saveLayout('entropiaflow.default', initial.layouts['entropiaflow.default']);
        const reloaded = await new StandaloneStreamStorage(area).loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Object.keys(initial.layouts)).toHaveLength(26);
        expect(reloaded.layouts['entropiaflow.angler']).toBeDefined();
        expect(reloaded.layouts['entropiaflow.mining']).toBeDefined();
        expect(reloaded.layouts['entropiaflow.layout-diff']).toBeDefined();
        expect(reloaded.layouts['entropiaflow.layout-conversation']).toBeDefined();
        expect(reloaded.layouts['entropiaflow.received-damage']).toBeDefined();
        expect(reloaded.layouts['entropiaflow.default'].name).toBe('Default');
        expect(reloaded.layouts['entropiaflow.default'].description).toBe('<h1>Goal</h1>');
    });

    it('refreshes the read-only Mining definition without changing editable copies', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const state = await storage.loadStream();
        state.layouts['entropiaflow.mining'] = { ...state.layouts['entropiaflow.mining'], roles: ['hunter'], images: [], description: 'old', stared: true };
        state.layouts.copy = { ...state.layouts['entropiaflow.mining'], readonly: false, htmlTemplate: 'custom' };
        await area.set(STORAGE_VIEW_STREAM, state);
        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.mining']).toMatchObject({ roles: ['miner'], stared: true });
        expect(loaded.layouts['entropiaflow.mining'].images?.length).toBeGreaterThan(0);
        expect(loaded.layouts['entropiaflow.mining'].description).not.toBe('old');
        expect(loaded.layouts.copy.htmlTemplate).toBe('custom');
    });

    it('installs Angler for existing clients without restoring it from trash', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const existing = await storage.loadStream();
        const layout = existing.layouts['entropiaflow.angler'];
        delete existing.layouts['entropiaflow.angler'];
        await area.set(STORAGE_VIEW_STREAM, existing);
        // ============================================================================
        // ACT
        // ============================================================================
        const installed = await storage.loadStream();
        const installedName = installed.layouts['entropiaflow.angler']?.name;
        delete installed.layouts['entropiaflow.angler'];
        installed.trashLayouts['entropiaflow.angler'] = layout;
        await area.set(STORAGE_VIEW_STREAM, installed);
        const trashed = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(installedName).toBe('Fishing');
        expect(trashed.layouts['entropiaflow.angler']).toBeUndefined();
        expect(trashed.trashLayouts['entropiaflow.angler']).toBeDefined();
    });

    it('installs Fish Catalog for existing clients', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const existing = await storage.loadStream();
        delete existing.layouts['entropiaflow.fish-catalog'];
        await area.set(STORAGE_VIEW_STREAM, existing);
        // ============================================================================
        // ACT
        // ============================================================================
        const installed = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(installed.layouts['entropiaflow.fish-catalog']?.name).toBe('Fish Catalog');
    });

    it('installs Mining for an existing client without restoring a trashed layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const existing = await storage.loadStream();
        const layout = existing.layouts['entropiaflow.mining'];
        delete existing.layouts['entropiaflow.mining'];
        await area.set(STORAGE_VIEW_STREAM, existing);
        // ============================================================================
        // ACT
        // ============================================================================
        const installed = await storage.loadStream();
        const installedName = installed.layouts['entropiaflow.mining']?.name;
        delete installed.layouts['entropiaflow.mining'];
        installed.trashLayouts['entropiaflow.mining'] = layout;
        await area.set(STORAGE_VIEW_STREAM, installed);
        const trashed = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.name).toBe('Mining');
        expect(installedName).toBe('Mining');
        expect(trashed.layouts['entropiaflow.mining']).toBeUndefined();
        expect(trashed.trashLayouts['entropiaflow.mining']).toBeDefined();
    });

    it('installs Received Damage for an existing client without restoring a trashed layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const existing = await storage.loadStream();
        const layout = existing.layouts['entropiaflow.received-damage'];
        delete existing.layouts['entropiaflow.received-damage'];
        await area.set(STORAGE_VIEW_STREAM, existing);
        // ============================================================================
        // ACT
        // ============================================================================
        const upgraded = await storage.loadStream();
        const installed = !!upgraded.layouts['entropiaflow.received-damage'];
        delete upgraded.layouts['entropiaflow.received-damage'];
        upgraded.trashLayouts['entropiaflow.received-damage'] = layout;
        await area.set(STORAGE_VIEW_STREAM, upgraded);
        const trashed = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(installed).toBe(true);
        expect(trashed.layouts['entropiaflow.received-damage']).toBeUndefined();
        expect(trashed.trashLayouts['entropiaflow.received-damage']).toBeDefined();
    });

    it('removes legacy layout specifications from storage, trash and history without changing other content', async () => {
        // ARRANGE
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const initial = await storage.loadStream() as any;
        initial.layouts.custom = { ...initial.layouts['entropiaflow.default'], readonly: false, name: 'Custom', specification: 'old', state: { value: 7 } };
        initial.trashLayouts.old = { ...initial.layouts.custom, specification: 'trash' };
        initial.layoutEditing = { custom: { undo: [{ name: 'Before', specification: 'undo' }], redo: [{ name: 'After', specification: 'redo' }] } };
        await area.set(STORAGE_VIEW_STREAM, initial);
        // ACT
        await storage.loadStream();
        await storage.saveLayout('custom', { ...initial.layouts.custom, specification: 'reintroduced' });
        const persisted = await area.get(STORAGE_VIEW_STREAM) as any;
        // ASSERT
        expect(persisted.layouts.custom).not.toHaveProperty('specification');
        expect(persisted.trashLayouts.old).not.toHaveProperty('specification');
        expect(persisted.layoutEditing.custom.undo[0]).not.toHaveProperty('specification');
        expect(persisted.layoutEditing.custom.redo[0]).not.toHaveProperty('specification');
        expect(persisted.layouts.custom.state).toBeUndefined();
    });

    it('persists favorites and overlay state without replacing definitions', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const original = await storage.loadStream();

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveFavorites({ hunter: ['entropiaflow.hunt'] });
        await storage.saveOverlay('overlay', { definitionId: 'entropiaflow.hunt', state: { example: true }, backgroundType: 1 });
        const reloaded = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await storage.loadFavorites()).toEqual({ hunter: ['entropiaflow.hunt'] });
        expect((await storage.loadOverlay('overlay'))?.state).toEqual({ example: true });
        expect(reloaded.layouts['entropiaflow.hunt'].state).toBeUndefined();
        expect(reloaded.layouts['entropiaflow.default']).toEqual(original.layouts['entropiaflow.default']);
    });

    it('clones the built-in chooser with its chooser capability', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.cloneLayout('entropiaflow.chooser', 'my-chooser', 'My chooser', 'Player', 1);
        const clone = (await storage.loadStream()).layouts['my-chooser'];
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(clone.readonly).toBe(false);
        expect(clone.builtinDataSources).toBeUndefined();
        expect(clone.htmlTemplate).toContain('data-stream-action="layout-select"');
    });

    it('retains Variables data dependencies through cloning and export', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        await storage.loadStream();
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.cloneLayout('entropiaflow.variables', 'copy', 'Copy', 'Author', 123);
        const clone = (await storage.loadStream()).layouts.copy;
        const exported = JSON.parse(await storage.exportLayout('copy'));
        await storage.importLayout('imported', JSON.stringify({ ...exported, name: 'Imported copy' }));
        const imported = (await storage.loadStream()).layouts.imported;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(clone.builtinDataSources).toEqual(['commonVariables']);
        expect(clone.readonly).toBe(false);
        expect(exported.builtinDataSources).toEqual(['commonVariables']);
        expect(imported.builtinDataSources).toEqual(['commonVariables']);
    });

    it('retains the inferred dependency when an older Variables clone is edited', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const source = (await storage.loadStream()).layouts['entropiaflow.variables'];
        await storage.createLayout('legacy-copy', { ...source, name: 'Old copy', readonly: false });
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.applyLayoutResult('legacy-copy', { htmlTemplate: '<div>{{#variableRows}}{{name}}{{/variableRows}}</div>' });
        const saved = (await storage.loadStream()).layouts['legacy-copy'];
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.builtinDataSources).toEqual(['commonVariables']);
        expect(saved.htmlTemplate).toContain('variableRows');
    });

    it('preserves the data dependency when editing a legacy Variables template', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const source = (await storage.loadStream()).layouts['entropiaflow.variables'];
        await storage.createLayout('old-variables', { ...source, htmlTemplate: LEGACY_VARIABLES_TEMPLATE, formulaJavaScript: undefined, name: 'Old copy', readonly: false });
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.applyLayoutResult('old-variables', { htmlTemplate: '<div>{{#variableRows}}{{name}}{{/variableRows}}</div>' });
        const saved = (await storage.loadStream()).layouts['old-variables'];
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved.builtinDataSources).toEqual(['commonVariables']);
        expect(saved.htmlTemplate).toContain('variableRows');
    });

    it('creates, clones, deletes, and restores standalone layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const original = (await storage.loadStream()).layouts['entropiaflow.default'];

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.createLayout('custom', { ...original, name: 'Custom', readonly: false, description: '<h1>Goal</h1>' });
        await storage.cloneLayout('custom', 'copy', 'Copy', 'Author', 123);
        await storage.deleteLayout('custom');
        const deleted = await storage.loadStream();
        await storage.restoreLayout('custom');
        const restored = await storage.loadStream();
        await storage.deleteLayout('custom');
        await storage.permanentlyDeleteLayout('custom');
        const permanentlyDeleted = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(deleted.layouts.custom).toBeUndefined();
        expect(deleted.trashLayouts.custom.description).toBe('<h1>Goal</h1>');
        expect(restored.layouts.custom.description).toBe('<h1>Goal</h1>');
        expect(restored.trashLayouts.custom).toBeUndefined();
        expect(permanentlyDeleted.trashLayouts.custom).toBeUndefined();
        expect(restored.layouts.copy).toMatchObject({ name: 'Copy', author: 'Author', lastModified: 123, readonly: false, stared: false, description: '<h1>Goal</h1>' });
    });

    it('protects built-in layouts and refuses conflicting or missing IDs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const initial = await storage.loadStream();
        const builtin = initial.layouts['entropiaflow.default'];

        // ============================================================================
        // ACT
        // ============================================================================
        const outcomes = await Promise.allSettled([
            storage.deleteLayout('entropiaflow.default'),
            storage.createLayout('entropiaflow.default', builtin),
            storage.restoreLayout('missing'),
        ]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(outcomes.map(outcome => outcome.status)).toEqual(['rejected', 'rejected', 'rejected']);
        expect((await storage.loadStream()).layouts['entropiaflow.default']).toEqual(builtin);
    });


    it('persists coherent layout undo and redo without reverting the background', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('editable', { ...builtin, readonly: false, description: 'Before', htmlTemplate: 'before' });

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.applyLayoutResult('editable', { description: 'After', htmlTemplate: 'after' });
        await storage.saveOverlay('overlay', { definitionId: 'editable', state: {}, backgroundType: 1 });
        await new StandaloneStreamStorage(area).undoLayout('editable');
        const undone = await storage.loadStream();
        await new StandaloneStreamStorage(area).redoLayout('editable');
        const redone = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(undone.layouts.editable).toMatchObject({ description: 'Before', htmlTemplate: 'before' });
        expect(redone.layouts.editable).toMatchObject({ description: 'After', htmlTemplate: 'after' });
        expect((await storage.loadOverlay('overlay'))?.backgroundType).toBe(1);
    });

    it('keeps change messages with versions and rejects stale edits', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage(), storage = new StandaloneStreamStorage(area);
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('editable', { ...builtin, readonly: false, description: 'Before' });
        const original = (await storage.loadStream()).layouts.editable;
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.applyLayoutResult('editable', { description: 'After' }, undefined, 'Update description', original);
        await expect(storage.applyLayoutResult('editable', { description: 'Stale' }, undefined, 'Stale edit', original)).rejects.toThrow('changed during');
        await storage.undoLayout('editable');
        const undone = await storage.loadStream();
        await new StandaloneStreamStorage(area).redoLayout('editable');
        const redone = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(undone.layoutEditing?.editable.currentMessage).toBeUndefined();
        expect(redone.layoutEditing?.editable.currentMessage).toBe('Update description');
        expect(redone.layouts.editable.description).toBe('After');
    });


    it('keeps clone histories empty and clears redo after a new result', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('source', { ...builtin, readonly: false, description: 'One' });
        await storage.applyLayoutResult('source', { description: 'Two' });
        await storage.cloneLayout('source', 'copy', 'Copy', '', 1);

        // ============================================================================
        // ACT
        // ============================================================================
        const cloneUndo = await Promise.allSettled([storage.undoLayout('copy')]);
        await storage.undoLayout('source');
        await storage.applyLayoutResult('source', { description: 'Three' });
        const oldRedo = await Promise.allSettled([storage.redoLayout('source')]);
        const stream = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(cloneUndo[0].status).toBe('rejected');
        expect(oldRedo[0].status).toBe('rejected');
        expect(stream.layouts.copy.description).toBe('Two');
        expect(stream.layouts.source.description).toBe('Three');
    });


    it('rejects invalid results without changing the last working layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('editable', { ...builtin, readonly: false, htmlTemplate: 'working' });

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await Promise.allSettled([
            storage.applyLayoutResult('editable', { htmlTemplate: 123 } as any),
            storage.applyLayoutResult('editable', { htmlTemplate: '{{#broken}}' }),
            storage.applyLayoutResult('editable', { formulaJavaScript: 'const = ;' }),
            storage.applyLayoutResult('editable', { description: 'Interrupted' }, () => false),
        ]);
        const stream = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.map(item => item.status)).toEqual(['rejected', 'rejected', 'rejected', 'rejected']);
        expect(stream.layouts.editable.htmlTemplate).toBe('working');
        expect(stream.layoutEditing?.editable).toBeUndefined();
    });


    it('stores and clears conversation independently of layout history', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('editable', { ...builtin, readonly: false, description: 'Before' });
        await storage.applyLayoutResult('editable', { description: 'After' });

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveLayoutConversation('editable', [{ role: 'user', text: 'Show loot' }]);
        const reloaded = new StandaloneStreamStorage(area);
        const conversation = await reloaded.loadLayoutConversation('editable');
        await reloaded.saveLayoutConversation('editable', []);
        await reloaded.undoLayout('editable');
        const stream = await reloaded.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(conversation).toEqual([{ role: 'user', text: 'Show loot' }]);
        expect(await reloaded.loadLayoutConversation('editable')).toEqual([]);
        expect(stream.layouts.editable.description).toBe('Before');
    });


    it('exports and imports a separate layout with its description', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('source', { ...builtin, readonly: false, description: '<h1>Goal</h1>' });
        await storage.saveFavorites({ hunter: ['source'], crafter: ['source'] });

        // ============================================================================
        // ACT
        // ============================================================================
        const exported = await storage.exportLayout('source');
        await storage.importLayout('copy', JSON.stringify({ ...JSON.parse(exported), name: 'Separate copy' }));
        const invalid = await Promise.allSettled([
            storage.importLayout('invalid', '{"schema":2}'),
            storage.importLayout('legacy', JSON.stringify({ ...JSON.parse(exported), schema: 1, parameters: [] })),
        ]);
        const stream = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stream.layouts.copy.description).toBe('<h1>Goal</h1>');
        expect(stream.layouts.copy.readonly).toBe(false);
        expect(JSON.parse(exported).favoriteRoles.sort()).toEqual(['crafter', 'hunter']);
        expect(await storage.loadFavorites()).toEqual({ hunter: ['source', 'copy'], crafter: ['source', 'copy'] });
        expect(JSON.parse(exported)).not.toHaveProperty('state');
        expect(JSON.parse(exported)).not.toHaveProperty('backgroundType');
        expect(JSON.parse(exported)).not.toHaveProperty('parameters');
        expect(invalid.every(result => result.status === 'rejected')).toBe(true);
        expect(stream.layouts.invalid).toBeUndefined();
        expect(stream.layouts.legacy).toBeUndefined();
    });


    it('preserves completed layout edits when saving a background', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('editable', { ...builtin, readonly: false, description: 'Before' });
        await storage.applyLayoutResult('editable', { description: 'After' });

        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveOverlay('overlay', { definitionId: 'editable', state: {}, backgroundType: 1 });
        const layout = (await storage.loadStream()).layouts.editable;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.description).toBe('After');
        expect(layout.backgroundType).toBeUndefined();
        expect((await storage.loadOverlay('overlay'))?.backgroundType).toBe(1);
    });


    it('preserves concurrent edits to different layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = new StandaloneStreamStorage(makeStorage());
        const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
        await storage.createLayout('one', { ...builtin, readonly: false });
        await storage.createLayout('two', { ...builtin, readonly: false });

        // ============================================================================
        // ACT
        // ============================================================================
        await Promise.all([storage.applyLayoutResult('one', { description: 'First' }), storage.applyLayoutResult('two', { description: 'Second' })]);
        const layouts = (await storage.loadStream()).layouts;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layouts.one.description).toBe('First');
        expect(layouts.two.description).toBe('Second');
    });


    it('uses current read-only built-in content without retaining definition-local state', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const saved = await storage.loadStream();
        saved.layouts['entropiaflow.hunter-items'] = saved.layouts['entropiaflow.inventory-change'];
        delete saved.layouts['entropiaflow.inventory-change'];
        saved.view = ['entropiaflow.hunter-items'];
        await area.set('jotai-v1-favorites', { hunter: ['entropiaflow.hunter-items'] });
        await area.set('overlay-instance:old', { definitionId: 'entropiaflow.hunter-items', state: { keep: true }, backgroundType: 0 });
        saved.layouts['entropiaflow.hunter-items'].name = 'Hunter Items';
        saved.layouts['entropiaflow.hunter-items'].roles = ['hunter'];
        saved.layouts['entropiaflow.hunt'].htmlTemplate = 'older bundled template';
        saved.layouts['entropiaflow.hunt'].backgroundType = 1;
        saved.layouts['entropiaflow.hunt'].state = { view: 'local' };
        await area.set(STORAGE_VIEW_STREAM, saved);

        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();
        const stored: any = await area.get(STORAGE_VIEW_STREAM);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.view).toContain('entropiaflow.inventory-change');
        expect(await storage.loadFavorites()).toEqual({ hunter: ['entropiaflow.inventory-change'] });
        expect((await storage.loadOverlay('old'))?.definitionId).toBe('entropiaflow.inventory-change');
        expect(loaded.layouts['entropiaflow.inventory-change'].name).toBe('Inventory Change');
        expect(loaded.layouts['entropiaflow.inventory-change'].roles).toEqual(['crafter', 'hunter', 'fishing', 'miner']);
        for (const role of ['crafter', 'hunter', 'fishing', 'miner']) {
            expect(buildMenuData({ activeRole: role, searchQuery: '' }, { layouts: loaded.layouts }, true).layouts.map(item => item.id)).toContain('entropiaflow.inventory-change');
        }
        expect(loaded.layouts['entropiaflow.hunt'].htmlTemplate).toContain('return-hint');
        expect(loaded.layouts['entropiaflow.hunt'].backgroundType).toBeUndefined();
        expect(loaded.layouts['entropiaflow.hunt'].state).toBeUndefined();
        expect(stored.layouts['entropiaflow.hunt'].backgroundType).toBeUndefined();
    });


    it('does not replace editable content that uses a built-in ID', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const area = makeStorage();
        const storage = new StandaloneStreamStorage(area);
        const saved = await storage.loadStream();
        saved.layouts['entropiaflow.hunt'] = { ...saved.layouts['entropiaflow.hunt'], readonly: false, htmlTemplate: 'User content' };
        await area.set(STORAGE_VIEW_STREAM, saved);

        // ============================================================================
        // ACT
        // ============================================================================
        const loaded = await storage.loadStream();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(loaded.layouts['entropiaflow.hunt'].htmlTemplate).toBe('User content');
        expect(loaded.layouts['entropiaflow.hunt'].readonly).toBe(false);
    });

});

it('persists trade notification filters and reports each matching message once', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    const storage = new StandaloneStreamStorage(area);
    const previous = (globalThis as any).Neutralino;
    const shown: string[] = [];
    (globalThis as any).Neutralino = { os: { showNotification: async (title: string) => { shown.push(title); } } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveTraderAction({ type: 'trader-chat-add', value: 'oil' });
        const rows = [{ serial: 1, time: 10, channel: 'Trade', player: 'Alice', message: 'Selling oil' }];
        await storage.processTradeNotifications(rows);
        await storage.processTradeNotifications(rows);
        const filters = await storage.loadTradeNotifications();
        await storage.saveTraderAction({ type: 'trader-chat-remove', value: filters[0].time });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(shown).toEqual(['New Trade Matches: oil']);
        expect(await storage.loadTradeNotifications()).toEqual([]);
    } finally { (globalThis as any).Neutralino = previous; }
});

it('persists standalone Crafter favorites, recipe overrides, and item details', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    const storage = new StandaloneStreamStorage(area);
    await area.set('craft-webData', { simpleBlueprintList: ['Widget Blueprint'] });
    // ============================================================================
    // ACT
    // ============================================================================
    await storage.saveCrafterAction({ type: 'crafter-favorite', name: 'Widget Blueprint' });
    await storage.saveCrafterAction({ type: 'crafter-recipe-save', name: 'Widget Blueprint', value: JSON.stringify([{ name: 'Ore', quantity: '2' }]) });
    await storage.saveCrafterItemAction({ type: 'crafter-item-override', name: 'Ore', value: '0.2', unit: 'Ore' });
    const source = await new StandaloneStreamStorage(area).loadCrafterState();
    const items = await new StandaloneStreamStorage(area).loadItems();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(source?.favorites).toEqual(['Widget Blueprint']);
    expect(source?.blueprints['Widget Blueprint'].user.materials).toEqual([{ name: 'Ore', quantity: '2' }]);
    expect(items.map.Ore.user).toMatchObject({ name: 'Ore', type: 'Ore', value: 0.2 });
});

it('persists module changes and updates dependencies when an ID changes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    const storage = new StandaloneStreamStorage(area);
    await storage.saveModule('', { id: 'exampleModule', name: 'Example', source: 'var value = 1;', dependencies: [] });
    await storage.saveModule('', { id: 'dependentModule', name: 'Dependent', source: '', dependencies: ['exampleModule'] });
    const before = await storage.loadStream();
    before.layouts.moduleConsumer = { ...before.layouts['entropiaflow.hunt'], dependencies: ['exampleModule'] };
    before.trashLayouts.trashedConsumer = { ...before.layouts.moduleConsumer };
    await area.set(STORAGE_VIEW_STREAM, before);
    // ============================================================================
    // ACT
    // ============================================================================
    await storage.saveModule('exampleModule', { id: 'renamedModule', name: 'Renamed', source: 'var value = 2;', dependencies: [] });
    const restored = await new StandaloneStreamStorage(area).loadStream();
    await storage.deleteModule('renamedModule');
    const afterDelete = await storage.loadStream();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(restored.modules?.find(item => item.id === 'renamedModule')?.source).toBe('var value = 2;');
    expect(restored.modules!.findIndex(item => item.id === 'renamedModule')).toBeLessThan(restored.modules!.findIndex(item => item.id === 'dependentModule'));
    expect(restored.modules?.find(item => item.id === 'dependentModule')?.dependencies).toEqual(['renamedModule']);
    expect(restored.layouts.moduleConsumer.dependencies).toEqual(['renamedModule']);
    expect(restored.trashLayouts.trashedConsumer.dependencies).toEqual(['renamedModule']);
    expect(afterDelete.modules?.some(item => item.id === 'renamedModule')).toBe(false);
    expect(afterDelete.modules?.find(item => item.id === 'dependentModule')?.dependencies).toEqual(['renamedModule']);
    await expect(storage.saveModule('', { id: 'for', name: 'Invalid', source: '', dependencies: [] })).rejects.toThrow();
    await storage.saveModule('', { id: 'renamedModule', name: 'Renamed', source: '', dependencies: [] });
    await expect(storage.saveModule('renamedModule', { id: 'renamedModule', name: 'Renamed', source: '', dependencies: ['dependentModule'] })).rejects.toThrow('cycle');
    expect((await storage.loadStream()).modules?.find(item => item.id === 'renamedModule')?.dependencies).toEqual([]);
});

it('publishes module definitions to the Modules layout and the Design chooser', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    const storage = new StandaloneStreamStorage(area, false, 'Darwin');
    await storage.saveModule('', { id: 'brokenModule', name: 'Broken', source: 'throw new Error("broken");', dependencies: [] });
    const stream = await storage.loadStream();
    stream.layouts['entropiaflow.chooser'].state = { activeOverlayRole: 'design' };
    await area.set(STORAGE_VIEW_STREAM, stream);
    const builder = new StreamDataBuilder(storage);
    await builder.updateState('stream');
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData();
    const view = (result.renderData.layoutData['entropiaflow.modules'] as any).moduleView;
    const chooser = (result.renderData.layoutData['entropiaflow.chooser'] as any).chooserData;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(view.list.some((item: any) => item.id === 'inventoryChanges')).toBe(true);
    expect(view.list.find((item: any) => item.id === 'brokenModule')?.error).toContain('broken');
    expect(chooser.rows.some((item: any) => item.id === 'entropiaflow.modules')).toBe(true);
});

it('preserves layout specifications through edits, history, cloning and transfer', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    const storage = new StandaloneStreamStorage(area);
    const builtin = (await storage.loadStream()).layouts['entropiaflow.default'];
    await storage.createLayout('spec-source', { ...builtin, readonly: false, layoutSpecification: 'Original requirements' });
    // ============================================================================
    // ACT
    // ============================================================================
    await storage.applyLayoutResult('spec-source', { layoutSpecification: 'Updated requirements', htmlTemplate: '<p>Updated</p>' });
    await storage.undoLayout('spec-source');
    const undone = (await storage.loadStream()).layouts['spec-source'];
    await storage.redoLayout('spec-source');
    await storage.cloneLayout('spec-source', 'spec-copy', 'Copy', 1);
    const exported = await storage.exportLayout('spec-source');
    await storage.importLayout('spec-import', JSON.stringify({ ...JSON.parse(exported), name: 'Imported specification' }));
    const reloaded = await new StandaloneStreamStorage(area).loadStream();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(undone.layoutSpecification).toBe('Original requirements');
    expect(undone.htmlTemplate).toBe(builtin.htmlTemplate);
    for (const id of ['spec-source', 'spec-copy', 'spec-import']) {
        expect(reloaded.layouts[id].layoutSpecification).toBe('Updated requirements');
        expect(reloaded.layouts[id].htmlTemplate).toBe('<p>Updated</p>');
    }
});

for (const platform of ['Windows', 'Darwin']) it(`alerts for new trade messages after a ${platform} client restart`, async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    await area.set('jotai-v1-trade', { lastMessageCheckSerial: 900, notifications: [{ time: 'one', filter: 'wtb oil' }, { time: 'two', filter: 'wtb oil' }] });
    const storage = new StandaloneStreamStorage(area, false, platform);
    const old = { serial: 900, time: 100, channel: 'Trade', player: 'Alice', message: 'Buying oil' };
    const incoming = { serial: 1, time: 200, channel: 'Trade', player: 'Bob', message: 'Buying oil' };
    const shown: string[] = [];
    const previous = (globalThis as any).Neutralino;
    const previousWebkit = (globalThis as any).webkit;
    (globalThis as any).Neutralino = { os: { showNotification: async (_title: string, body: string) => shown.push(body) } };
    if (platform === 'Darwin') (globalThis as any).webkit = { messageHandlers: { flowNotifications: { postMessage: (message: any) => { shown.push(message.body); (globalThis as any).__flowNotificationResult(message.id, 'sent'); } } } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        storage.initializeTradeNotifications([old]);
        await storage.processTradeNotifications([incoming, old]);
        await storage.processTradeNotifications([incoming, old]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(shown).toEqual(['[Trade] Bob: Buying oil']);
    } finally { (globalThis as any).Neutralino = previous; (globalThis as any).webkit = previousWebkit; }
});

it('reports delivery failure without losing later game-log updates', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    const storage = new StandaloneStreamStorage(area);
    await storage.saveTraderAction({ type: 'trader-chat-add', value: 'oil' });
    const previous = (globalThis as any).Neutralino;
    let fail = true;
    const shown: string[] = [];
    (globalThis as any).Neutralino = { os: { showNotification: async (_title: string, body: string) => { if (fail) throw new Error('denied'); shown.push(body); } } };
    const row = { serial: 1, time: 100, channel: 'Trade', player: 'Alice', message: 'oil' };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.processTradeNotifications([row]);
        const error = storage.tradeNotificationDeliveryError;
        fail = false;
        await storage.processTradeNotifications([{ ...row, serial: 2, time: 200, player: 'Bob' }, row]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(error).toBeTruthy();
        expect(storage.tradeNotificationDeliveryError).toBe('');
        expect(shown).toEqual(['[Trade] Bob: oil']);
    } finally { (globalThis as any).Neutralino = previous; }
});

it('reports unavailable trade storage without interrupting log processing', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    const storage = new StandaloneStreamStorage({ ...area, get: async () => { throw new Error('unavailable'); } });
    // ============================================================================
    // ACT
    // ============================================================================
    await storage.processTradeNotifications([{ serial: 1, time: 100, channel: 'Trade', player: 'Alice', message: 'oil' }]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(storage.tradeNotificationDeliveryError).toContain('storage');
});

it('adds bundled requirements after upgrading an unchanged saved chooser', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    const storage = new StandaloneStreamStorage(area);
    const stream = await storage.loadStream();
    const chooser = stream.layouts['entropiaflow.chooser'];
    delete chooser.layoutSpecification;
    chooser.htmlTemplate = LEGACY_STANDARD_CHOOSER_HTML;
    chooser.cssTemplate = MENU_CSS_TEMPLATE + '\n.menu-container { width: 100%; height: 100%; min-height: 0; max-height: none; }';
    await area.set(STORAGE_VIEW_STREAM, stream);
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream();
    const persisted = await area.get(STORAGE_VIEW_STREAM) as typeof loaded;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.layouts['entropiaflow.chooser'].layoutSpecification).toContain('Choose and manage');
    expect(persisted.layouts['entropiaflow.chooser'].layoutSpecification).toBe(loaded.layouts['entropiaflow.chooser'].layoutSpecification);
});

it('preserves customized and authored chooser specifications during migration', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const customArea = makeStorage(), authoredArea = makeStorage();
    const customStorage = new StandaloneStreamStorage(customArea), authoredStorage = new StandaloneStreamStorage(authoredArea);
    const custom = await customStorage.loadStream(), authored = await authoredStorage.loadStream();
    delete custom.layouts['entropiaflow.chooser'].layoutSpecification;
    custom.layouts['entropiaflow.chooser'].cssTemplate = 'custom styling';
    authored.layouts['entropiaflow.chooser'].layoutSpecification = 'My own requirements';
    await customArea.set(STORAGE_VIEW_STREAM, custom);
    await authoredArea.set(STORAGE_VIEW_STREAM, authored);
    // ============================================================================
    // ACT
    // ============================================================================
    const customResult = await customStorage.loadStream(), authoredResult = await authoredStorage.loadStream();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(customResult.layouts['entropiaflow.chooser'].layoutSpecification).toBeUndefined();
    expect(authoredResult.layouts['entropiaflow.chooser'].layoutSpecification).toBe('My own requirements');
});

it('restores a missing specification only to unchanged saved copies of bundled layouts', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage(), storage = new StandaloneStreamStorage(area);
    await storage.cloneLayout('entropiaflow.hunt', 'same', 'Same', 1);
    await storage.cloneLayout('entropiaflow.hunt', 'edited', 'Edited', 1);
    await storage.cloneLayout('entropiaflow.hunt', 'authored', 'Authored', 1);
    const stream = await storage.loadStream();
    delete stream.layouts.same.layoutSpecification;
    delete stream.layouts.edited.layoutSpecification;
    stream.layouts.edited.cssTemplate += '\n/* personalized */';
    stream.layouts.authored.layoutSpecification = 'My own specification';
    await area.set(STORAGE_VIEW_STREAM, stream);
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream();
    const persisted = await area.get(STORAGE_VIEW_STREAM) as typeof loaded;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.layouts.same.layoutSpecification).toBe(loaded.layouts['entropiaflow.hunt'].layoutSpecification);
    expect(persisted.layouts.same.layoutSpecification).toBe(loaded.layouts.same.layoutSpecification);
    expect(loaded.layouts.edited.layoutSpecification).toBeUndefined();
    expect(loaded.layouts.authored.layoutSpecification).toBe('My own specification');
});

it('uses the Mac application notification bridge and reports denied authorization', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage();
    const storage = new StandaloneStreamStorage(area, false, 'Darwin');
    await storage.saveTraderAction({ type: 'trader-chat-add', value: 'oil' });
    const previous = (globalThis as any).webkit;
    let status = 'denied';
    const calls: any[] = [];
    (globalThis as any).webkit = { messageHandlers: { flowNotifications: { postMessage: (message: any) => {
        calls.push(message);
        (globalThis as any).__flowNotificationResult(message.id, status);
    } } } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.processTradeNotifications([{ serial: 1, time: 100, channel: 'Trade', player: 'Alice', message: 'oil' }]);
        const denied = storage.tradeNotificationDeliveryError;
        status = 'sent';
        await storage.processTradeNotifications([{ serial: 2, time: 200, channel: 'Trade', player: 'Bob', message: 'oil' }]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(denied).toContain('System Settings');
        expect(storage.tradeNotificationDeliveryError).toBe('');
        expect(calls.map(call => [call.title, call.body])).toEqual([
            ['New Trade Matches: oil', '[Trade] Alice: oil'],
            ['New Trade Matches: oil', '[Trade] Bob: oil'],
        ]);
    } finally { (globalThis as any).webkit = previous; }
});

it('restores missing requirements to an exact imported bundled layout without ancestry', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage(), storage = new StandaloneStreamStorage(area);
    const exported = JSON.parse(await storage.exportLayout('entropiaflow.hunt'));
    delete exported.layoutSpecification;
    const modified = { ...exported, cssTemplate: (exported.cssTemplate ?? '') + '\n/* personal */' };
    await storage.importLayout('imported', JSON.stringify(exported));
    await storage.importLayout('modified-import', JSON.stringify(modified));
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.layouts.imported.clonedFrom).toBeUndefined();
    expect(loaded.layouts.imported.layoutSpecification).toBe(loaded.layouts['entropiaflow.hunt'].layoutSpecification);
    expect(loaded.layouts['modified-import'].layoutSpecification).toBeUndefined();
});

it('sends a test notification through the Mac client bridge and reports failures', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = new StandaloneStreamStorage(makeStorage(), false, 'Darwin');
    const previous = (globalThis as any).webkit;
    const calls: any[] = [];
    let status = 'sent';
    (globalThis as any).webkit = { messageHandlers: { flowNotifications: { postMessage: (message: any) => {
        calls.push(message);
        (globalThis as any).__flowNotificationResult(message.id, status);
    } } } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await storage.saveTraderAction({ type: 'trader-chat-test' });
        status = 'denied';
        const denied = storage.saveTraderAction({ type: 'trader-chat-test' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(denied).rejects.toThrow('System Settings');
        expect(calls[0]).toMatchObject({ title: 'Entropia Flow', body: 'Trade notifications are enabled.' });
    } finally { (globalThis as any).webkit = previous; }
});

it('restores a missing specification for an unchanged saved bundled definition', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const area = makeStorage(), storage = new StandaloneStreamStorage(area);
    const stream = await storage.loadStream();
    const definition = stream.layouts['entropiaflow.layout-diff'];
    delete definition.layoutSpecification;
    await area.set(STORAGE_VIEW_STREAM, stream);
    // ============================================================================
    // ACT
    // ============================================================================
    const loaded = await storage.loadStream();
    const persisted = await area.get(STORAGE_VIEW_STREAM) as typeof loaded;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(loaded.layouts['entropiaflow.layout-diff'].layoutSpecification).toContain('Layout Comparer');
    expect(persisted.layouts['entropiaflow.layout-diff'].layoutSpecification).toBe(loaded.layouts['entropiaflow.layout-diff'].layoutSpecification);
});
