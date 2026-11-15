import { describe, expect, it } from 'bun:test';
import { parseMapTiles, resolveMiningMap } from './miningMap';
import { buildMenuData } from './menuLayout';

describe('Miner map', () => {
    it('resolves known maps and rejects unknown or ambiguous locations', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const catalog = ['territories/calypsosystem/maps/06_aris/', 'territories/arkadia/maps/planetarkadiaunderground/', 'territories/mindark/maps/space/'];
        // ============================================================================
        // ACT
        // ============================================================================
        const aris = resolveMiningMap('ARIS', catalog);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(aris).toBe(catalog[0]);
        expect(resolveMiningMap('Arkadia Underground', catalog)).toBe(catalog[1]);
        expect(resolveMiningMap('Space', catalog)).toBe(catalog[2]);
        expect(resolveMiningMap('unknown', catalog)).toBeUndefined();
        expect(resolveMiningMap('ARIS', [...catalog, 'territories/other/maps/06_aris/'])).toBeUndefined();
    });
    it('accepts only valid map tiles within the level grid', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const names = ['x4/01_02.jpg', 'x4/05_01.jpg', '../x4/01_02.jpg', 'x32/01_01.jpg'];
        // ============================================================================
        // ACT
        // ============================================================================
        const tiles = parseMapTiles(names);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(tiles).toEqual([{ name: 'x4/01_02.jpg', level: 4, x: 1, y: 2 }]);
    });
    it('places the map and drag handle with the radar readings', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const { MINING_LAYOUT } = await import('./miningReader');
        const dom = new JSDOM(MINING_LAYOUT.htmlTemplate);
        // ============================================================================
        // ACT
        // ============================================================================
        const root = dom.window.document.querySelector('[data-mining]');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(root?.querySelector('[data-flow-drag-handle]')?.getAttribute('aria-label')).toBe('Drag to move');
        expect(root?.querySelector('[data-map-viewport]')).toBeTruthy();
        expect(root?.querySelector('[data-mining-location]')).toBeTruthy();
        expect(root?.querySelector('[data-mining-longitude]')).toBeTruthy();
        expect(root?.querySelector('[data-mining-latitude]')).toBeTruthy();
        dom.window.close();
    });
    it('offers the combined Mining layout in the Miner chooser', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = { activeRole: 'miner', searchQuery: '' } as any;
        const data = { layouts: { 'entropiaflow.client.miner-map': { name: 'Map' }, 'entropiaflow.client.mining': { name: 'Mining' } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = buildMenuData(state, data, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.stringify(result)).toContain('entropiaflow.client.mining');
        expect(JSON.stringify(result)).not.toContain('entropiaflow.client.miner-map');
    });
});

it('loads the overview, zooms to visible tiles, and closes its connection', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<main>${MAP_LAYOUT.htmlTemplate}</main>`);
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport = root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 1024 });
    Object.defineProperty(viewport, 'clientHeight', { value: 1024 });
    const calls: string[] = []; let closed = false;
    const channel = { open: async () => {}, close: () => { closed = true; }, request: async (action: string, data?: any) => { calls.push(`${action}:${data?.mapTile ?? ''}`); return action === 'map-list' ? ['x1/01_01.jpg', 'x2/01_01.jpg', 'x2/02_02.jpg'] : 'YWJj'; } };
    const view = new MiningMapView(() => channel as any);
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        await new Promise(resolve => setTimeout(resolve, 10));
        root.querySelector<HTMLButtonElement>('[data-map-zoom-in]')!.click();
        await new Promise(resolve => setTimeout(resolve, 10));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toContain('map-tile:x1/01_01.jpg');
        expect(calls).toContain('map-tile:x2/01_01.jpg');
        expect(root.querySelector<HTMLImageElement>('[data-map-plane] img')?.src).toBe('data:image/jpeg;base64,YWJj');
        view.dispose();
        expect(closed).toBe(true);
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('switches maps on radar changes and clears an unknown location', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<div data-mining>${MAP_LAYOUT.htmlTemplate}</div>`);
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport = root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    const catalog = ['territories/calypsosystem/maps/06_aris/', 'territories/mindark/maps/space/'];
    const requested: string[] = [];
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string, data: any) => {
        if (action === 'map-catalog') return catalog;
        if (action === 'map-list') { requested.push(data.mapId); return ['x1/01_01.jpg']; }
        return 'YWJj';
    } });
    const view = new MiningMapView(channel as any);
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        view.setLocation('ARIS');
        await new Promise(resolve => setTimeout(resolve, 10));
        view.setLocation('Space');
        await new Promise(resolve => setTimeout(resolve, 10));
        view.setLocation('Unknown');
        await new Promise(resolve => setTimeout(resolve, 10));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(requested).toEqual(catalog);
        expect(root.querySelector('[data-map-plane]')?.children.length).toBe(0);
        expect(root.querySelector('[data-map-status]')?.textContent).toContain('No unambiguous map');
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});
