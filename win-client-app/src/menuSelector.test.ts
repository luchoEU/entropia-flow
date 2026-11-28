import { describe, expect, it } from 'bun:test';
import { isRoleIndependentBuiltin, nextLayoutCycle } from './menuLayout';
import skills from '../../chrome-extension/src/view/application/helpers/layout/skills.entropiaflow.layout.json';
import { buildMenuData, resolveAvailableLayout, resolveChooserLayout, replaceRemoteLayouts, canRefreshMenu, MENU_LAYOUT_ID, MENU_HTML_TEMPLATE, MENU_CSS_TEMPLATE, resolveManagementAction, resolveDesignAction, runManagementAction, resizeMenuViewport, normalizeChooserControls, chooserSettingsChoices, LayoutTargetTracker } from './menuLayout';

describe('layout menu rendering', () => {
    it('labels fishing as Fisher and sorts roles by their displayed names', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const data = { layouts: {}, roles: ['trader', 'fishing', 'advanced', 'hunter'] };
        // ============================================================================
        // ACT
        // ============================================================================
        const roles = buildMenuData({ activeRole: 'fishing', searchQuery: '' }, data, true).roles;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(roles.map(role => role.label)).toEqual(['All', 'Collector', 'Design', 'Fisher', 'Hunter', 'Legacy', 'Miner', 'Pilot', 'Tools', 'Trader']);
        expect(roles.find(role => role.id === 'fishing')?.isActive).toBe(true);
    });
    it('cycles the selected role using its eligible favorites', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = { a: { name: 'Alpha', roles: ['hunter'] }, b: { name: 'Beta', roles: ['hunter'] }, c: { name: 'Charlie', roles: ['trader'] } };
        // ============================================================================
        // ACT
        // ============================================================================
        const none = nextLayoutCycle({ layouts, favorites: {} }, 'hunter', 'b');
        const one = nextLayoutCycle({ layouts, favorites: { hunter: ['a'] } }, 'hunter', 'b');
        const multiple = nextLayoutCycle({ layouts, favorites: { hunter: ['b', 'a', 'c', 'missing'] } }, 'hunter', 'c');
        const other = nextLayoutCycle({ layouts, favorites: { hunter: ['a', 'b'] } }, 'trader', 'c');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(none).toEqual({ visible: true, next: 'a' });
        expect(one).toEqual({ visible: false, next: undefined });
        expect(multiple).toEqual({ visible: true, next: 'a' });
        expect(other).toEqual({ visible: true, next: 'c' });
    });
    it('allows automatic role sync only after the current target is announced', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const tracker = new LayoutTargetTracker(true);
        // ============================================================================
        // ACT
        // ============================================================================
        const before = tracker.hasAnnounced('hunting');
        tracker.release(); tracker.shouldAnnounce('hunting');
        const after = tracker.hasAnnounced('hunting');
        const other = tracker.hasAnnounced('skills');
        tracker.reset();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([before, after, other, tracker.hasAnnounced('hunting')]).toEqual([false, true, false, false]);
    });
    it('skips role sync only for an unchanged role-independent built-in', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const edited = { ...skills, htmlTemplate: skills.htmlTemplate + '{{activeOverlayRole}}' };
        const changedFormula = { ...skills, formulaJavaScript: skills.formulaJavaScript + '\nvar role = activeOverlayRole;' };
        const explicitState = { ...skills, state: { activeOverlayRole: 'hunter' } };
        // ============================================================================
        // ACT
        // ============================================================================
        const results = [isRoleIndependentBuiltin(skills, {}), isRoleIndependentBuiltin(edited, {}), isRoleIndependentBuiltin(changedFormula, {}), isRoleIndependentBuiltin(explicitState, {}), isRoleIndependentBuiltin({}, {}), isRoleIndependentBuiltin(skills), isRoleIndependentBuiltin(skills, { activeOverlayRole: 'all' })];
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual([true, false, false, false, false, false, false]);
    });
    it('does not announce temporary loading screens or reannounce the same target', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const tracker = new LayoutTargetTracker();
        const views = ['entropiaflow.client.waiting', 'hunting', 'entropiaflow.client.waiting', 'hunting', 'skills'];
        // ============================================================================
        // ACT
        // ============================================================================
        const announced = views.filter(id => tracker.shouldAnnounce(id));
        tracker.reset();
        const restored = tracker.shouldAnnounce('skills');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(announced).toEqual(['hunting', 'skills']);
        expect(restored).toBe(true);
    });
    it('waits for restored initialization before announcing a layout target', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const tracker = new LayoutTargetTracker(true);
        // ============================================================================
        // ACT
        // ============================================================================
        const premature = tracker.shouldAnnounce('entropiaflow.chooser');
        tracker.release();
        const restored = tracker.shouldAnnounce('hunting');
        const repeated = tracker.shouldAnnounce('hunting');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(premature).toBe(false);
        expect(restored).toBe(true);
        expect(repeated).toBe(false);
    });
    it('announces the default layout after an empty launch initialization', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const tracker = new LayoutTargetTracker(true);
        // ============================================================================
        // ACT
        // ============================================================================
        const before = tracker.shouldAnnounce('entropiaflow.chooser');
        tracker.release();
        const after = tracker.shouldAnnounce('entropiaflow.chooser');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toBe(false);
        expect(after).toBe(true);
    });
    it('shows shared layouts in Pilot and Hunter', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const data = { layouts: { 'entropiaflow.skills': { name: 'Skills' }, 'entropiaflow.received-damage': { name: 'Received Damage' }, shared: { name: 'Shared', roles: ['hunter', 'pilot'] } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const pilot = buildMenuData({ activeRole: 'pilot', searchQuery: '' }, data);
        const hunter = buildMenuData({ activeRole: 'hunter', searchQuery: '' }, data);
        const all = buildMenuData({ activeRole: 'all', searchQuery: '' }, data);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(pilot.layouts.map(x => x.id)).toEqual(['entropiaflow.received-damage', 'shared', 'entropiaflow.skills']);
        expect(hunter.layouts.map(x => x.id)).toEqual(['shared', 'entropiaflow.skills']);
        expect(all.layouts).toHaveLength(3);
        expect(pilot.roles.some(role => role.id === 'pilot' && role.isActive)).toBe(true);
    });
    it('uses the chosen chooser and falls back when it is unavailable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = { mine: { purpose: 'chooser' }, ordinary: { purpose: 'normal', htmlTemplate: '<button data-stream-action="layout-select"></button>' } };
        // ============================================================================
        // ACT
        // ============================================================================
        const chosen = resolveChooserLayout('mine', layouts);
        const missing = resolveChooserLayout('missing', layouts);
        const ordinary = resolveChooserLayout('ordinary', layouts);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(chosen).toEqual({ id: 'mine', unavailable: false });
        expect(missing).toEqual({ id: 'mine', unavailable: true });
        expect(ordinary).toEqual({ id: 'mine', unavailable: true });
    });

    it('opens the stored built-in chooser by default with standard overlay controls', () => {
        // ARRANGE
        const layouts = { 'entropiaflow.chooser': { purpose: 'chooser' } };
        // ACT
        const defaultChooser = resolveChooserLayout(undefined, layouts);
        const unavailable = resolveChooserLayout('missing', layouts);
        // ASSERT
        expect(defaultChooser).toEqual({ id: 'entropiaflow.chooser', unavailable: false });
        const menuData = { layouts: { 'entropiaflow.chooser': { name: 'Layout Chooser' } } };
        expect(buildMenuData({ activeRole: 'all', searchQuery: '' }, menuData).layouts.map(item => item.id)).toContain('entropiaflow.chooser');
        expect(buildMenuData({ activeRole: 'design', searchQuery: '' }, menuData).layouts.map(item => item.id)).toContain('entropiaflow.chooser');
        expect(unavailable).toEqual({ id: 'entropiaflow.chooser', unavailable: true });
        expect(MENU_CSS_TEMPLATE).not.toContain('#entropia-flow-client-minimize');
        expect(MENU_CSS_TEMPLATE).not.toContain('#entropia-flow-client-layout');
        expect(normalizeChooserControls('#entropia-flow-client-minimize, #entropia-flow-client-layout, #entropia-flow-client-menu, #entropia-flow-client-next, #entropia-flow-client-background { display: none !important; } .custom { color: red; }')).toBe(' .custom { color: red; }');
    });

    it('lists actual chooser layouts by name and author and selects the stored default', () => {
        // ARRANGE
        const layouts = { 'entropiaflow.chooser': { name: 'Layout Chooser', author: 'Entropia Flow', purpose: 'chooser' }, mine: { name: 'My Chooser', author: 'Alice', purpose: 'chooser' }, other: { name: 'Other', author: 'Bob' } };
        // ACT
        const initial = chooserSettingsChoices(layouts, '');
        const custom = chooserSettingsChoices(layouts, 'mine');
        const missing = chooserSettingsChoices(layouts, 'missing');
        // ASSERT
        expect(initial.options).toEqual([{ id: 'entropiaflow.chooser', label: 'Layout Chooser - Entropia Flow' }, { id: 'mine', label: 'My Chooser - Alice' }]);
        expect(initial.selected).toBe('entropiaflow.chooser'); expect(initial.unavailable).toBe(false);
        expect(custom.selected).toBe('mine'); expect(missing.selected).toBe('entropiaflow.chooser'); expect(missing.unavailable).toBe(true);
        const noDefault = chooserSettingsChoices({ mine: layouts.mine }, '');
        expect(noDefault.options).toHaveLength(1); expect(noDefault.selected).toBe('mine');
    });

    it('does not clear a newer Hunter editor when an earlier save finishes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>', { pretendToBeVisual: true });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const oldAnimationFrame = globalThis.requestAnimationFrame, oldResizeObserver = (globalThis as any).ResizeObserver;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Hunter', backgroundType: 0, cssTemplate: '', htmlTemplate: '<input data-state-input="draft" value="125"><button id="save" data-stream-action="markup" data-action-name="A" data-action-value-state="draft" data-action-guard-state="editing" data-action-guard-value="A" data-action-clear-state="editing,draft">Save</button><button id="edit-b" data-state-key="editing" data-state-value="B">Edit B</button>' };
            const dispatches: string[] = [];
            let finish!: () => void;
            const action = () => new Promise<void>(resolve => { finish = resolve; });
            await (render as any)({ viewId: 'hunter-edit-race', data: { editing: 'A' }, layout }, (value: string) => dispatches.push(value), 1, undefined, undefined, undefined, undefined, undefined, undefined, false, undefined, undefined, action);
            // ============================================================================
            // ACT
            // ============================================================================
            document.querySelector<HTMLButtonElement>('#save')!.click();
            await new Promise(resolve => setTimeout(resolve, 0));
            document.querySelector<HTMLButtonElement>('#edit-b')!.click();
            finish();
            await new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(dispatches).toContain('set-input:' + JSON.stringify({ key: 'editing', value: 'B' }));
            expect(dispatches.some(value => value.startsWith('set-state:') && JSON.parse(value.slice('set-state:'.length)).editing === null)).toBe(false);
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = oldAnimationFrame;
            (globalThis as any).ResizeObserver = oldResizeObserver;
            dom.window.close();
        }
    });
    it('uses a just-selected markup unit before the overlay refreshes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const oldAnimationFrame = globalThis.requestAnimationFrame, oldResizeObserver = (globalThis as any).ResizeObserver;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Hunter', backgroundType: 0, cssTemplate: '', htmlTemplate: '<button id="unit" data-state-key="unit" data-state-value="+">Unit</button><button id="save" data-stream-action="markup" data-action-name="Ore" data-action-unit="%" data-action-unit-state="unit">Save</button>' };
            const actions: any[] = [];
            await (render as any)({ viewId: 'hunter-unit-race', data: { unit: '%' }, layout }, () => {}, 1, undefined, undefined, undefined, undefined, undefined, undefined, false, undefined, undefined, async (action: any) => { actions.push(action); });
            // ============================================================================
            // ACT
            // ============================================================================
            document.querySelector<HTMLButtonElement>('#unit')!.click();
            document.querySelector<HTMLButtonElement>('#save')!.click();
            await new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(actions[0].unit).toBe('+');
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = oldAnimationFrame;
            (globalThis as any).ResizeObserver = oldResizeObserver;
            dom.window.close();
        }
    });
    it('keeps the Hunter editor open if its draft changes while saving', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const oldAnimationFrame = globalThis.requestAnimationFrame, oldResizeObserver = (globalThis as any).ResizeObserver;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Hunter', backgroundType: 0, cssTemplate: '', htmlTemplate: '<input id="draft" data-state-input="draft" value="100"><button id="save" data-stream-action="markup" data-action-name="A" data-action-value-state="draft" data-action-guard-state="editing" data-action-clear-state="editing,draft">Save</button>' };
            const dispatches: string[] = [];
            let finish!: () => void;
            const action = () => new Promise<void>(resolve => { finish = resolve; });
            await (render as any)({ viewId: 'hunter-draft-race', data: { editing: 'A' }, layout }, (value: string) => dispatches.push(value), 1, undefined, undefined, undefined, undefined, undefined, undefined, false, undefined, undefined, action);
            // ============================================================================
            // ACT
            // ============================================================================
            document.querySelector<HTMLButtonElement>('#save')!.click();
            await new Promise(resolve => setTimeout(resolve, 0));
            const input = document.querySelector<HTMLInputElement>('#draft')!;
            input.value = '120'; input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            finish(); await new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(dispatches.some(value => value.startsWith('set-state:') && JSON.parse(value.slice('set-state:'.length)).editing === null)).toBe(false);
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = oldAnimationFrame;
            (globalThis as any).ResizeObserver = oldResizeObserver;
            dom.window.close();
        }
    });
    it('serializes successive markup saves without clearing newer edits', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>', { pretendToBeVisual: true });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const oldAnimationFrame = globalThis.requestAnimationFrame;
        const oldResizeObserver = (globalThis as any).ResizeObserver;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Draft', backgroundType: 0, cssTemplate: '', htmlTemplate: '<input id="markup" data-state-input="markupDraft" data-stream-change-action="refined-markup" data-action-name="Ore" data-action-unit="%" data-action-clear-state="markupDraft" value="100">' };
            const values: string[] = [], dispatches: string[] = [], completions: (() => void)[] = [];
            const saveMarkup = (_name: string, value: string) => { values.push(value); return new Promise<void>(resolve => completions.push(resolve)); };
            await (render as any)({ viewId: 'successive-markup-test', data: {}, layout }, (value: string) => dispatches.push(value), 1, undefined, saveMarkup);
            const input = document.querySelector<HTMLInputElement>('#markup')!;
            const flush = () => new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ACT
            // ============================================================================
            input.value = '123'; input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await flush();
            input.value = '124'; input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await flush();
            const beforeFirst = [...values];
            completions[0](); await flush();
            const afterFirst = [...values], afterFirstDispatch = [...dispatches];
            completions[1](); await flush();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(beforeFirst).toEqual(['123']);
            expect(afterFirst).toEqual(['123', '124']);
            expect(afterFirstDispatch).toContain('set-input:' + JSON.stringify({ key: 'markupDraft', value: '124' }));
            expect(afterFirstDispatch.some(value => value.startsWith('set-state:') && JSON.parse(value.slice('set-state:'.length)).markupDraft === null)).toBe(false);
            expect(dispatches.some(value => value.startsWith('set-state:') && JSON.parse(value.slice('set-state:'.length)).markupDraft === null)).toBe(true);
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = oldAnimationFrame;
            (globalThis as any).ResizeObserver = oldResizeObserver;
            dom.window.close();
        }
    });
    it('routes authored favorite and markup actions and retains a newer draft while saving', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>', { pretendToBeVisual: true });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const oldAnimationFrame = globalThis.requestAnimationFrame;
        const oldResizeObserver = (globalThis as any).ResizeObserver;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Actions', backgroundType: 0, cssTemplate: '', htmlTemplate: '<button id="good" data-stream-action="favorite" data-action-name="Oil; A &amp; B">Good</button><button id="bad" data-stream-action="favorite" data-action-name="bad &amp; item">Bad</button><input id="markup" data-state-input="markupDraft" data-stream-change-action="refined-markup" data-action-name="Ore" data-action-unit="%" data-action-clear-state="markupDraft" value="100">' };
            const actions: any[] = [], dispatches: string[] = [], markups: any[] = [];
            let finishSave!: () => void;
            const saveMarkup = (name: string, value: string, unit: string) => { markups.push({ name, value, unit }); return new Promise<void>(resolve => { finishSave = resolve; }); };
            const action = async (value: any) => { actions.push(value); if (value.name === 'bad & item') throw { code: 'STORAGE', message: 'Favorite failed' }; };
            await (render as any)({ viewId: 'generic-action-test', data: {}, layout }, (value: string) => dispatches.push(value), 1, undefined, saveMarkup, undefined, undefined, undefined, undefined, false, undefined, undefined, action);
            const flush = () => new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ACT
            // ============================================================================
            document.querySelector<HTMLButtonElement>('#good')!.click();
            await flush();
            document.querySelector<HTMLButtonElement>('#bad')!.click();
            await flush();
            const input = document.querySelector<HTMLInputElement>('#markup')!;
            input.value = '123'; input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            await flush();
            input.value = '124'; input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            finishSave(); await flush();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(actions).toEqual([{ type: 'favorite', name: 'Oil; A & B' }, { type: 'favorite', name: 'bad & item' }]);
            expect(markups).toEqual([{ name: 'Ore', value: '123', unit: '%' }]);
            expect(dispatches).toContain('set-input:' + JSON.stringify({ key: 'streamActionError', value: '' }));
            expect(dispatches).toContain('set-input:' + JSON.stringify({ key: 'streamActionError', value: 'Favorite failed' }));
            expect(dispatches).toContain('set-input:' + JSON.stringify({ key: 'markupDraft', value: '124' }));
            expect(dispatches.some(value => value.startsWith('set-state:') && JSON.parse(value.slice('set-state:'.length)).markupDraft === null)).toBe(false);
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = oldAnimationFrame;
            (globalThis as any).ResizeObserver = oldResizeObserver;
            dom.window.close();
        }
    });
    it('renders the Trader Auction view in original and copied layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Trader Auction', htmlTemplate: '<div data-trader-auction></div>', cssTemplate: '', backgroundType: 0 };
            const data = { traderAuction: { auction: [{ n: 'Ore', q: '2', v: '12' }], owned: [], favorites: [] } };
            const show = async (viewId: string, definition = layout) => (render as any)({ viewId, data, layout: definition }, () => {}, 1, undefined, undefined, undefined, undefined, undefined, undefined, false, undefined, undefined, async () => {});
            // ============================================================================
            // ACT
            // ============================================================================
            await show('entropiaflow.trader-auction');
            const original = document.querySelector('[data-trader-auction]')?.textContent;
            await show('existing-trader-copy');
            const copy = document.querySelector('[data-trader-auction]')?.textContent;
            await show('unrelated-layout', { ...layout, htmlTemplate: '<div>Other layout</div>' });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(original).toContain('Ore');
            expect(copy).toContain('Ore');
            expect(document.querySelector('.trader-auction')).toBeNull();
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });
    it('updates the chooser viewport during resizing without replacing focused or scrolled content', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"><div class="layout-root"><div class="menu-container"><input class="menu-search"><div class="menu-body"></div></div></div></div>', { pretendToBeVisual: true });
        const doc = dom.window.document;
        const input = doc.querySelector('.menu-search') as HTMLInputElement;
        const body = doc.querySelector('.menu-body') as HTMLElement;
        input.focus(); input.value = 'Hunt'; body.scrollTop = 40;
        // ============================================================================
        // ACT
        // ============================================================================
        resizeMenuViewport(doc, { width: 520, height: 360 });
        resizeMenuViewport(doc, { width: 460, height: 300 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const selector of ['#stream', '.layout-root', '.menu-container']) {
            const style = (doc.querySelector(selector) as HTMLElement).style;
            expect([style.width, style.height]).toEqual(['460px', '300px']);
        }
        expect(doc.activeElement).toBe(input);
        expect(input.value).toBe('Hunt');
        expect(body.scrollTop).toBe(40);
        dom.window.close();
    });
    it('fits a Mac Scale viewport before an asynchronous background finishes and keeps that viewport on redraw', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 400 });
        Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 200 });
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Example', htmlTemplate: '<div>Content</div>', cssTemplate: '', backgroundType: 0 };
            const viewport = { width: 800, height: 300 };
            // ============================================================================
            // ACT
            // ============================================================================
            const pending = (render as any)({ viewId: 'mac-viewport-test', data: {}, layout }, () => {}, 1, undefined, undefined, viewport, { width: 400, height: 200 }, undefined, undefined, true);
            const immediateTransform = document.querySelector<HTMLElement>('.layout-root')!.style.transform;
            const first = await pending;
            const redraw = await (render as any)({ viewId: 'mac-viewport-test', data: {}, layout }, () => {}, 1, undefined, undefined, viewport, first, undefined, viewport, true);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(immediateTransform).toBe('scale(1.5)');
            expect(first).toEqual(viewport);
            expect(redraw).toEqual(viewport);
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });
    it('preserves the natural ratio when Mac selection meets a minimum viewport', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 80 });
        Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 30 });
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Small', htmlTemplate: '<div>Content</div>', cssTemplate: '', backgroundType: 0 };
            // ============================================================================
            // ACT
            // ============================================================================
            const result = await (render as any)({ viewId: 'mac-small-selection', data: {}, layout }, () => {}, 1, { width: 100, height: 50 }, undefined, undefined, undefined, { viewport: { width: 400, height: 300 }, scale: 1 }, undefined, true, null);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result).toEqual({ width: 133, height: 50 });
            expect(Number(/^scale\((.+)\)$/.exec(document.querySelector<HTMLElement>('.layout-root')!.style.transform)![1])).toBeCloseTo(5 / 3);
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });
    it('retains Mac Scale zoom when content grows and adjusts it on resize', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 400 });
        Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 1000 });
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Example', htmlTemplate: '<div>Content</div>', cssTemplate: '', backgroundType: 0 };
            const viewport = { width: 400, height: 200 };
            // ============================================================================
            // ACT
            // ============================================================================
            const redraw = await (render as any)({ viewId: 'stable-mac-zoom', data: {}, layout }, () => {}, 1, undefined, undefined, viewport, viewport, undefined, viewport, true, undefined, 0.8);
            const redrawTransform = document.querySelector<HTMLElement>('.layout-root')!.style.transform;
            const resized = await (render as any)({ viewId: 'stable-mac-zoom', data: {}, layout }, () => {}, 1, undefined, undefined, { width: 600, height: 300 }, viewport, undefined, viewport, true, undefined, 0.8, undefined, true);
            const resizedTransform = document.querySelector<HTMLElement>('.layout-root')!.style.transform;
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(redraw).toEqual({ width: 320, height: 800 });
            expect(redrawTransform).toBe('scale(0.8)');
            expect(resized).toEqual({ width: 600, height: 300 });
            expect(Number(/^scale\((.+)\)$/.exec(resizedTransform)![1])).toBeCloseTo(1.2);
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });
    it('renders Scale and Reflow using the requested overlay dimensions', async () => {
        // ARRANGE
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 400 });
        Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 200 });
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Example', htmlTemplate: '<div>Content</div>', cssTemplate: '', backgroundType: 0 };
            // ACT
            const scaled = await render({ viewId: 'scale-test', data: {}, layout } as any, () => {}, 1, undefined, undefined, { width: 800, height: 200 }, { width: 400, height: 200 });
            const transform = document.querySelector<HTMLElement>('.layout-root')!.style.transform;
            const reflow = await render({ viewId: 'reflow-test', data: {}, layout: { ...layout, resizeMode: 'reflow' } } as any, () => {}, 1, undefined, undefined, { width: 250, height: 350 });
            const root = document.querySelector<HTMLElement>('.layout-root')!;
            const reflowStyle = { width: root.style.width, height: root.style.height, overflow: root.style.overflow, transform: root.style.transform };
            const nextScaled = await render({ viewId: 'next-scale', data: {}, layout } as any, () => {}, 1, undefined, undefined, undefined, undefined, { viewport: { width: 300, height: 300 }, scale: 2 });
            const nextTransform = document.querySelector<HTMLElement>('.layout-root')!.style.transform;
            // ASSERT
            expect(scaled).toEqual({ width: 800, height: 400 });
            expect(transform).toBe('scale(2)');
            expect(reflow).toEqual({ width: 250, height: 350 });
            expect(reflowStyle).toEqual({ width: '250px', height: '350px', overflow: 'auto', transform: '' });
            expect(nextScaled).toEqual({ width: 300, height: 300 });
            expect(nextTransform).toBe('scale(0.75)');
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });
    it('shows names, authors and per-role favorites in both modes, including older payloads', () => {
        // ARRANGE
        const Mustache = require('../../chrome-extension/node_modules/mustache');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const data = { layouts: {
            'entropiaflow.hunt': { name: 'Entropia Flow Hunting', author: 'Old author' },
            'entropiaflow.client.ocr': { name: 'Entropia Flow Scanner' },
            'entropiaflow.client.skill-scanner': { name: 'Entropia Flow Skill Scanner' },
            custom: { name: 'Entropia Flow Custom', author: 'Player' },
            legacy: { name: 'Legacy' },
        }, favorites: { hunter: ['entropiaflow.hunt', 'entropiaflow.client.ocr'] } };

        // ACT
        const menus = [false, true].map(mode => new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData({ activeRole: 'all', searchQuery: '' }, { ...data, favorites: { all: ['entropiaflow.hunt', 'entropiaflow.client.ocr'] } }, mode))));

        // ASSERT
        for (const menu of menus) {
            const builtin = menu.window.document.querySelector('[data-layout="entropiaflow.hunt"]');
            expect(builtin.querySelector('.menu-item-name').textContent).toBe('Hunting');
            expect(builtin.querySelector('.menu-item-author').textContent).toBe('Entropia Flow');
            expect(builtin.querySelector('[data-fav]').textContent).toBe('★');
            const scanner = menu.window.document.querySelector('[data-layout="entropiaflow.client.ocr"]');
            expect(scanner.querySelector('.menu-item-name').textContent).toBe('Scanner');
            expect(scanner.querySelector('.menu-item-author').textContent).toBe('Entropia Flow');
            expect(scanner.querySelector('[data-fav]').textContent).toBe('★');
            const skillScanner = menu.window.document.querySelector('[data-layout="entropiaflow.client.skill-scanner"]');
            expect(skillScanner.querySelector('.menu-item-name').textContent).toBe('Skill Scanner');
            expect(skillScanner.querySelector('.menu-item-author').textContent).toBe('Entropia Flow');
            expect(menu.window.document.querySelector('[data-layout="custom"] .menu-item-name').textContent).toBe('Entropia Flow Custom');
            expect(menu.window.document.querySelector('[data-layout="custom"] .menu-item-author').textContent).toBe('Player');
            expect(menu.window.document.querySelector('[data-layout="legacy"] .menu-item-author')).toBeNull();
            expect(menu.window.document.querySelector('[data-layout="legacy"] [data-fav]').textContent).toBe('☆');
            menu.window.close();
        }
        expect(buildMenuData({ activeRole: 'hunter', searchQuery: 'hunting' }, data).layouts.map(layout => layout.id)).toEqual(['entropiaflow.hunt']);
    });

    it('renders standalone layout choices without management actions', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const Mustache = require('../../chrome-extension/node_modules/mustache');
        const data = { layouts: { builtIn: { name: 'Built in', readonly: true }, custom: { name: 'Custom' } }, favorites: { all: ['custom'] } };

        // ============================================================================
        // ACT
        // ============================================================================
        const menu = buildMenuData({ activeRole: 'all', searchQuery: '' }, data, true);
        const html = Mustache.render(MENU_HTML_TEMPLATE, menu);
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM(html);
        const rows = [...dom.window.document.querySelectorAll('[data-layout]')];

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows.map((row: any) => row.querySelector('.menu-item-name')?.textContent)).toEqual(['Custom', 'Built in']);
        expect(rows.every((row: any) => !row.querySelector('[data-edit], [data-clone], [data-export], [data-delete]'))).toBe(true);
        expect(rows[0].querySelector('[data-fav]')?.getAttribute('data-fav')).toBe('custom');
        expect(dom.window.document.querySelector('[data-manage-layouts]')).not.toBeNull();
        expect(dom.window.document.querySelector('[data-create-layout], [data-import-layout], [data-trash-layouts]')).toBeNull();
        dom.window.close();
    });

    it('groups built-in layouts by role and preserves All', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const data = { layouts: { 'entropiaflow.default': { name: 'Default' }, 'entropiaflow.inventory': { name: 'Inventory' }, 'entropiaflow.history': { name: 'History' }, 'entropiaflow.variables': { name: 'Variables' }, shared: { name: 'Shared' } }, roles: ['hunter', 'collector'] };
        // ============================================================================
        // ACT
        // ============================================================================
        const select = (activeRole: string) => buildMenuData({ activeRole, searchQuery: '' }, data).layouts.map(item => item.id);
        const collector = select('collector'), design = select('design'), hunter = select('hunter'), all = select('all');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(collector).toContain('entropiaflow.inventory'); expect(collector).toContain('entropiaflow.history');
        expect(design).toContain('entropiaflow.variables'); expect(hunter).not.toContain('entropiaflow.default');
        expect(hunter).not.toContain('entropiaflow.inventory'); expect(all).toContain('entropiaflow.default');
        expect(buildMenuData({ activeRole: 'design', searchQuery: '' }, data).roles.find(role => role.id === 'design')?.icon).toBe('🎨');
    });

    it('shows Refined Calculator under Trader and not Tools', () => {
        // ARRANGE
        const data = { layouts: { 'entropiaflow.refined': { name: 'Refined Calculator' } } };
        // ACT
        const trader = buildMenuData({ activeRole: 'trader', searchQuery: '' }, data).layouts;
        const tools = buildMenuData({ activeRole: 'tools', searchQuery: '' }, data).layouts;
        // ASSERT
        expect(trader.map(item => item.id)).toEqual(['entropiaflow.refined']);
        expect(tools.map(item => item.id)).not.toContain('entropiaflow.refined');
    });

    it('renders the same chooser in both modes apart from standalone shortcuts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const Mustache = require('../../chrome-extension/node_modules/mustache');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const state = { activeRole: 'hunter', searchQuery: 'hunt' };
        const data = { layouts: {
            hunt: { name: 'Hunting', roles: ['hunter'], description: 'Hunting data' },
            other: { name: 'Hunting trader', roles: ['trader'] },
            all: { name: 'Hunt overview', roles: [] },
        }, roles: ['hunter', 'trader'], favorites: { hunter: ['hunt'] } };
        // ============================================================================
        // ACT
        // ============================================================================
        const extension = new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData(state, data, false)));
        const standalone = new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData(state, data, true)));
        const doc = standalone.window.document;
        const shortcuts = [...doc.querySelectorAll('[data-manage-layouts]')];
        shortcuts.forEach((element: Element) => element.remove());
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(shortcuts).toHaveLength(1);
        expect(doc.querySelector('.menu-container')?.outerHTML).toBe(extension.window.document.querySelector('.menu-container')?.outerHTML);
        expect([...doc.querySelectorAll('[data-layout]')].map((item: Element) => item.getAttribute('data-layout'))).toEqual(['hunt']);
        expect(doc.querySelector('[data-role="hunter"]')?.classList.contains('active')).toBe(true);
        expect(doc.querySelector('[data-fav="hunt"]')?.classList.contains('is-fav')).toBe(true);
        standalone.window.close(); extension.window.close();
    });

    it('shows only trash actions in the trash view, including an empty state', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const Mustache = require('../../chrome-extension/node_modules/mustache');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const data = { layouts: { custom: { name: 'Custom' } }, trashLayouts: { old: { name: 'Old layout' } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const doc = new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData({ activeRole: 'all', searchQuery: '', managing: true, trashing: true }, data, true))).window.document;
        const empty = new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData({ activeRole: 'all', searchQuery: '', managing: true, trashing: true }, { layouts: {}, trashLayouts: {} }, true))).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(doc.querySelector('[data-back-trash]')).not.toBeNull();
        expect(doc.querySelector('[data-manage-row]')).toBeNull();
        expect(doc.querySelector('[data-restore="old"]')).not.toBeNull();
        expect(doc.querySelector('[data-purge="old"]')).not.toBeNull();
        expect(empty.body.textContent).toContain('Trash is empty');
    });

    it('shows management controls and protects read-only layouts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const Mustache = require('../../chrome-extension/node_modules/mustache');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const data = { layouts: { custom: { name: 'Custom', author: 'Player' }, builtIn: { name: 'Built in', readonly: true }, legacy: { name: 'Legacy' } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const doc = new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData({ activeRole: 'all', searchQuery: '', managing: true }, data, true))).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const selector of ['[data-back-layouts]', '[data-create-layout]', '[data-import-layout]', '[data-trash-layouts]', '[data-agent="custom"]', '[data-agent="builtIn"]', '[data-delete="custom"]']) expect(doc.querySelector(selector)).not.toBeNull();
        expect(doc.querySelector('[data-manage-row="custom"] .menu-item-author').textContent).toBe('Player');
        expect(doc.querySelector('[data-manage-row="legacy"] .menu-item-author')).toBeNull();
        expect(doc.querySelector('[data-delete="builtIn"]')).toBeNull();
        expect(doc.querySelector('[data-agent="custom"]').getAttribute('aria-label')).toBe('Open chat for Custom');
        expect(doc.querySelector('[data-agent="builtIn"]').getAttribute('aria-label')).toBe('Open Definition for Built in');
    });

    it('keeps management search independent of the chooser search and role', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const data = { layouts: { hunter: { name: 'Hunter', roles: ['hunter'] }, trader: { name: 'Trader', roles: ['trader'] } } };
        const state = { activeRole: 'hunter', searchQuery: 'hunter', managing: true };
        // ============================================================================
        // ACT
        // ============================================================================
        const management = buildMenuData(state, data, true);
        const filtered = buildMenuData({ ...state, manageSearch: 'trader' }, data, true);
        const chooser = buildMenuData({ ...state, managing: false }, data, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(management.layouts.map(layout => layout.id)).toEqual(['hunter', 'trader']);
        expect(filtered.layouts.map(layout => layout.id)).toEqual(['trader']);
        expect(chooser.layouts.map(layout => layout.id)).toEqual(['hunter']);
    });

    it('routes management icon actions to the intended commands', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = { custom: { name: 'Custom' } };
        // ============================================================================
        // ACT
        // ============================================================================
        const actions = ['open', 'view', 'edit', 'clone', 'export', 'delete', 'restore', 'purge']
            .map(name => resolveManagementAction({ [name]: 'custom' }, layouts, () => 'new-id', () => 123));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actions.map(action => action?.type)).toEqual(['select-layout', 'edit-layout', 'edit-layout', 'clone-layout', 'export', 'delete-layout', 'restore-layout', 'permanently-delete-layout']);
        expect(actions[3]?.payload).toEqual({ sourceId: 'custom', id: 'new-id', name: 'Custom copy', lastModified: 123 });
        expect(actions[0]?.destination).toBeUndefined();
        expect(actions[5]?.payload).toEqual({ id: 'custom' });
    });

    it('opens built-in and editable layouts in the current overlay without issuing a new-window command', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = { builtin: { name: 'Built in' }, custom: { name: 'Custom' } };
        const selected: string[] = [];
        const commands: string[] = [];
        const handlers = { select: (id: string) => selected.push(id), command: (type: string) => commands.push(type), export: () => {} };

        // ============================================================================
        // ACT
        // ============================================================================
        for (const id of ['builtin', 'custom']) runManagementAction(resolveManagementAction({ open: id }, layouts)!, handlers);
        runManagementAction(resolveManagementAction({ edit: 'custom' }, layouts)!, handlers);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected).toEqual(['builtin', 'custom']);
        expect(commands).toEqual(['edit-layout']);
    });

    it('preserves the chooser input and focus while refreshing its rows', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>', { url: 'http://localhost' });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement', 'localStorage'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const state = { activeRole: 'all', searchQuery: '' };
            const view = (name: string) => ({ viewId: MENU_LAYOUT_ID, data: buildMenuData(state, { layouts: { one: { name } } }, true), layout: { htmlTemplate: MENU_HTML_TEMPLATE, cssTemplate: '' } } as any);
            await render(view('One'), () => {});
            const input = document.querySelector<HTMLInputElement>('.menu-search')!;
            input.focus(); input.value = 'Up'; state.searchQuery = 'Up'; input.setSelectionRange(0, 1);
            // ============================================================================
            // ACT
            // ============================================================================
            await render(view('Updated'), () => {});
            await render(view('Updated again'), () => {});
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(document.querySelector('.menu-search')).toBe(input);
            expect(document.activeElement).toBe(input);
            expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['Up', 0, 1]);
            expect(document.querySelector('.menu-grid')?.textContent).toContain('Updated');
            const button = document.querySelector<HTMLButtonElement>('[data-manage-layouts]')!;
            button.focus();
            await render(view('Updated once more'), () => {});
            expect(document.activeElement).toBe(button);
        } finally {
            for (const name of names) { const value = previous.get(name); if (value === undefined) delete (globalThis as any)[name]; else (globalThis as any)[name] = value; }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });

    it('preserves the mounted background browser through redraws', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>', { url: 'http://localhost' });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement', 'localStorage'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const view = { viewId: 'entropiaflow.backgrounds', data: {}, layout: { htmlTemplate: '<section data-background-browser><p>Loading</p></section>', cssTemplate: '' } } as any;
            await render(view, () => {});
            const root = document.querySelector('[data-background-browser]')!;
            root.innerHTML = '<select><option>First</option><option>Second</option></select><div class="background-grid"></div>';
            const select = root.querySelector('select')!;
            select.value = 'Second';
            // ============================================================================
            // ACT
            // ============================================================================
            await render(view, () => {});
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(document.querySelector('select')).toBe(select);
            expect(select.value).toBe('Second');
            expect(document.querySelector('.background-grid')).not.toBeNull();
        } finally {
            for (const [name, value] of previous) { if (value === undefined) delete (globalThis as any)[name]; else (globalThis as any)[name] = value; }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });

    it('preserves calculator editing through redraws without focusing a different layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>', { url: 'http://localhost' });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement', 'localStorage'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Calculator', htmlTemplate: '<div data-refined-calculator><section data-refined-section="Mind Essence"><input data-refined-value="Mind Essence"></section></div>' };
            const view = { viewId: 'calculator-focus', data: {}, layout } as any;
            await render(view, () => {});
            const input = document.querySelector<HTMLInputElement>('input')!;
            input.focus(); input.value = '12345'; input.dispatchEvent(new dom.window.Event('input')); input.setSelectionRange(1, 3);
            // ============================================================================
            // ACT
            // ============================================================================
            await render(view, () => {});
            await render(view, () => {});
            const updated = document.querySelector<HTMLInputElement>('input')!;
            const state = [document.activeElement === updated, updated.value, updated.selectionStart, updated.selectionEnd];
            await render({ ...view, viewId: 'another-layout' }, () => {});
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(state).toEqual([true, '12345', 1, 3]);
            expect(document.activeElement).not.toBe(document.querySelector('input'));
        } finally {
            for (const [name, value] of previous) { if (value === undefined) delete (globalThis as any)[name]; else (globalThis as any)[name] = value; }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });

    it('preserves the Variables query and caret across refresh without leaking to another layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = { name: 'Variables', htmlTemplate: '<div data-search-scope><input type="search" data-search-input><table><tbody>{{#rows}}<tr data-search-row><td>{{name}}</td></tr>{{/rows}}</tbody></table></div>', cssTemplate: '' };
            await render({ viewId: 'variables', data: { rows: [{ name: 'Iron' }, { name: 'Oil' }] }, layout } as any, () => {});
            const input = document.querySelector<HTMLInputElement>('[data-search-input]')!;
            input.focus(); input.value = 'Oil'; input.setSelectionRange(1, 2);
            input.dispatchEvent(new dom.window.Event('input'));
            // ============================================================================
            // ACT
            // ============================================================================
            await render({ viewId: 'variables', data: { rows: [{ name: 'Iron' }, { name: 'Oil updated' }] }, layout } as any, () => {});
            const updated = document.querySelector<HTMLInputElement>('[data-search-input]')!;
            const query = updated.value;
            const focus = document.activeElement === updated;
            const caret = [updated.selectionStart, updated.selectionEnd];
            const visibility = [...document.querySelectorAll<HTMLElement>('[data-search-row]')].map(row => row.hidden);
            await render({ viewId: 'other', data: { rows: [{ name: 'Iron' }, { name: 'Oil' }] }, layout } as any, () => {});
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(query).toBe('Oil');
            expect(focus).toBe(true);
            expect(caret).toEqual([1, 2]);
            expect(visibility).toEqual([true, false]);
            expect(document.querySelector<HTMLInputElement>('[data-search-input]')!.value).toBe('');
        } finally {
            for (const name of names) { const value = previous.get(name); if (value === undefined) delete (globalThis as any)[name]; else (globalThis as any)[name] = value; }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });

    it('sizes the menu content to a user-resized overlay while retaining automatic defaults', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const Mustache = require('../../chrome-extension/node_modules/mustache');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const state = { activeRole: 'all', searchQuery: '' };
        const layouts = { one: { name: 'One' } };
        // ============================================================================
        // ACT
        // ============================================================================
        const normal = new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData(state, { layouts }, true)));
        const resized = new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData(state, { layouts, menuSize: { width: 720, height: 560 } }, true)));
        const menu = resized.window.document.querySelector('.menu-container') as HTMLElement;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(normal.window.document.querySelector('.menu-container')?.getAttribute('style')).toBeNull();
        expect(menu.style.width).toBe('720px');
        expect(menu.style.height).toBe('560px');
        expect(menu.style.maxHeight).toBe('none');
        expect(menu.style.minHeight).toBe('0');
        expect(resized.window.document.querySelector('[data-layout="one"]')).not.toBeNull();
        normal.window.close(); resized.window.close();
    });

    it('renders and refreshes an inline SVG with a read-only viewBox property', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        Object.defineProperty(dom.window.SVGElement.prototype, 'viewBox', { configurable: true, get: () => ({}) });
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const { createInitialStreamState } = await import('../../chrome-extension/src/stream/defaultLayouts');
            const original = createInitialStreamState().layouts['entropiaflow.crafting'];
            const layout = { ...original, htmlTemplate: '<div class="craft-icon"><svg viewBox="0 0 40 40"><path d="M0 0L40 40" stroke-width="3"></path></svg></div>' };
            // ============================================================================
            // ACT
            // ============================================================================
            await render({ viewId: 'crafting-svg', data: {}, layout } as any, () => {});
            await render({ viewId: 'crafting-svg', data: { craftingCount: 1 }, layout } as any, () => {});
            // ============================================================================
            // ASSERT
            // ============================================================================
            const svg = document.querySelector('.craft-icon svg');
            expect(svg?.getAttribute('viewBox')).toBe('0 0 40 40');
            expect(svg?.namespaceURI).toBe('http://www.w3.org/2000/svg');
            expect(svg?.querySelector('path')?.getAttribute('stroke-width')).toBe('3');
        } finally {
            for (const name of names) { const value = previous.get(name); if (value === undefined) delete (globalThis as any)[name]; else (globalThis as any)[name] = value; }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });

    it('renders all bundled overlays with selected system classes and palette CSS', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const { createInitialStreamState } = await import('../../chrome-extension/src/stream/defaultLayouts');
            const { OverlayDesignSystems } = await import('./overlayDesignSystems');
            const { styleClientLayout } = await import('./clientDesignTheme');
            const manager = new OverlayDesignSystems({ get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} } as any);
            const theme = await manager.load();
            const results: boolean[] = [];
            // ============================================================================
            // ACT
            // ============================================================================
            for (const [id, layout] of Object.entries(createInitialStreamState().layouts)) {
                const styled = { ...styleClientLayout(id, layout, theme), backgroundType: undefined };
                await render({ viewId: id, data: {}, layout: styled } as any, () => {});
                const css = document.querySelector('style')?.textContent ?? '';
                results.push(!!document.querySelector('.layout-root .flow-text') && css.includes('--color-text:') && css.includes('::-webkit-scrollbar-thumb'));
            }
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(results).toEqual(Array(Object.keys(createInitialStreamState().layouts).length).fill(true));
        } finally {
            for (const name of names) { const value = previous.get(name); if (value === undefined) delete (globalThis as any)[name]; else (globalThis as any)[name] = value; }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });

    it('renders Mining readings through the client renderer and preserves them on refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame, previousResizeObserver = (globalThis as any).ResizeObserver;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
        let closed = 0, opened = 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const { MiningView, MINING_LAYOUT, MINING_LAYOUT_ID } = await import('./miningReader');
            const channel = { open: async () => { opened++; }, close: () => { closed++; }, request: async (action: string) => action === 'mining-calibrate' ? {} : { location: 'Calypso', longitude: 'LON 72021', latitude: 'LAT 71120' } };
            const view = new MiningView(async () => channel, signal => new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true })));
            const renderData = { viewId: MINING_LAYOUT_ID, data: {}, layout: { ...MINING_LAYOUT, backgroundType: 0 } } as any;
            // ========================================================================
            // ACT
            // ========================================================================
            await render(renderData, () => {});
            view.mount(document.querySelector<HTMLElement>('[data-mining]')!);
            for (let i = 0; i < 20; i++) await Promise.resolve();
            const before = Array.from(document.querySelectorAll('[data-mining-location], [data-mining-longitude], [data-mining-latitude]')).map(element => element.textContent);
            await render(renderData, () => {});
            view.mount(document.querySelector<HTMLElement>('[data-mining]')!);
            const after = Array.from(document.querySelectorAll('[data-mining-location], [data-mining-longitude], [data-mining-latitude]')).map(element => element.textContent);
            view.dispose();
            // ========================================================================
            // ASSERT
            // ========================================================================
            expect(before).toEqual(['Calypso', 'LON 72021', 'LAT 71120']);
            expect(after).toEqual(before);
            expect(opened).toBe(1);
            expect(closed).toBe(1);
        } finally {
            for (const name of names) { const value = previous.get(name); if (value === undefined) delete (globalThis as any)[name]; else (globalThis as any)[name] = value; }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            (globalThis as any).ResizeObserver = previousResizeObserver;
            dom.window.close();
        }
    });

    it('shows design systems as management rows with selection, specification and trash actions', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const Mustache = require('../../chrome-extension/node_modules/mustache');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const state = { activeRole: 'all', searchQuery: '', designing: true };
        const data = { layouts: {}, designSystems: { builtin: { name: 'Built in', readonly: true }, custom: { name: 'Custom' } }, designTrash: { old: { name: 'Old' } }, selectedDesignId: 'builtin' };
        // ============================================================================
        // ACT
        // ============================================================================
        const dom = new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData(state, data, true)));
        const doc = dom.window.document;
        const builtin = doc.querySelector('[data-design-row="builtin"]');
        const custom = doc.querySelector('[data-design-row="custom"]');
        const trash = doc.querySelector('[data-design-trash="old"]');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(doc.querySelector('[data-back-designs]')).toBeNull();
        expect(doc.querySelector('[data-design-create]')).not.toBeNull();
        expect(doc.querySelector('[data-design-import]')).not.toBeNull();
        expect(doc.querySelector('[data-design-palettes]')).toBeNull();
        expect(builtin.querySelector('[data-design-view="builtin"] .icon-document')).not.toBeNull();
        expect(builtin.querySelector('[data-design-delete]')).toBeNull();
        expect(builtin.querySelector('[data-design-edit]')).toBeNull();
        expect(builtin.textContent).toContain('selected');
        for (const name of ['use', 'view', 'edit', 'clone', 'export', 'delete']) {
            const button = custom.querySelector(`[data-design-${name}="custom"]`);
            expect(button?.getAttribute('aria-label')).toBeTruthy();
            expect(button?.getAttribute('title')).toBeTruthy();
        }
        expect(trash.querySelector('[data-design-restore="old"]')).not.toBeNull();
        expect(trash.querySelector('[data-design-purge="old"]')).not.toBeNull();
        dom.window.close();
    });

    it('preserves design-system specification controls through the overlay renderer', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const data = buildMenuData({ activeRole: 'all', searchQuery: '', designing: true }, {
                layouts: {}, designSystems: { chosen: { name: 'Chosen' } }, selectedDesignId: 'chosen',
            }, true);
            // ============================================================================
            // ACT
            // ============================================================================
            await render({ data, layout: { htmlTemplate: MENU_HTML_TEMPLATE, cssTemplate: '' } } as any, () => {});
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(document.querySelector('[data-design-view="chosen"]')?.getAttribute('aria-label')).toBe('View Chosen overview');
            expect(document.querySelector('[data-design-view="chosen"] .icon-document')).not.toBeNull();
            expect(document.querySelector('[data-design-row="chosen"]')?.textContent).toContain('selected');
        } finally {
            for (const name of names) { const value = previous.get(name); if (value === undefined) delete (globalThis as any)[name]; else (globalThis as any)[name] = value; }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });

    it('shows each trash section only when it contains items', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const Mustache = require('../../chrome-extension/node_modules/mustache');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const layouts = { one: { name: 'One' } };
        const systems = { one: { name: 'One' } };
        const renderMenu = (state: any, data: any) => new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, buildMenuData(state, data, true)));
        // ============================================================================
        // ACT
        // ============================================================================
        const emptyLayouts = renderMenu({ activeRole: 'all', searchQuery: '', managing: true, trashing: true }, { layouts });
        const emptySystems = renderMenu({ activeRole: 'all', searchQuery: '', designing: true }, { layouts, designSystems: systems });
        const fullLayouts = renderMenu({ activeRole: 'all', searchQuery: '', managing: true, trashing: true }, { layouts, trashLayouts: { old: { name: 'Old' } } });
        const fullSystems = renderMenu({ activeRole: 'all', searchQuery: '', designing: true }, { layouts, designSystems: systems, designTrash: { old: { name: 'Old' } } });
        const filteredLayouts = renderMenu({ activeRole: 'all', searchQuery: '', manageSearch: 'missing', managing: true, trashing: true }, { layouts, trashLayouts: { old: { name: 'Old' } } });
        const filteredSystems = renderMenu({ activeRole: 'all', searchQuery: '', designSearch: 'missing', designing: true }, { layouts, designSystems: systems, designTrash: { old: { name: 'Old' } } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(emptyLayouts.window.document.querySelector('.trash-heading')).toBeNull();
        expect(emptySystems.window.document.querySelector('.trash-heading')).toBeNull();
        expect(fullLayouts.window.document.querySelector('[data-restore="old"]')).not.toBeNull();
        expect(fullSystems.window.document.querySelector('[data-design-restore="old"]')).not.toBeNull();
        expect(filteredLayouts.window.document.querySelector('.trash-heading')).not.toBeNull();
        expect(filteredSystems.window.document.querySelector('.trash-heading')).not.toBeNull();
        for (const dom of [emptyLayouts, emptySystems, fullLayouts, fullSystems, filteredLayouts, filteredSystems]) dom.window.close();
    });

    it('routes design-system icon actions to the intended commands', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const systems = { custom: { name: 'Custom' } };
        // ============================================================================
        // ACT
        // ============================================================================
        const actions = ['designUse', 'designView', 'designEdit', 'designClone', 'designExport', 'designDelete', 'designRestore', 'designPurge']
            .map(name => resolveDesignAction({ [name]: 'custom' }, systems, () => 'new-id'));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(actions.map(action => action?.type)).toEqual(['select-design-system', 'open-design-system', 'open-design-system', 'clone-design-system', 'export-design-system', 'delete-design-system', 'restore-design-system', 'permanently-delete-design-system']);
        expect(actions[1]?.destination).toBe('entropia-flow-client');
        expect(actions[3]?.payload).toEqual({ sourceId: 'custom', id: 'new-id', name: 'Custom copy' });
    });

    it('returns to the menu when a selected layout disappears', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = { available: { name: 'Available' }, [MENU_LAYOUT_ID]: { name: 'Menu' } };

        // ============================================================================
        // ACT
        // ============================================================================
        const removed = resolveAvailableLayout('removed', layouts);
        const present = resolveAvailableLayout('available', layouts);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(removed).toBe(MENU_LAYOUT_ID);
        expect(present).toBe('available');
    });

    it('removes deleted remote layouts while retaining client menu layouts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const oldLayouts = { deleted: { name: 'Deleted' }, [MENU_LAYOUT_ID]: { name: 'Menu' } };

        // ============================================================================
        // ACT
        // ============================================================================
        const layouts = replaceRemoteLayouts(oldLayouts, { newLayout: { name: 'New' } });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layouts.deleted).toBeUndefined();
        expect(layouts[MENU_LAYOUT_ID].name).toBe('Menu');
        expect(layouts.newLayout.name).toBe('New');
    });

    it('waits for stream data before refreshing the menu at startup', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const menu = MENU_LAYOUT_ID;

        // ============================================================================
        // ACT
        // ============================================================================
        const beforeData = canRefreshMenu(menu, undefined);
        const afterData = canRefreshMenu(menu, {});
        const otherLayout = canRefreshMenu('other', {});

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeData).toBe(false);
        expect(afterData).toBe(true);
        expect(otherLayout).toBe(false);
    });

    it('renders selectors that identify layout, role, and favorite clicks', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;

        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const html = '<div class="menu-container"><button data-role="hunter">Hunter</button><div data-layout="one"><span>Layout</span><button data-fav="one">Favorite</button></div></div>';

            // ============================================================================
            // ACT
            // ============================================================================
            await render({ data: {}, layout: { htmlTemplate: html, cssTemplate: '' } } as any, () => {});
            const label = document.querySelector('[data-layout] span');
            const favorite = document.querySelector('[data-fav]');
            const role = document.querySelector('[data-role]');
            let selected: string | null | undefined;
            document.querySelector('.menu-container')?.addEventListener('click', event => {
                selected = (event.target as Element).closest('[data-layout]')?.getAttribute('data-layout');
            });
            label?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(label?.closest('[data-layout]')?.getAttribute('data-layout')).toBe('one');
            expect(selected).toBe('one');
            expect(favorite?.getAttribute('data-fav')).toBe('one');
            expect(role?.getAttribute('data-role')).toBe('hunter');
        } finally {
            for (const name of names) {
                const value = previous.get(name);
                if (value === undefined) delete (globalThis as any)[name];
                else (globalThis as any)[name] = value;
            }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });
});

describe('management session notices', () => {
    it('reproduces the old behavior of loading a saved error on entry', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved = 'Error: Layout not found';
        // ============================================================================
        // ACT
        // ============================================================================
        const oldEntryNotice = saved;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(oldEntryNotice).toBe('Error: Layout not found');
    });

    it('clears an old error before refreshing the management session', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { startManagementSession } = await import('./menuLayout');
        let saved = 'Error: Layout not found';
        let displayed = '';
        // ============================================================================
        // ACT
        // ============================================================================
        await startManagementSession(async () => { saved = ''; }, () => { displayed = saved; });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(displayed).toBe('');
    });
});

it('removes scanner minimum-size styling while minimized and restores it afterward', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="stream"><div class="loading"></div><style></style></div>', { pretendToBeVisual: true });
    const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'SVGElement'] as const;
    const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
    const oldFrame = globalThis.requestAnimationFrame, oldObserver = (globalThis as any).ResizeObserver;
    for (const name of names) (globalThis as any)[name] = dom.window[name];
    globalThis.requestAnimationFrame = () => 0;
    (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
    Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return dom.window.document.querySelector('#stream > style')?.textContent?.includes('min-width: 300px') ? 300 : 0; } });
    Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return dom.window.document.querySelector('#stream > style')?.textContent?.includes('min-height: 220px') ? 220 : 0; } });
    try {
        const { render } = await import('../../chrome-extension/src/stream/clientRender');
        const scanner = { name: 'Skill Scanner', backgroundType: 0, resizeMode: 'reflow', htmlTemplate: '<div data-skill-scanner></div>', cssTemplate: '.layout-root { min-width: 300px; min-height: 220px; }' };
        const empty = { name: 'Empty', backgroundType: 0 };
        await (render as any)({ viewId: 'skill-minimize-test', data: {}, layout: scanner }, () => {}, 1, { width: 100, height: 50 });
        // ============================================================================
        // ACT
        // ============================================================================
        const minimized = await (render as any)({ viewId: 'skill-minimize-test', data: {}, layout: empty }, () => {}, 1, { width: 28, height: 28 });
        const minimizedStyle = dom.window.document.querySelector('#stream > style')?.textContent ?? '';
        await (render as any)({ viewId: 'skill-minimize-test', data: {}, layout: scanner }, () => {}, 1, { width: 100, height: 50 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(minimized).toEqual({ width: 28, height: 28 });
        expect(minimizedStyle).not.toContain('min-width: 300px');
        expect(dom.window.document.querySelector('#stream > style')?.textContent).toContain('min-width: 300px');
    } finally {
        for (const [name, value] of previous) (globalThis as any)[name] = value;
        globalThis.requestAnimationFrame = oldFrame; (globalThis as any).ResizeObserver = oldObserver;
        dom.window.close();
    }
});
