import { describe, expect, it } from 'bun:test';
import { buildMenuData, resolveAvailableLayout, replaceRemoteLayouts, canRefreshMenu, MENU_LAYOUT_ID, MENU_HTML_TEMPLATE, resolveManagementAction } from './menuLayout';

describe('layout menu rendering', () => {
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
        expect(dom.window.document.querySelector('[data-create-layout]')).toBeNull();
        dom.window.close();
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
        const shortcuts = [...doc.querySelectorAll('[data-manage-layouts], [data-design-systems]')];
        shortcuts.forEach((element: Element) => element.remove());
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(shortcuts).toHaveLength(2);
        expect(doc.querySelector('.menu-container')?.outerHTML).toBe(extension.window.document.querySelector('.menu-container')?.outerHTML);
        expect([...doc.querySelectorAll('[data-layout]')].map((item: Element) => item.getAttribute('data-layout'))).toEqual(['hunt', 'all']);
        expect(doc.querySelector('[data-role="hunter"]')?.classList.contains('active')).toBe(true);
        expect(doc.querySelector('[data-fav="hunt"]')?.classList.contains('is-fav')).toBe(true);
        standalone.window.close(); extension.window.close();
    });

    it('shows management rows and appropriate icon actions including trash', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const Mustache = require('../../chrome-extension/node_modules/mustache');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const data = { layouts: { builtIn: { name: 'Built in', readonly: true, roles: ['trader'] }, custom: { name: 'Custom' } }, trashLayouts: { old: { name: 'Old layout' } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const menu = buildMenuData({ activeRole: 'hunter', searchQuery: '', managing: true }, data, true);
        const dom = new JSDOM(Mustache.render(MENU_HTML_TEMPLATE, menu));
        const doc = dom.window.document;
        const builtin = doc.querySelector('[data-manage-row="builtIn"]');
        const custom = doc.querySelector('[data-manage-row="custom"]');
        const trashed = doc.querySelector('[data-trash-row="old"]');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(doc.querySelector('[data-back-layouts]')).not.toBeNull();
        expect(doc.querySelector('[data-create-layout]')).not.toBeNull();
        expect(doc.querySelector('[data-import-layout]')).not.toBeNull();
        expect(builtin.querySelector('[data-view="builtIn"]')).not.toBeNull();
        expect(builtin.querySelector('[data-delete]')).toBeNull();
        expect(builtin.querySelector('[data-edit]')).toBeNull();
        for (const action of ['open', 'edit', 'clone', 'export', 'delete']) {
            const button = custom.querySelector(`[data-${action}="custom"]`);
            expect(button?.getAttribute('aria-label')).toBeTruthy();
            expect(button?.getAttribute('title')).toBeTruthy();
        }
        expect(trashed.querySelector('[data-restore="old"]')).not.toBeNull();
        expect(trashed.querySelector('[data-purge="old"]')).not.toBeNull();
        dom.window.close();
    });

    it('preserves management actions and labels through the overlay renderer', async () => {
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
            const data = buildMenuData({ activeRole: 'all', searchQuery: '', managing: true }, {
                layouts: { custom: { name: 'My layout' } }, trashLayouts: { old: { name: 'Old' } },
            }, true);
            // ============================================================================
            // ACT
            // ============================================================================
            await render({ data, layout: { htmlTemplate: MENU_HTML_TEMPLATE, cssTemplate: '' } } as any, () => {});
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(document.querySelector('[data-edit="custom"]')?.getAttribute('aria-label')).toBe('Edit My layout');
            expect(document.querySelector('[data-purge="old"]')?.getAttribute('title')).toBe('Permanently delete Old');
            expect(document.querySelector('[data-import-layout]')?.textContent).toBe('Import');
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
        expect(actions.map(action => action?.type)).toEqual(['open-layout-overlay', 'edit-layout', 'edit-layout', 'clone-layout', 'export', 'delete-layout', 'restore-layout', 'permanently-delete-layout']);
        expect(actions[3]?.payload).toEqual({ sourceId: 'custom', id: 'new-id', name: 'Custom copy', lastModified: 123 });
        expect(actions[0]?.destination).toBe('entropia-flow-client');
        expect(actions[5]?.payload).toEqual({ id: 'custom' });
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
