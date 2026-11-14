import { describe, expect, it } from 'bun:test';
import { parseMapTiles } from './miningMap';
import { buildMenuData } from './menuLayout';

describe('Miner map', () => {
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
    it('offers the map in the Miner chooser', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = { activeRole: 'miner', searchQuery: '' } as any;
        const data = { layouts: { 'entropiaflow.client.miner-map': { name: 'Map' } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = buildMenuData(state, data, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.stringify(result)).toContain('entropiaflow.client.miner-map');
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
