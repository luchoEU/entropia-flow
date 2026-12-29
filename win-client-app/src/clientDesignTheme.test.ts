import refinedFixture from '../../chrome-extension/src/stream/fixtures/refined-calculator.fixture.json';
import { exportToSavedLayout } from '../../chrome-extension/src/stream/data.convert';
import { describe, expect, it } from 'bun:test';
import { applyDocumentTheme, buildClientTheme, decorateBundledLayout, paletteNotice, styleClientLayout, themeCss, themedSpecification, designSystemSpecification, watchClientDesignTheme } from './clientDesignTheme';
import { OverlayDesignSystems } from './overlayDesignSystems';
import { StandaloneStorage } from './standaloneStorage';
import { createInitialStreamState } from '../../chrome-extension/src/stream/defaultLayouts';
import { executeLayoutJavaScript } from '../../chrome-extension/src/background/client/formulaJavaScript';
import { prepareOwnedVirtual } from '../../chrome-extension/src/stream/ownedVirtual';
import { designSystemLayout } from './menuLayout';

describe('client layout design system', () => {
    it('renders design-system management from ordinary stream data', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = designSystemLayout();
        const data = { designSystemData: { systems: [{ id: 'one', name: 'One', readonly: false }], trash: [{ id: 'old', name: 'Old' }], selectedId: 'one' } };
        // ============================================================================
        // ACT
        // ============================================================================
        const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript, data).map(value => [value.name, value.value])) as any;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.readonly).toBe(false);
        expect(layout.htmlTemplate).not.toContain('data-design-manager-layout');
        expect(layout.htmlTemplate).toContain('data-stream-action="design-select"');
        expect(values.designView.systems).toEqual([expect.objectContaining({ id: 'one', selected: true })]);
        expect(values.designView.trash).toEqual([expect.objectContaining({ id: 'old' })]);
    });
    it('keeps virtualization active after decorating the built-in owned items layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const id = 'entropiaflow.trader-owned-items';
        const layout = decorateBundledLayout(id, createInitialStreamState().layouts[id]);
        const rows = Array.from({ length: 500 }, (_, i) => ({ n: `item ${i}`, c: 'storage' }));
        const groups = [{ name: 'storage', rows }];
        // ============================================================================
        // ACT
        // ============================================================================
        const prepared = [false, true].map(tree => prepareOwnedVirtual(`styled-${tree}`, { layout, data: { ownedView: { rows, groups, tree } }, viewId: id } as any));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.htmlTemplate).toContain('class="trader-owned flow-text"');
        for (const result of prepared) expect(result.layout.htmlTemplate).toContain('data-owned-virtual-body');
        expect((prepared[0].data.ownedView as any).rows.length).toBeLessThan(60);
        expect((prepared[1].data.ownedView as any).groups[0].rows.length).toBeLessThan(60);
    });
    it('notifies each overlay when its background has no matching palette', async () => {
        // ARRANGE
        const manager = new OverlayDesignSystems({ get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} } as any);
        const state = await manager.load();
        const system = state.systems[state.selectedId];
        system.palettes.forEach(palette => { palette.suitableFor = ['light']; });
        // ACT / ASSERT
        expect(paletteNotice(state, 0)).toBe('');
        expect(paletteNotice(state, 1)).toContain('No matching palette');
        expect(paletteNotice(state, 999)).toBe('');
    });
    it('uses shared design-system components for the refined calculator', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = exportToSavedLayout(refinedFixture as any);
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const data = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { inventoryMarkups: {} }).map(item => [item.name, item.value]));
        const dom = new JSDOM(require('../../chrome-extension/node_modules/mustache').render(layout.htmlTemplate!, data));
        // ============================================================================
        // ACT
        // ============================================================================
        const doc = dom.window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(doc.querySelectorAll('button.flow-button')).toHaveLength(3);
        expect(doc.querySelectorAll('h1.flow-heading, h2.flow-heading')).toHaveLength(2);
        expect(doc.querySelectorAll('label.flow-label')).toHaveLength(4);
        expect(doc.querySelectorAll('[role="status"].flow-status')).toHaveLength(1);
        expect(layout.cssTemplate).toContain('var(--color-surface');
        expect(layout.cssTemplate).toContain('var(--color-accent');
        dom.window.close();
    });

    it('applies a changed design system and palette to the refined controls', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems({ get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} } as any);
        const state = await manager.load();
        const custom = structuredClone(state.systems[state.selectedId]);
        custom.id = 'custom-refined';
        custom.css += '\n.flow-button-label{letter-spacing:3px}';
        state.systems[custom.id] = custom;
        state.selectedId = custom.id;
        state.layoutPalettes['entropiaflow.history'] = 'light';
        const layout = { ...exportToSavedLayout(refinedFixture as any), backgroundType: 0 };
        // ============================================================================
        // ACT
        // ============================================================================
        const themed = styleClientLayout('entropiaflow.history', layout, state);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(themed.cssTemplate).toContain('--color-surface:#ffffff');
        expect(themed.cssTemplate).toContain('.flow-button-label{letter-spacing:3px}');
        expect(themed.htmlTemplate).toContain('class="flow-button-label"');
        expect(themed.backgroundType).toBe(layout.backgroundType);
    });

    it('uses the selected system and the relevant palette without changing saved state', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, unknown>();
        const area = { get: async (key: string) => structuredClone(records.get(key)), set: async (key: string, value: unknown) => { records.set(key, structuredClone(value)); }, remove: async () => {}, clear: async () => {} };
        const manager = new OverlayDesignSystems(area as any);
        const state = await manager.load();
        const original = structuredClone(state);
        state.layoutPalettes['entropiaflow.hunt'] = 'light';
        // ============================================================================
        // ACT
        // ============================================================================
        const layoutTheme = buildClientTheme(state, 'entropiaflow.hunt', 0);
        const menuTheme = buildClientTheme(state);
        const backgroundTheme = buildClientTheme(state, 'unassigned', 0);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layoutTheme.variables['--color-surface']).toBe('#ffffff');
        expect(menuTheme.variables['--color-surface']).toBe('#202b3a');
        expect(backgroundTheme.variables['--color-surface']).toBe('#ffffff');
        expect(layoutTheme.css).toContain('.flow-panel');
        expect(state.systems).toEqual(original.systems);
    });

    it('adds shared component styling to each built-in without modifying the stored layout', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = createInitialStreamState().layouts;
        const original = structuredClone(layouts);
        // ============================================================================
        // ACT
        // ============================================================================
        const rendered = Object.entries(layouts).map(([id, layout]) => decorateBundledLayout(id, layout));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rendered).toHaveLength(Object.keys(layouts).length);
        expect(rendered.every(layout => layout.htmlTemplate?.includes('flow-text'))).toBe(true);
        expect(rendered.every(layout => layout.cssTemplate?.includes('var(--color-'))).toBe(true);
        expect(layouts).toEqual(original);
        expect(decorateBundledLayout('custom', { name: 'Custom', htmlTemplate: '<p>Mine</p>' } as any).htmlTemplate).toBe('<p>Mine</p>');
    });

    it('applies the selected system to a layout-style document without modifying its contents', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<html><head></head><body><main class="flow-panel"><button class="flow-button">Edit</button></main></body></html>');
        const manager = new OverlayDesignSystems({ get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} } as any);
        const state = await manager.load();
        const selected = structuredClone(state.systems[state.selectedId]);
        selected.id = 'custom'; selected.css += '\n.flow-button{border-radius:17px}';
        state.systems.custom = selected; state.selectedId = 'custom';
        // ============================================================================
        // ACT
        // ============================================================================
        applyDocumentTheme(dom.window.document, buildClientTheme(state));
        // ============================================================================
        // ASSERT
        // ============================================================================
        const style = dom.window.document.getElementById('client-design-theme')!;
        expect(style.textContent).toContain('--color-surface:#202b3a');
        expect(style.textContent).toContain('border-radius:17px');
        expect(dom.window.document.querySelector('.flow-button')?.textContent).toBe('Edit');
        dom.window.close();
    });


    it('themes specification content without changing the saved source', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM();
        const manager = new OverlayDesignSystems({ get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} } as any);
        const theme = buildClientTheme(await manager.load());
        const source = '<!doctype html><html><body><h1>Original</h1></body></html>';
        // ============================================================================
        // ACT
        // ============================================================================
        const themed = themedSpecification(source, theme, new dom.window.DOMParser());
        const parsed = new dom.window.DOMParser().parseFromString(themed, 'text/html');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(parsed.body.classList.contains('flow-panel')).toBe(true);
        expect(parsed.body.textContent).toContain('Original');
        expect(parsed.querySelector('style')?.textContent).toContain('--color-surface');
        expect(parsed.querySelector('style')?.textContent).toContain('::-webkit-scrollbar-thumb');
        expect(source).not.toContain('flow-panel');
        dom.window.close();
    });


    it('themes the sandboxed design preview and removes only a duplicated leading name', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM();
        const parser = new dom.window.DOMParser();
        const source = '<h1>Entropia Flow</h1><p>Keep this specification</p><h2>Details</h2>';
        const theme = { variables: { '--color-surface': '#112233', '--color-text-muted': '#aabbcc', '--color-accent': '#123456' }, css: '.example{color:red}' };

        // ============================================================================
        // ACT
        // ============================================================================
        const result = parser.parseFromString(designSystemSpecification(source, 'Entropia Flow', theme, parser), 'text/html');
        const other = parser.parseFromString(designSystemSpecification('<h1>Unique heading</h1><p>Text</p>', 'Entropia Flow', theme, parser), 'text/html');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.querySelector('h1')).toBeNull();
        expect(result.body.textContent).toContain('Keep this specification');
        expect(result.querySelector('h2')?.textContent).toBe('Details');
        expect(other.querySelector('h1')?.textContent).toBe('Unique heading');
        expect(result.querySelector('style')?.textContent).toContain('::-webkit-scrollbar-thumb');
        expect(result.querySelector('style')?.textContent).toContain('--color-surface:#112233');
        expect(source).toContain('<h1>Entropia Flow</h1>');
        dom.window.close();
    });

    it('omits a legacy mockup section from the preview while retaining the saved specification and reference', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM();
        const parser = new dom.window.DOMParser();
        const source = '<h1>Design</h1><p>Purpose</p><h2>Mockup</h2><section><p>Example composition</p></section><h2>Notes</h2><p>Keep this</p>';
        const theme = { variables: { '--color-text': '#ffffff' }, css: '' };
        const system = { palettes: [{ id: 'one', name: 'One', colors: { '--color-text': '#ffffff' } }], exampleMarkup: '<button class="flow-button">Real button</button>' };

        // ============================================================================
        // ACT
        // ============================================================================
        const preview = designSystemSpecification(source, 'Design', theme, parser, system);
        const doc = parser.parseFromString(preview, 'text/html');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(doc.body.textContent).not.toContain('Example composition');
        expect([...doc.querySelectorAll('h2')].map(heading => heading.textContent)).not.toContain('Mockup');
        expect(doc.body.textContent).toContain('Purpose');
        expect(doc.body.textContent).toContain('Keep this');
        expect(doc.querySelector('[data-palette="one"]')).not.toBeNull();
        expect(doc.querySelector('[data-reference="components"] .flow-button')?.textContent).toBe('Real button');
        expect(source).toContain('Example composition');
        dom.window.close();
    });

    it('renders custom component examples in named table rows', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM();
        const parser = new dom.window.DOMParser();
        const source = '<p>Description</p>';
        const theme = { variables: { '--color-text': '#ffffff' }, css: '.custom-meter { color: red }' };
        const system = { palettes: [{ id: 'one', name: 'One', colors: theme.variables }], exampleMarkup: '<button class="flow-button">Action</button>', customComponents: { meter: { className: 'custom-meter', css: '.custom-meter{color:red}', exampleMarkup: '<div class="custom-meter">Meter example</div>' } } };

        // ============================================================================
        // ACT
        // ============================================================================
        const doc = parser.parseFromString(designSystemSpecification(source, 'Name', theme, parser, system), 'text/html');
        const row = doc.querySelector('[data-component="custom:meter"]');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(row?.querySelector('th')?.textContent).toBe('meter');
        expect(row?.querySelector('td .custom-meter')?.textContent).toBe('Meter example');
        expect(doc.body.textContent).toContain('Description');
        dom.window.close();
    });

    it('refreshes labeled palette swatches from the design system being previewed', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM();
        const parser = new dom.window.DOMParser();
        const manager = new OverlayDesignSystems({ get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} } as any);
        const state = await manager.load();
        const system = structuredClone(state.systems[state.selectedId]);
        system.palettes[0].name = 'Changed dark';
        system.palettes[0].colors['--color-accent'] = '#112233';
        system.palettes[0].colors['--color-custom'] = '#445566';
        system.palettes = [system.palettes[0]];
        const theme = { variables: system.palettes[0].colors, css: system.css };

        // ============================================================================
        // ACT
        // ============================================================================
        const html = designSystemSpecification('', system.name, theme, parser, system);
        const doc = parser.parseFromString(html, 'text/html');
        const dark = doc.querySelector('[data-palette="dark"]')!;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(doc.querySelector('[data-palette="light"]')).toBeNull();
        expect(dark.querySelector('h4')?.textContent).toBe('Changed dark');
        expect(dark.getAttribute('style')).toContain('--color-accent: #112233');
        expect(dark.querySelector('[data-color="--color-custom"]')?.textContent).toContain('--color-custom');
        expect(doc.querySelector('[data-palette="active"]')).toBeNull();
        dom.window.close();
    });

    it('restyles a bundled overlay and the client menu when the selected system changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems({ get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} } as any);
        const state = await manager.load();
        const system = structuredClone(state.systems[state.selectedId]);
        system.id = 'custom'; system.css = '.flow-text{font-weight:700}.flow-panel{border-radius:17px}';
        system.palettes[0].colors['--color-text'] = '#123456';
        state.systems.custom = system;
        state.layoutFallbacks = { 'entropiaflow.hunt': { legacy: { className: 'legacy', css: '.legacy{border:3px solid red}', exampleMarkup: '<div class="legacy"></div>' } } };
        const layout = { ...createInitialStreamState().layouts['entropiaflow.hunt'], backgroundType: 1 };
        const menu = { htmlTemplate: '<div class="flow-panel">Menu</div>', cssTemplate: '', backgroundType: 7 };
        // ============================================================================
        // ACT
        // ============================================================================
        const before = styleClientLayout('entropiaflow.hunt', layout, state);
        state.selectedId = 'custom';
        const after = styleClientLayout('entropiaflow.hunt', layout, state);
        const menuAfter = styleClientLayout('entropiaflow.client.menu', menu, state);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(after.htmlTemplate).toContain('flow-text');
        expect(after.cssTemplate).toContain('--color-text:#123456');
        expect(after.cssTemplate).toContain('font-weight:700');
        expect(after.cssTemplate).toContain('.legacy{border:3px solid red}');
        expect(after.cssTemplate).not.toBe(before.cssTemplate);
        expect(menuAfter.cssTemplate).toContain('border-radius:17px');
        expect(layout.cssTemplate).not.toContain('font-weight:700');
    });


    it('refreshes client windows after the selected system changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const oldNeutralino = (globalThis as any).Neutralino;
        const values = new Map<string, string>();
        const native = {
            getData: async (key: string) => { const value = values.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) values.delete(key); else values.set(key, value); },
            getKeys: async () => [...values.keys()],
        };
        (globalThis as any).Neutralino = { storage: native };
        const manager = new OverlayDesignSystems(new StandaloneStorage(native, 'design-systems'));
        const seen: string[] = [];
        const stop = watchClientDesignTheme(state => seen.push(state.selectedId));
        try {
            await new Promise(resolve => setTimeout(resolve, 50));
            // ============================================================================
            // ACT
            // ============================================================================
            await manager.clone('entropiaflow.default', 'custom', 'Custom');
            await manager.select('custom', {});
            await new Promise(resolve => setTimeout(resolve, 1100));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(seen).toEqual(['entropiaflow.default', 'custom']);
        } finally {
            stop(); (globalThis as any).Neutralino = oldNeutralino;
        }
    });


    it('themes scrollbar tracks and thumbs for overlays and layout-style windows', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems({ get: async () => undefined, set: async () => {}, remove: async () => {}, clear: async () => {} } as any);
        const theme = buildClientTheme(await manager.load());
        // ============================================================================
        // ACT
        // ============================================================================
        const overlay = themeCss(theme, '.layout-root');
        const windowCss = themeCss(theme, ':root');
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const css of [overlay, windowCss]) {
            expect(css).toContain('scrollbar-color:var(--color-text-muted) var(--color-surface)');
            expect(css).toContain('::-webkit-scrollbar-thumb');
            expect(css).toContain('::-webkit-scrollbar-track');
            expect(css).toContain('var(--color-accent)');
        }
        expect(overlay).toContain('.layout-root *::-webkit-scrollbar-thumb');
        expect(windowCss).toContain(':root *::-webkit-scrollbar-thumb');
    });

});

it('filters and edits standalone modules in the Design role', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { modulesLayout, MODULES_LAYOUT_ID, buildMenuData } = require('./menuLayout');
    const layout = modulesLayout();
    const data = { moduleSources: [{ id: 'alpha', name: 'Alpha', source: 'var x = 1;', dependencies: [], lastModified: 1735689600000 }, { id: 'beta', name: 'Beta', source: '', dependencies: [] }], moduleSearch: 'alpha', moduleSelection: 'alpha', moduleDraftName: 'Edited', moduleManagerInfo: { errors: { alpha: 'Failure' }, variables: [{ name: 'inventory', source: 'inventory' }] } };
    // ============================================================================
    // ACT
    // ============================================================================
    const values = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript, data).map(value => [value.name, value.value])) as any;
    const menu = buildMenuData({ activeRole: 'design', searchQuery: '' }, { layouts: { [MODULES_LAYOUT_ID]: layout } }, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(menu.layouts.map((item: any) => item.id)).toContain(MODULES_LAYOUT_ID);
    expect(values.moduleView.list.map((item: any) => item.id)).toEqual(['alpha']);
    expect(values.moduleView.item.name).toBe('Edited');
    expect(values.moduleView.modified).toBe('2025-01-01T00:00:00.000Z');
    expect(values.moduleView.error).toBe('Failure');
    expect(values.moduleView.variables[0].name).toBe('inventory');
});
