import { describe, expect, it } from 'bun:test';
import { buildMenuData, resolveAvailableLayout, replaceRemoteLayouts, canRefreshMenu, MENU_LAYOUT_ID, MENU_HTML_TEMPLATE } from './menuLayout';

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
