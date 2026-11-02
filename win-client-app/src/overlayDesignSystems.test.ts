import { describe, expect, it } from 'bun:test';
import { OverlayDesignSystems, DEFAULT_SYSTEM_ID, REQUIRED_COLORS, STANDARD_COMPONENT_CLASSES, matchPalette } from './overlayDesignSystems';
import { buildClientTheme, designSystemSpecification } from './clientDesignTheme';

function area() {
    const values = new Map<string, unknown>();
    return {
        get: async (key: string) => values.has(key) ? structuredClone(values.get(key)) : undefined,
        set: async (key: string, value: unknown) => { values.set(key, structuredClone(value)); },
        remove: async (key: string) => { values.delete(key); }, clear: async () => { values.clear(); },
    };
}

describe('overlay design systems', () => {
    it('provides all required colors and isolates clone histories and transfers', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        const initial = await manager.load();
        const builtin = initial.systems[DEFAULT_SYSTEM_ID];

        // ============================================================================
        // ACT
        // ============================================================================
        await manager.clone(DEFAULT_SYSTEM_ID, 'copy', 'Copy');
        await manager.apply('copy', { name: 'Changed' });
        const transfer = await manager.export('copy');
        await manager.import('imported', transfer);
        const state = await manager.load();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(REQUIRED_COLORS.every(key => builtin.palettes[0].colors[key])).toBe(true);
        expect(state.systems.imported.name).toBe('Changed');
        expect(state.histories.copy.undo).toHaveLength(1);
        expect(state.histories.imported).toBeUndefined();
        expect(transfer).not.toContain('conversation');
    });

    it('retains imported legacy specifications locally but excludes them from new exports', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        const builtin = (await manager.load()).systems[DEFAULT_SYSTEM_ID];
        const oldFile = JSON.stringify({ version: 1, system: { ...builtin, specification: '<p>Legacy description</p>' } });
        // ============================================================================
        // ACT
        // ============================================================================
        await manager.import('legacy', oldFile);
        const stored = (await manager.load()).systems.legacy as typeof builtin & { specification?: string };
        const exported = JSON.parse(await manager.export('legacy'));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stored.specification).toBe('<p>Legacy description</p>');
        expect(exported.system).not.toHaveProperty('specification');
        await expect(manager.apply('legacy', { specification: 'replacement' } as any)).rejects.toThrow();
    });

    it('shows both palettes and real styled typography, spacing, borders and components in the built-in specification', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const manager = new OverlayDesignSystems(area());
        const system = (await manager.load()).systems[DEFAULT_SYSTEM_ID];
        const dom = new JSDOM();
        const parser = new dom.window.DOMParser();
        const state = await manager.load();
        const doc = parser.parseFromString(designSystemSpecification('', system.name, buildClientTheme(state), parser, system), 'text/html');

        // ============================================================================
        // ACT
        // ============================================================================
        const paletteSamples = [...doc.querySelectorAll('[data-palette]')];

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(paletteSamples.map((sample: Element) => sample.getAttribute('data-palette'))).toEqual(['dark', 'light']);
        expect(doc.querySelector('[data-palette="active"]')).toBeNull();
        for (const color of REQUIRED_COLORS) {
            for (const palette of paletteSamples) {
                const swatch = palette.querySelector(`[data-color="${color}"]`);
                expect(swatch?.textContent).toContain(color);
                expect(swatch?.querySelector('[style]')?.getAttribute('style')).toContain(`var(${color})`);
            }
        }
        expect(doc.querySelector('[data-reference="typography"] .flow-heading')).not.toBeNull();
        expect(doc.querySelector('[data-reference="typography"] .flow-text')).not.toBeNull();
        expect(doc.querySelector('[data-reference="spacing"] .flow-panel')).not.toBeNull();
        expect(doc.querySelector('[data-reference="spacing"] .flow-labeled-value')).not.toBeNull();
        expect(doc.querySelector('[data-reference="borders"] .flow-panel')).not.toBeNull();
        expect(doc.querySelector('[data-reference="components"] .flow-button')).not.toBeNull();
        expect(doc.querySelector('[data-reference="components"] .flow-table')).not.toBeNull();
        const rows = [...doc.querySelectorAll('table.generated-control-table > tbody > tr')];
        expect(rows).toHaveLength(STANDARD_COMPONENT_CLASSES.length);
        expect(rows.every(row => row.querySelector('th')?.textContent && row.querySelector('td > *'))).toBe(true);
        expect(doc.querySelector('[data-component="flow-button"] td .flow-button')).not.toBeNull();
        expect(doc.querySelector('[data-component="flow-select"] td .flow-select')).not.toBeNull();
        expect(doc.querySelectorAll('[data-component="flow-media"] td .flow-media')).toHaveLength(2);
        expect(doc.querySelectorAll('[data-component="flow-separator"] td .flow-separator')).toHaveLength(2);
        expect(doc.body.textContent).not.toContain('Hunt overview');
        expect(system.exampleMarkup).toContain('flow-button');
        dom.window.close();
    });

    it('protects built-ins and falls back on deletion without changing backgrounds', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        const layouts = { one: { backgroundType: 1 } };
        await manager.clone(DEFAULT_SYSTEM_ID, 'copy', 'Copy');
        await manager.select('copy', layouts);

        // ============================================================================
        // ACT
        // ============================================================================
        const protectedResult = await Promise.allSettled([manager.remove(DEFAULT_SYSTEM_ID, layouts)]);
        await manager.remove('copy', layouts);
        const deleted = await manager.load();
        await manager.restore('copy');
        const restored = await manager.load();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(protectedResult[0].status).toBe('rejected');
        expect(deleted.selectedId).toBe(DEFAULT_SYSTEM_ID);
        expect(deleted.trash.copy.name).toBe('Copy');
        expect(restored.selectedId).toBe(DEFAULT_SYSTEM_ID);
        expect(layouts.one.backgroundType).toBe(1);
    });

    it('selects palettes by background suitability and recovers missing selections', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        const layouts = { light: { backgroundType: 0 }, dark: { backgroundType: 1 } };

        // ============================================================================
        // ACT
        // ============================================================================
        const notices = await manager.resolve(layouts);
        const state = await manager.load();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(state.layoutPalettes.light).toBe('light');
        expect(state.layoutPalettes.dark).toBe('dark');
        expect(notices).toEqual([]);
    });


    it('rematches automatically when the background changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        const layouts = { one: { backgroundType: 0 } };
        await manager.resolve(layouts);
        const initially = (await manager.load()).layoutPalettes.one;

        // ============================================================================
        // ACT
        // ============================================================================
        layouts.one.backgroundType = 1;
        await manager.resolve(layouts);
        const afterBackground = (await manager.load()).layoutPalettes.one;
        await manager.select(DEFAULT_SYSTEM_ID, layouts);
        const afterSelection = (await manager.load()).layoutPalettes.one;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initially).toBe('light');
        expect(afterBackground).toBe('dark');
        expect(afterSelection).toBe('dark');
    });

    it('retains custom-component styling and reports it when switching systems', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        await manager.clone(DEFAULT_SYSTEM_ID, 'custom', 'Custom');
        await manager.apply('custom', { customComponents: { meter: { className: 'custom-meter', css: '.custom-meter{color:red}', exampleMarkup: '<div class="custom-meter"></div>' } } });
        const layouts = { one: { backgroundType: 1, htmlTemplate: '<div class="custom-meter"></div>' } };
        await manager.select('custom', layouts);

        // ============================================================================
        // ACT
        // ============================================================================
        const notices = await manager.select(DEFAULT_SYSTEM_ID, layouts);
        const result = await manager.styles(layouts);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(notices.some(message => message.includes('meter'))).toBe(true);
        expect(result.styles.one).toContain('.custom-meter{color:red}');
    });


    it('prioritizes suitable backgrounds, then visual similarity, and defaults for ties', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        const system = (await manager.load()).systems[DEFAULT_SYSTEM_ID];
        const dark = system.palettes.find(palette => palette.id === 'dark')!;
        const light = system.palettes.find(palette => palette.id === 'light')!;
        const variant = { ...dark, id: 'variant', name: 'Variant' };
        const candidate = { ...system, palettes: [light, dark, variant], defaultPaletteId: 'variant' };

        // ============================================================================
        // ACT
        // ============================================================================
        const suitability = matchPalette(candidate, 0, dark);
        const tie = matchPalette(candidate, 1, dark);
        const missing = matchPalette(candidate, 1);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(suitability.palette.id).toBe('light');
        expect(tie.palette.id).toBe('variant');
        expect(missing.palette.id).toBe('variant');
    });

    it('rejects a palette missing a required color without changing the system', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        await manager.clone(DEFAULT_SYSTEM_ID, 'custom', 'Custom');
        const before = (await manager.load()).systems.custom;
        const palettes = structuredClone(before.palettes);
        delete palettes[0].colors['--color-text'];

        // ============================================================================
        // ACT
        // ============================================================================
        const invalidColor = structuredClone(before.palettes); invalidColor[0].colors['--color-text'] = '#not-a-color';
        const result = await Promise.allSettled([manager.apply('custom', { palettes }), manager.apply('custom', { name: 'Interrupted' }, () => false), manager.apply('custom', { palettes: invalidColor }), manager.apply('custom', { css: '{{#broken}}' })]);
        const after = (await manager.load()).systems.custom;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.map(item => item.status)).toEqual(['rejected', 'rejected', 'rejected', 'rejected']);
        expect(after).toEqual(before);
    });


    it('rejects an incomplete standard component example without changing the system', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        await manager.clone(DEFAULT_SYSTEM_ID, 'custom', 'Custom');
        const before = (await manager.load()).systems.custom;

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await Promise.allSettled([manager.apply('custom', { exampleMarkup: '<p>Incomplete</p>' })]);
        const after = (await manager.load()).systems.custom;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result[0].status).toBe('rejected');
        expect(after).toEqual(before);
    });


    it('preserves concurrent edits to independent design systems', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        await manager.clone(DEFAULT_SYSTEM_ID, 'one', 'One');
        await manager.clone(DEFAULT_SYSTEM_ID, 'two', 'Two');

        // ============================================================================
        // ACT
        // ============================================================================
        await Promise.all([manager.apply('one', { name: 'First' }), manager.apply('two', { name: 'Second' })]);
        const state = await manager.load();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(state.systems.one.name).toBe('First');
        expect(state.systems.two.name).toBe('Second');
    });


    it('falls back to the built-in system and notifies when a saved selection is missing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const backing = area();
        const manager = new OverlayDesignSystems(backing);
        await manager.clone(DEFAULT_SYSTEM_ID, 'custom', 'Custom');
        await manager.select('custom', { one: { backgroundType: 1 } });
        const saved: any = await backing.get('overlay-design-systems-v1');
        delete saved.systems.custom;
        await backing.set('overlay-design-systems-v1', saved);

        // ============================================================================
        // ACT
        // ============================================================================
        const notices = await manager.resolve({ one: { backgroundType: 1 } });
        const state = await manager.load();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(state.selectedId).toBe(DEFAULT_SYSTEM_ID);
        expect(notices.some(message => message.includes('unavailable'))).toBe(true);
        expect(state.layoutPalettes.one).toBe('dark');
    });

    it('notifies when no palette is suitable for a background', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        await manager.clone(DEFAULT_SYSTEM_ID, 'custom', 'Custom');
        const system = (await manager.load()).systems.custom;
        const light = system.palettes.find(palette => palette.id === 'light')!;
        await manager.apply('custom', { palettes: [light], defaultPaletteId: 'light' });

        // ============================================================================
        // ACT
        // ============================================================================
        const notices = await manager.select('custom', { one: { backgroundType: 1 } });
        const state = await manager.load();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(state.layoutPalettes.one).toBe('light');
        expect(notices.some(message => message.includes('No suitable palette'))).toBe(true);
    });


    it('prefers the matching default regardless of previously used colors', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manager = new OverlayDesignSystems(area());
        const system = (await manager.load()).systems[DEFAULT_SYSTEM_ID];
        const colors = (value: string) => Object.fromEntries(REQUIRED_COLORS.map(key => [key, value]));
        const previous = { id: 'old', name: 'Old', suitableFor: ['dark'] as ('dark')[], colors: colors('rgb(255, 0, 0)') };
        const red = { ...previous, id: 'red', colors: colors('#ff0000') };
        const blue = { ...previous, id: 'blue', colors: colors('#0000ff') };

        // ============================================================================
        // ACT
        // ============================================================================
        const result = matchPalette({ ...system, palettes: [blue, red], defaultPaletteId: 'blue' }, 1, previous);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.palette.id).toBe('blue');
    });

    it('classifies catalog backgrounds and resolves ties and fallback deterministically', async () => {
        // ARRANGE
        const system = (await new OverlayDesignSystems(area()).load()).systems[DEFAULT_SYSTEM_ID];
        const dark = system.palettes.find(p => p.id === 'dark')!;
        const light = system.palettes.find(p => p.id === 'light')!;
        const alpha = { ...dark, id: 'a-dark' };
        const candidate = { ...system, palettes: [dark, light, alpha], defaultPaletteId: 'light' };
        // ACT
        const chosen = [0, 1, 2, 3, 4, 5, 6, 7, 999].map(background => matchPalette(candidate, background));
        const missing = matchPalette({ ...system, palettes: [light], defaultPaletteId: 'light' }, 1);
        // ASSERT
        expect(chosen.map(item => item.palette.id)).toEqual(['light', 'a-dark', 'a-dark', 'a-dark', 'a-dark', 'a-dark', 'light', 'a-dark', 'light']);
        const nonBmp = { ...dark, id: '𐀀' }; const bmp = { ...dark, id: '\uE000' };
        expect(matchPalette({ ...system, palettes: [nonBmp, light, bmp], defaultPaletteId: 'light' }, 1).palette.id).toBe('\uE000');
        expect(missing.unsuitable).toBe(true);
        expect(() => matchPalette({ ...system, defaultPaletteId: 'missing' }, 1)).toThrow();
    });

});
