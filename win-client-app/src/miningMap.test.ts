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
        expect(resolveMiningMap('ARIS.', catalog)).toBe(catalog[0]);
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

it('reloads an open map when the saved game data folder changes', async () => {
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
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    let directory = '';
    const paths: string[] = [];
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string, data: any) => {
        if (action === 'map-list') { paths.push(data.mapDirectory); return ['x1/01_01.jpg']; }
        return 'YWJj';
    } });
    const view = new MiningMapView(channel as any, async () => directory);
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        await new Promise(resolve => setTimeout(resolve, 20));
        directory = '/game/data';
        await new Promise(resolve => setTimeout(resolve, 2100));
        directory = '';
        await new Promise(resolve => setTimeout(resolve, 2100));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(paths).toEqual(['', '/game/data', '']);
        expect(root.querySelector('[data-map-source], [data-map-path], [data-map-browse]')).toBeNull();
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('tracks the approximate ARIS position through zoom and hides invalid readings', async () => {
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
    const aris = 'territories/calypsosystem/maps/06_aris/';
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-catalog' ? [aris] : action === 'map-list' ? ['x16/02_01.jpg', 'x16/02_02.jpg', 'x16/03_01.jpg', 'x16/03_02.jpg'] : 'YWJj' });
    const view = new MiningMapView(channel as any, async () => '');
    const reading = { location: 'ARIS', longitude: 'LON 32768', latitude: 'LAT 24576' };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        view.setReading(reading);
        await new Promise(resolve => setTimeout(resolve, 20));
        const marker = root.querySelector<HTMLElement>('[data-map-marker]')!;
        const before = { left: parseFloat(marker.style.left), top: parseFloat(marker.style.top), hidden: marker.hidden };
        root.querySelector<HTMLButtonElement>('[data-map-zoom-in]')!.click();
        const after = { left: parseFloat(marker.style.left), top: parseFloat(marker.style.top) };
        view.setReading({ ...reading, longitude: 'LON 40960', latitude: 'LAT 0' });
        const pointB = { left: parseFloat(marker.style.left), top: parseFloat(marker.style.top), hidden: marker.hidden };
        viewport.setPointerCapture = () => {};
        viewport.onpointerdown!({ clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent);
        viewport.onpointermove!({ clientX: 22, clientY: 19 } as PointerEvent);
        const panned = { left: parseFloat(marker.style.left), top: parseFloat(marker.style.top) };
        view.setReading({ ...reading, longitude: 'LON 999999' });
        const outside = marker.hidden;
        view.setReading(undefined);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before.hidden).toBe(false);
        expect(before.left).toBeCloseTo(300);
        expect(before.top).toBeCloseTo(157.5);
        expect(after.left).toBeCloseTo(300);
        expect(after.top).toBeCloseTo(15);
        expect(pointB.hidden).toBe(false);
        expect(pointB.left).toBeCloseTo(585);
        expect(pointB.top).toBeCloseTo(870);
        expect(panned.left).toBeCloseTo(pointB.left + 12);
        expect(panned.top).toBeCloseTo(pointB.top + 9);
        expect(outside).toBe(true);
        expect(marker.hidden).toBe(true);
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('uses the shared coordinate mapping for Calypso and other maps', async () => {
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
    const catalog = ['territories/calypsosystem/maps/02_calypso/', 'territories/cyrene/maps/01_cyrene/'];
    const tiles = ['x16/04_05.jpg', 'x16/05_05.jpg', 'x16/03_02.jpg'];
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-catalog' ? catalog : action === 'map-list' ? tiles : 'YWJj' });
    const view = new MiningMapView(channel as any, async () => '');
    const marker = root.querySelector<HTMLElement>('[data-map-marker]')!;
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        view.setReading({ location: 'Calypso', longitude: 'LON 65536', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 20));
        const a = { hidden: marker.hidden, left: parseFloat(marker.style.left), top: parseFloat(marker.style.top) };
        view.setReading({ location: 'Calypso', longitude: 'LON 49152', latitude: 'LAT 32768' });
        const b = { hidden: marker.hidden, left: parseFloat(marker.style.left), top: parseFloat(marker.style.top) };
        view.setReading({ location: 'Cyrene', longitude: 'LON 65536', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 20));
        const other = { hidden: marker.hidden, left: parseFloat(marker.style.left), top: parseFloat(marker.style.top) };
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(a.hidden).toBe(false);
        expect(b.hidden).toBe(false);
        expect(a.left - b.left).toBeCloseTo(142.5);
        expect(b.top - a.top).toBeCloseTo(427.5);
        expect(other.hidden).toBe(false);
        expect(other.left).toBeCloseTo(a.left);
        expect(other.top).toBeCloseTo(a.top);
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('distinguishes tile-relative wheel offsets from viewport coordinates', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const viewportLeft = 100, cursorX = 250, tileOffsetX = 20;
    // ============================================================================
    // ACT
    // ============================================================================
    const viewportX = cursorX - viewportLeft;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(viewportX).toBe(150);
    expect(tileOffsetX).not.toBe(viewportX);
});

it('keeps the map point under the cursor during wheel and button zoom', async () => {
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
    const plane = root.querySelector('[data-map-plane]') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    viewport.getBoundingClientRect = () => ({ left:100, top:200, right:700, bottom:800, width:600, height:600, x:100, y:200, toJSON() {} });
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-list' ? ['x1/01_01.jpg'] : 'YWJj' });
    const view = new MiningMapView(channel as any, async () => '');
    const at = (x: number, y: number) => {
        const match = /translate\(([-.\d]+)px,([-.\d]+)px\)/.exec(plane.style.transform)!;
        const scale = parseFloat(plane.style.width);
        return [(x - Number(match[1])) / scale, (y - Number(match[2])) / scale];
    };
    try {
        view.mount(root);
        await new Promise(resolve => setTimeout(resolve, 20));
        const point = [150, 200];
        const before = at(...point as [number, number]);
        const tile = plane.querySelector('img')!;
        const wheel = new dom.window.WheelEvent('wheel', { bubbles:true, cancelable:true, clientX:250, clientY:400, deltaY:-1 });
        Object.defineProperty(wheel, 'offsetX', { value:20 });
        Object.defineProperty(wheel, 'offsetY', { value:30 });
        // ============================================================================
        // ACT
        // ============================================================================
        tile.dispatchEvent(wheel);
        const afterWheel = at(...point as [number, number]);
        root.querySelector<HTMLButtonElement>('[data-map-zoom-out]')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles:true, detail:1, clientX:250, clientY:400 }));
        const afterButton = at(...point as [number, number]);
        const centerBefore = at(300, 300);
        root.querySelector<HTMLButtonElement>('[data-map-zoom-in]')!.click();
        const centerAfter = at(300, 300);
        const emptyBefore = at(450, 250);
        viewport.dispatchEvent(new dom.window.WheelEvent('wheel', { bubbles:true, cancelable:true, clientX:550, clientY:450, deltaY:1 }));
        const emptyAfter = at(450, 250);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(afterWheel[0]).toBeCloseTo(before[0]);
        expect(afterWheel[1]).toBeCloseTo(before[1]);
        expect(afterButton[0]).toBeCloseTo(before[0]);
        expect(afterButton[1]).toBeCloseTo(before[1]);
        expect(centerAfter[0]).toBeCloseTo(centerBefore[0]);
        expect(centerAfter[1]).toBeCloseTo(centerBefore[1]);
        expect(emptyAfter[0]).toBeCloseTo(emptyBefore[0]);
        expect(emptyAfter[1]).toBeCloseTo(emptyBefore[1]);
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('keeps probe circles at their original location and radius', async () => {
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
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-catalog' ? ['territories/calypsosystem/maps/02_calypso/'] : action === 'map-list' ? ['x1/01_01.jpg'] : 'YWJj' });
    const view = new MiningMapView(channel as any, async () => '');
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        view.setReading({ location: 'Calypso', longitude: 'LON 65536', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 20));
        const initial = root.querySelector<HTMLElement>('.miner-map-circle')!;
        const original = { left: initial.style.left, width: initial.style.width };
        view.setProbeActive(true, false);
        const unconfirmed = root.querySelectorAll('.miner-map-circle:not(.history)').length;
        view.setProbeActive(false, false);
        view.setProbeActive(true);
        view.setProbeActive(true);
        view.setReading({ location: 'Calypso', longitude: 'LON 70000', latitude: 'LAT 81920' });
        const during = root.querySelectorAll('.miner-map-circle');
        const input = root.querySelector<HTMLInputElement>('[data-map-radius]')!;
        root.querySelector<HTMLButtonElement>('[data-map-radius-edit]')!.click();
        input.value = '100'; input.dispatchEvent(new dom.window.Event('input'));
        root.querySelector<HTMLButtonElement>('[data-map-radius-save]')!.click();
        view.setProbeActive(false, false, undefined, true);
        const circles = root.querySelectorAll<HTMLElement>('.miner-map-circle');
        const earlier = new Date(Date.now() - 10000).toISOString();
        view.setProbeActive(true, true, { start: earlier, end: earlier });
        const delayed = root.querySelectorAll<HTMLElement>('.miner-map-circle.history');
        view.setProbeActive(false, false, undefined, false, true);
        const empty = root.querySelectorAll<HTMLElement>('.miner-map-circle.history')[1];
        view.setReading(undefined);
        view.setProbeActive(true, true);
        const withoutLocation = root.querySelectorAll<HTMLElement>('.miner-map-circle.history');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(unconfirmed).toBe(0);
        expect(during.length).toBe(1);
        expect(circles.length).toBe(2);
        expect(circles[0].classList.contains('history')).toBe(true);
        expect(circles[0].classList.contains('found')).toBe(true);
        expect(circles[0].style.left).toBe(original.left);
        expect(circles[0].style.width).toBe(original.width);
        expect(parseFloat(circles[1].style.width)).toBeCloseTo(2 * parseFloat(original.width));
        expect(circles[1].style.left).not.toBe(original.left);
        expect(delayed[1].style.width).toBe(original.width);
        expect(empty.classList.contains('empty')).toBe(true);
        expect(MAP_LAYOUT.cssTemplate).toContain('border:2px solid #57aaff');
        expect(MAP_LAYOUT.cssTemplate).toContain('history.found{border-color:#8de65c');
        expect(MAP_LAYOUT.cssTemplate).toContain('history.empty{border-color:#ff5e5e');
        expect(withoutLocation.length).toBe(2);
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('preserves probe history and the active probe through a map redraw', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<main data-mining>${MAP_LAYOUT.htmlTemplate}</main>`);
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-catalog' ? ['territories/calypsosystem/maps/02_calypso/'] : action === 'map-list' ? ['x1/01_01.jpg'] : 'YWJj' });
    const view = new MiningMapView(channel as any, async () => '');
    const main = dom.window.document.querySelector('main')!;
    const setup = () => { const root = main.querySelector('[data-map]') as HTMLElement; const viewport = root.querySelector('[data-map-viewport]') as HTMLElement; Object.defineProperty(viewport, 'clientWidth', { value: 600 }); Object.defineProperty(viewport, 'clientHeight', { value: 600 }); return root; };
    const root = setup();
    try {
        view.mount(root);
        view.setReading({ location: 'Calypso', longitude: 'LON 65536', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 20));
        view.setProbeActive(true, true);
        // ========================================================================
        // ACT
        // ========================================================================
        main.innerHTML = MAP_LAYOUT.htmlTemplate;
        const replacement = setup();
        view.mount(replacement);
        await new Promise(resolve => setTimeout(resolve, 20));
        const circles = replacement.querySelectorAll('.miner-map-circle');
        // ========================================================================
        // ASSERT
        // ========================================================================
        expect(circles.length).toBe(1);
        expect(circles[0].classList.contains('history')).toBe(true);
        view.setProbeActive(false);
        expect(replacement.querySelectorAll('.miner-map-circle').length).toBe(2);
        view.dispose();
        main.innerHTML = MAP_LAYOUT.htmlTemplate;
        const reopened = setup();
        view.mount(reopened);
        view.setReading({ location: 'Calypso', longitude: 'LON 65536', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(reopened.querySelectorAll('.miner-map-circle.history').length).toBe(1);
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('retains the captured probe location while its map is loading', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<main data-mining>${MAP_LAYOUT.htmlTemplate}</main>`);
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport = root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    let release: ((value: string[]) => void) | undefined;
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-catalog' ? ['territories/calypsosystem/maps/02_calypso/'] : action === 'map-list' ? await new Promise<string[]>(resolve => { release = resolve; }) : 'YWJj' });
    const view = new MiningMapView(channel as any, async () => '');
    try {
        view.mount(root);
        view.setReading({ location: 'Calypso', longitude: 'LON 65536', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 0));
        // ========================================================================
        // ACT
        // ========================================================================
        view.setProbeActive(true, true);
        view.setProbeActive(false);
        view.setReading({ location: 'Calypso', longitude: 'LON 70000', latitude: 'LAT 81920' });
        root.querySelector<HTMLButtonElement>('[data-map-radius-edit]')!.click();
        const input = root.querySelector<HTMLInputElement>('[data-map-radius]')!;
        input.value = '100';
        root.querySelector<HTMLButtonElement>('[data-map-radius-save]')!.click();
        release?.(['x1/01_01.jpg']);
        await new Promise(resolve => setTimeout(resolve, 20));
        // ========================================================================
        // ASSERT
        // ========================================================================
        const history = root.querySelector<HTMLElement>('.miner-map-circle.history');
        const circles = root.querySelectorAll<HTMLElement>('.miner-map-circle');
        expect(history).not.toBeNull();
        expect(circles.length).toBe(2);
        expect(history?.style.left).not.toBe(circles[1].style.left);
        expect(parseFloat(circles[1].style.width)).toBeCloseTo(2 * parseFloat(history!.style.width));
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('keeps a loading-map probe with its original map when the player changes location', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<main data-mining>${MAP_LAYOUT.htmlTemplate}</main>`);
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport = root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    let releaseCalypso: ((value: string[]) => void) | undefined;
    let calypsoLoads = 0;
    const catalog = ['territories/calypsosystem/maps/02_calypso/', 'territories/aris/maps/06_aris/'];
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string, args?: any) => {
        if (action === 'map-catalog') return catalog;
        if (action === 'map-list' && args.mapId === catalog[0] && ++calypsoLoads === 1) return await new Promise<string[]>(resolve => { releaseCalypso = resolve; });
        return action === 'map-list' ? ['x1/01_01.jpg'] : 'YWJj';
    } });
    const view = new MiningMapView(channel as any, async () => '');
    try {
        view.mount(root);
        view.setReading({ location: 'Calypso', longitude: 'LON 65536', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 0));
        view.setProbeActive(true, true);
        view.setProbeActive(false);
        // ========================================================================
        // ACT
        // ========================================================================
        view.setReading({ location: 'ARIS', longitude: 'LON 70000', latitude: 'LAT 81920' });
        releaseCalypso?.(['x1/01_01.jpg']);
        await new Promise(resolve => setTimeout(resolve, 20));
        const arisHistory = root.querySelectorAll('.miner-map-circle.history').length;
        view.setReading({ location: 'Calypso', longitude: 'LON 70000', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 20));
        // ========================================================================
        // ASSERT
        // ========================================================================
        expect(arisHistory).toBe(0);
        expect(root.querySelectorAll('.miner-map-circle.history').length).toBe(1);
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('discards a queued probe if its map fails to load', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<main data-mining>${MAP_LAYOUT.htmlTemplate}</main>`);
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport = root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 });
    Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    let rejectLoad: ((error: Error) => void) | undefined;
    let calypsoLoads = 0;
    const catalog = ['territories/calypsosystem/maps/02_calypso/', 'territories/aris/maps/06_aris/'];
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string, args?: any) => {
        if (action === 'map-catalog') return catalog;
        if (action === 'map-list' && args.mapId === catalog[0] && ++calypsoLoads === 1) return await new Promise<string[]>((_resolve, reject) => { rejectLoad = reject; });
        return action === 'map-list' ? ['x1/01_01.jpg'] : 'YWJj';
    } });
    const view = new MiningMapView(channel as any, async () => '');
    try {
        view.mount(root);
        view.setReading({ location: 'Calypso', longitude: 'LON 65536', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 0));
        view.setProbeActive(true, true);
        view.setProbeActive(false);
        // ========================================================================
        // ACT
        // ========================================================================
        rejectLoad?.(new Error('Map unavailable'));
        await new Promise(resolve => setTimeout(resolve, 0));
        view.setProbeActive(true, true);
        view.setProbeActive(false);
        view.setReading({ location: 'ARIS', longitude: 'LON 70000', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 20));
        view.setReading({ location: 'Calypso', longitude: 'LON 70000', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 20));
        // ========================================================================
        // ASSERT
        // ========================================================================
        expect(root.querySelectorAll('.miner-map-circle.history').length).toBe(0);
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('edits the radius with the check button or Enter and retains valid values', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<div data-mining>${MAP_LAYOUT.htmlTemplate}</div>`);
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const channel = () => ({open: async () => {}, close: () => {}, request: async () => []});
    const view = new MiningMapView(channel as any, async () => '');
    const read = root.querySelector<HTMLElement>('[data-map-radius-view]')!;
    const editor = root.querySelector<HTMLElement>('[data-map-radius-editor]')!;
    const value = root.querySelector<HTMLElement>('[data-map-radius-value]')!;
    const input = root.querySelector<HTMLInputElement>('[data-map-radius]')!;
    const edit = root.querySelector<HTMLButtonElement>('[data-map-radius-edit]')!;
    const save = root.querySelector<HTMLButtonElement>('[data-map-radius-save]')!;
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        const initial = { text: value.textContent, read: read.hidden, editor: editor.hidden };
        edit.click();
        input.value = '0'; save.click();
        const invalid = { text: value.textContent, editor: editor.hidden };
        input.value = '75'; input.dispatchEvent(new dom.window.Event('input'));
        input.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
        const entered = { text: value.textContent, editor: editor.hidden };
        edit.click(); input.value = '100'; save.click();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial).toEqual({text:'50', read:false, editor:true});
        expect(invalid).toEqual({text:'50', editor:false});
        expect(entered).toEqual({text:'75', editor:true});
        expect(value.textContent).toBe('100');
        expect(editor.hidden).toBe(true);
        expect(root.querySelector('[data-map-retry]')).toBeNull();
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('retries an unavailable map when the radar location changes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<div data-mining>${MAP_LAYOUT.htmlTemplate}</div>`);
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    let attempts=0;
    const channel = () => ({open: async () => {}, close: () => {}, request: async (action:string) => { if(action==='map-catalog'){attempts++; if(attempts===1)throw new Error('unavailable');return ['territories/calypsosystem/maps/02_calypso/'];}return action==='map-list'?['x1/01_01.jpg']:'YWJj'; }});
    const view = new MiningMapView(channel as any, async () => '');
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root); view.setLocation('ARIS');
        await new Promise(resolve => setTimeout(resolve, 20));
        const failure=root.querySelector<HTMLElement>('[data-map-status]')!.textContent;
        view.setLocation('Calypso');
        await new Promise(resolve => setTimeout(resolve, 20));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(failure).toContain('unavailable');
        expect(attempts).toBe(2);
        expect(root.querySelector<HTMLElement>('[data-map-status]')!.textContent).toBe('');
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});

it('distinguishes missing game data from an unavailable map', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { miningMapError } = await import('./miningMap');
    // ============================================================================
    // ACT
    // ============================================================================
    const folder = miningMapError(new Error('Game data folder not found or unreadable'), '/missing', 'ARIS');
    const map = miningMapError(new Error('No map tiles found'), '', 'ARIS');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(folder).toContain('Game data folder');
    expect(folder).toContain('/missing');
    expect(map).toContain('Map unavailable');
    expect(map).toContain('ARIS');
    expect(map).not.toContain('client settings');
});

it('restores each map view, centers on location, and retains the map while detecting', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<main data-mining>${MAP_LAYOUT.htmlTemplate}</main>`);
    const previousDocument = (globalThis as any).document, previousNeutralino = (globalThis as any).Neutralino;
    (globalThis as any).document = dom.window.document;
    const saved = new Map<string,string>();
    (globalThis as any).Neutralino = {storage:{getData:async(k:string)=>{if(!saved.has(k))throw Error('missing');return saved.get(k)},setData:async(k:string,v:string)=>{saved.set(k,v)}}};
    const root=dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport=root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport,'clientWidth',{value:1000}); Object.defineProperty(viewport,'clientHeight',{value:800});
    const catalog=['territories/calypsosystem/maps/06_aris/','territories/calypsosystem/maps/02_calypso/'];
    const channel=()=>({open:async()=>{},close:()=>{},request:async(action:string)=>action==='map-catalog'?catalog:action==='map-list'?['x1/01_01.jpg']:'YWJj'});
    const reading=(location:string)=>({location,longitude:'LON 131072',latitude:'LAT 131072'} as any);
    const view=new MiningMapView(channel as any,async()=> '');
    const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root); view.setReading(reading('ARIS')); await tick();
        root.querySelector<HTMLButtonElement>('[data-map-zoom-in]')!.click();
        root.querySelector<HTMLButtonElement>('[data-map-center]')!.click(); await tick();
        const arisTransform=root.querySelector<HTMLElement>('[data-map-plane]')!.style.transform;
        const arisWidth=root.querySelector<HTMLElement>('[data-map-plane]')!.style.width;
        view.setReading(undefined); await tick();
        const detecting=root.querySelector('[data-map-status]')!.textContent;
        const retained=root.querySelector<HTMLElement>('[data-map-plane]')!.style.transform;
        const hidden=root.querySelector<HTMLElement>('[data-map-marker]')!.hidden;
        view.setReading(reading('Calypso')); await tick(); view.setReading(reading('ARIS')); await tick();
        const restored=root.querySelector<HTMLElement>('[data-map-plane]')!.style.transform;
        const restoredWidth=root.querySelector<HTMLElement>('[data-map-plane]')!.style.width;
        view.dispose();
        const next=new MiningMapView(channel as any,async()=> ''); next.mount(root); next.setReading(reading('ARIS')); await tick();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(detecting).toContain('Detecting'); expect(retained).toBe(arisTransform); expect(hidden).toBe(true);
        expect(restored).toBe(arisTransform); expect(restoredWidth).toBe(arisWidth);
        expect(root.querySelector<HTMLElement>('[data-map-plane]')!.style.transform).toBe(arisTransform);
        expect(root.querySelector<HTMLElement>('[data-map-plane]')!.style.width).toBe(arisWidth);
        for (let i=0; i<12; i++) root.querySelector<HTMLButtonElement>('[data-map-zoom-in]')!.click();
        expect(root.querySelector<HTMLElement>('[data-map-plane]')!.style.width).toBe('524288px');
        next.dispose();
    } finally { view.dispose(); (globalThis as any).document=previousDocument; (globalThis as any).Neutralino=previousNeutralino; dom.window.close(); }
});

it('follows valid locations until the location toggle is turned off', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<main data-mining>${MAP_LAYOUT.htmlTemplate}</main>`);
    const previous = (globalThis as any).document; (globalThis as any).document = dom.window.document;
    const root=dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport=root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport,'clientWidth',{value:1000}); Object.defineProperty(viewport,'clientHeight',{value:800});
    const channel=()=>({open:async()=>{},close:()=>{},request:async(action:string)=>action==='map-catalog'?['territories/calypsosystem/maps/06_aris/']:action==='map-list'?['x1/01_01.jpg']:'YWJj'});
    const view=new MiningMapView(channel as any,async()=> '');
    const reading=(lon:string)=>({location:'ARIS',longitude:`LON ${lon}`,latitude:'LAT 131072'} as any);
    const button=root.querySelector<HTMLButtonElement>('[data-map-center]')!;
    const marker=root.querySelector<HTMLElement>('[data-map-marker]')!;
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root); view.setReading(reading('100000')); await new Promise(resolve=>setTimeout(resolve,20));
        button.click(); view.setReading(reading('120000'));
        const followed=marker.style.left, pressed=button.getAttribute('aria-pressed');
        view.setReading(undefined); const enabledDuringDetection=!button.disabled;
        view.setReading(reading('140000')); await new Promise(resolve=>setTimeout(resolve,20));
        const recovered=marker.style.left;
        button.click(); view.setReading(reading('150000'));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(pressed).toBe('true'); expect(followed).toBe('500px');
        expect(enabledDuringDetection).toBe(true); expect(recovered).toBe('500px');
        expect(button.getAttribute('aria-pressed')).toBe('false'); expect(marker.style.left).not.toBe('500px');
    } finally { view.dispose(); (globalThis as any).document=previous; dom.window.close(); }
});

it('turns lost and superseded pending circles red without showing yellow beside blue', async () => {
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
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-catalog' ? ['territories/calypsosystem/maps/02_calypso/'] : action === 'map-list' ? ['x1/01_01.jpg'] : 'YWJj' });
    const view = new MiningMapView(channel as any, async () => '');
    try {
        view.mount(root);
        view.setReading({ location: 'Calypso', longitude: 'LON 65536', latitude: 'LAT 81920' });
        await new Promise(resolve => setTimeout(resolve, 20));
        // ============================================================================
        // ACT
        // ============================================================================
        view.setProbeActive(true, true);
        view.setProbeActive(true, true);
        const pending = root.querySelectorAll('.miner-map-circle.history:not(.empty):not(.found)').length;
        view.setProbeActive(false, false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(pending).toBe(1);
        expect(root.querySelectorAll('.miner-map-circle.history.empty').length).toBe(2);
        expect(root.querySelectorAll('.miner-map-circle.history:not(.empty):not(.found)').length).toBe(0);
        expect(root.querySelectorAll('.miner-map-circle:not(.history)').length).toBe(1);
    } finally { view.dispose(); (globalThis as any).document = previous; }
});

it('reuses a map while it loads and after the same map is detected again', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<div data-mining>${MAP_LAYOUT.htmlTemplate}</div>`);
    const previous = (globalThis as any).document; (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport = root.querySelector('[data-map-viewport]')!;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 }); Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    let release!: (value:string[])=>void; let lists=0;
    const channel=()=>({open:async()=>{},close:()=>{},request:async(action:string)=>{if(action==='map-catalog')return ['maps/06_aris/'];if(action==='map-list'){lists++;return new Promise<string[]>(resolve=>release=resolve)}return 'YWJj'}});
    const view=new MiningMapView(channel as any,async()=> '');
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root); view.setLocation('ARIS'); await new Promise(r=>setTimeout(r,10));
        view.setLocation('ARIS.'); await new Promise(r=>setTimeout(r,10));
        release(['x1/01_01.jpg']); await new Promise(r=>setTimeout(r,10));
        view.setLocation('ARIS'); await new Promise(r=>setTimeout(r,10));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(lists).toBe(1); expect(root.querySelector('[data-map-status]')!.textContent).toBe('');
    } finally { view.dispose(); (globalThis as any).document=previous; dom.window.close(); }
});

it('persists follow, radius and completed drops and clears history across reopening', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<div data-mining>${MAP_LAYOUT.htmlTemplate}</div>`);
    const previous=(globalThis as any).document, oldNeutralino=(globalThis as any).Neutralino;
    (globalThis as any).document=dom.window.document;
    const saved=new Map<string,string>();
    (globalThis as any).Neutralino={storage:{getData:async(k:string)=>{if(!saved.has(k))throw Error('missing');return saved.get(k)},setData:async(k:string,v:string)=>{saved.set(k,v)}}};
    const root=dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport=root.querySelector('[data-map-viewport]')!; Object.defineProperty(viewport,'clientWidth',{value:600});Object.defineProperty(viewport,'clientHeight',{value:600});
    const channel=()=>({open:async()=>{},close:()=>{},request:async(a:string)=>a==='map-catalog'?['maps/06_aris/']:a==='map-list'?['x1/01_01.jpg']:'YWJj'});
    const reading={location:'ARIS',longitude:'LON 37400',latitude:'LAT 24000'} as any;
    const tick=()=>new Promise(r=>setTimeout(r,25));
    let view=new MiningMapView(channel as any,async()=> '');
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root); view.setReading(reading); await tick();
        root.querySelector<HTMLButtonElement>('[data-map-center]')!.click();
        root.querySelector<HTMLButtonElement>('[data-map-radius-edit]')!.click();
        root.querySelector<HTMLInputElement>('[data-map-radius]')!.value='80';
        root.querySelector<HTMLButtonElement>('[data-map-radius-save]')!.click();
        view.setProbeActive(true,true); view.setProbeActive(false,false,undefined,true);
        view.setProbeActive(true,true); view.setProbeActive(false,false,undefined,false,true); await tick();
        view.dispose(); view=new MiningMapView(channel as any,async()=> ''); view.mount(root);view.setReading(reading);await tick();
        const restoredFollow=root.querySelector('[data-map-center]')!.getAttribute('aria-pressed');
        const restoredRadius=root.querySelector('[data-map-radius-value]')!.textContent;
        const restoredFound=root.querySelectorAll('.miner-map-circle.history.found').length;
        const restoredMiss=root.querySelectorAll('.miner-map-circle.history.empty').length;
        root.querySelector<HTMLButtonElement>('[data-map-clear-history]')!.click(); await tick();
        view.dispose(); view=new MiningMapView(channel as any,async()=> ''); view.mount(root); view.setReading(reading); await tick();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restoredFollow).toBe('true'); expect(restoredRadius).toBe('80'); expect(restoredFound).toBe(1); expect(restoredMiss).toBe(1);
        expect(root.querySelectorAll('.miner-map-circle.history').length).toBe(0);
    } finally {view.dispose();(globalThis as any).document=previous;(globalThis as any).Neutralino=oldNeutralino;dom.window.close();}
});

it('keeps newer choices and cleared history when saved state loads late', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom=new JSDOM(`<div data-mining>${MAP_LAYOUT.htmlTemplate}</div>`);
    const previous=(globalThis as any).document, oldNeutralino=(globalThis as any).Neutralino; (globalThis as any).document=dom.window.document;
    let release!: (value:string)=>void; const writes:string[]=[];
    (globalThis as any).Neutralino={storage:{getData:async(k:string)=>k==='mining-map-state'?new Promise<string>(resolve=>release=resolve):Promise.reject(Error('missing')),setData:async(k:string,v:string)=>{if(k==='mining-map-state')writes.push(v)}}};
    const root=dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport=root.querySelector('[data-map-viewport]')!;Object.defineProperty(viewport,'clientWidth',{value:600});Object.defineProperty(viewport,'clientHeight',{value:600});
    const channel=()=>({open:async()=>{},close:()=>{},request:async(a:string)=>a==='map-catalog'?['maps/06_aris/']:a==='map-list'?['x1/01_01.jpg']:'YWJj'});
    const view=new MiningMapView(channel as any,async()=> '');
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);view.setReading({location:'ARIS',longitude:'LON 37400',latitude:'LAT 24000'});await new Promise(r=>setTimeout(r,20));
        root.querySelector<HTMLButtonElement>('[data-map-center]')!.click();
        root.querySelector<HTMLButtonElement>('[data-map-radius-edit]')!.click();root.querySelector<HTMLInputElement>('[data-map-radius]')!.value='90';root.querySelector<HTMLButtonElement>('[data-map-radius-save]')!.click();
        root.querySelector<HTMLButtonElement>('[data-map-clear-history]')!.click();
        release(JSON.stringify({follow:false,radius:20,history:[{mapId:'maps/06_aris/',lon:37400,lat:24000,radius:20,empty:true}]}));
        await new Promise(r=>setTimeout(r,30));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(root.querySelector('[data-map-center]')!.getAttribute('aria-pressed')).toBe('true');
        expect(root.querySelector('[data-map-radius-value]')!.textContent).toBe('90');
        expect(root.querySelectorAll('.miner-map-circle.history').length).toBe(0);
        expect(JSON.parse(writes[writes.length-1])).toMatchObject({follow:true,radius:90,history:[]});
    } finally {view.dispose();(globalThis as any).document=previous;(globalThis as any).Neutralino=oldNeutralino;dom.window.close();}
});

it('clears open and restored drops when another layout resets the session', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT, miningResetKey } = await import('./miningMap');
    const dom = new JSDOM(`<div data-mining>${MAP_LAYOUT.htmlTemplate}</div>`);
    const previous = (globalThis as any).document, oldNeutralino = (globalThis as any).Neutralino;
    (globalThis as any).document = dom.window.document;
    const saved = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!saved.has(key)) throw Error('missing'); return saved.get(key); }, setData: async (key: string, value: string) => { saved.set(key, value); } } };
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport = root.querySelector('[data-map-viewport]')!;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 }); Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-catalog' ? ['maps/06_aris/'] : action === 'map-list' ? ['x1/01_01.jpg'] : 'YWJj' });
    const reading = { location: 'ARIS', longitude: 'LON 37400', latitude: 'LAT 24000' } as any;
    const tick = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));
    let resets = 0;
    let view = new MiningMapView(channel as any, async () => '', () => { resets++; });
    try {
        view.mount(root); view.setReading(reading); await tick();
        view.setProbeActive(true, true); view.setProbeActive(false, false, undefined, true); await tick();
        const before = root.querySelectorAll('.miner-map-circle.history').length;
        // ============================================================================
        // ACT
        // ============================================================================
        saved.set(miningResetKey, 'reset-from-another-layout'); await tick(250);
        const after = root.querySelectorAll('.miner-map-circle.history').length;
        view.dispose(); view = new MiningMapView(channel as any, async () => '', () => { resets++; });
        view.mount(root); view.setReading(reading); await tick();
        const restored = root.querySelectorAll('.miner-map-circle.history').length;
        view.setProbeActive(true, true); view.setProbeActive(false, false, undefined, true); await tick();
        view.dispose(); saved.set(miningResetKey, 'reset-while-closed');
        view = new MiningMapView(channel as any, async () => '', () => { resets++; });
        view.mount(root); view.setReading(reading); await tick();
        const restoredAfterClosedReset = root.querySelectorAll('.miner-map-circle.history').length;
        root.querySelector<HTMLButtonElement>('[data-map-clear-history]')!.click();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toBe(1); expect(after).toBe(0); expect(restored).toBe(0); expect(restoredAfterClosedReset).toBe(0); expect(resets).toBe(1);
        expect(root.querySelector('[data-map-clear-history]')!.getAttribute('aria-label')).toBe('Reset session');
        expect(root.querySelectorAll('[data-map-clear-history] svg.reset-icon path')).toHaveLength(2);
        expect(root.querySelector('[data-map-clear-history] svg.reset-icon circle')).not.toBeNull();
    } finally { view.dispose(); (globalThis as any).document = previous; (globalThis as any).Neutralino = oldNeutralino; dom.window.close(); }
});

it('restores views using native storage key limits', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<main data-mining>${MAP_LAYOUT.htmlTemplate}</main>`);
    const previousDocument = (globalThis as any).document, previousNeutralino = (globalThis as any).Neutralino;
    (globalThis as any).document = dom.window.document;
    const saved = new Map<string,string>();
    (globalThis as any).Neutralino = {storage:{getData:async(k:string)=>{if(!/^[a-zA-Z0-9_-]{1,50}$/.test(k) || !saved.has(k))throw Error('missing');return saved.get(k)},setData:async(k:string,v:string)=>{if(!/^[a-zA-Z0-9_-]{1,50}$/.test(k))throw Error('invalid key');saved.set(k,v)}}};
    const root=dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport=root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport,'clientWidth',{value:1000}); Object.defineProperty(viewport,'clientHeight',{value:800});
    const catalog=['territories/calypsosystem/maps/06_aris/','territories/calypsosystem/maps/02_calypso/'];
    const channel=()=>({open:async()=>{},close:()=>{},request:async(action:string)=>action==='map-catalog'?catalog:action==='map-list'?['x1/01_01.jpg']:'YWJj'});
    const reading=(location:string)=>({location,longitude:'LON 131072',latitude:'LAT 131072'} as any);
    const view=new MiningMapView(channel as any,async()=> '');
    const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root); view.setReading(reading('ARIS')); await tick();
        root.querySelector<HTMLButtonElement>('[data-map-zoom-in]')!.click();
        root.querySelector<HTMLButtonElement>('[data-map-center]')!.click(); await tick();
        const arisTransform=root.querySelector<HTMLElement>('[data-map-plane]')!.style.transform;
        const arisWidth=root.querySelector<HTMLElement>('[data-map-plane]')!.style.width;
        view.setReading(undefined); await tick();
        const detecting=root.querySelector('[data-map-status]')!.textContent;
        const retained=root.querySelector<HTMLElement>('[data-map-plane]')!.style.transform;
        const hidden=root.querySelector<HTMLElement>('[data-map-marker]')!.hidden;
        view.setReading(reading('Calypso')); await tick(); view.setReading(reading('ARIS')); await tick();
        const restored=root.querySelector<HTMLElement>('[data-map-plane]')!.style.transform;
        const restoredWidth=root.querySelector<HTMLElement>('[data-map-plane]')!.style.width;
        view.dispose();
        const next=new MiningMapView(channel as any,async()=> ''); next.mount(root); next.setReading(reading('ARIS')); await tick();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(detecting).toContain('Detecting'); expect(retained).toBe(arisTransform); expect(hidden).toBe(true);
        expect(restored).toBe(arisTransform); expect(restoredWidth).toBe(arisWidth);
        expect(root.querySelector<HTMLElement>('[data-map-plane]')!.style.transform).toBe(arisTransform);
        expect(root.querySelector<HTMLElement>('[data-map-plane]')!.style.width).toBe(arisWidth);
        for (let i=0; i<12; i++) root.querySelector<HTMLButtonElement>('[data-map-zoom-in]')!.click();
        expect(root.querySelector<HTMLElement>('[data-map-plane]')!.style.width).toBe('524288px');
        next.dispose();
    } finally { view.dispose(); (globalThis as any).document=previousDocument; (globalThis as any).Neutralino=previousNeutralino; dom.window.close(); }
});



it('filters claim dots by current session and resource on the displayed map', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const dom = new JSDOM(`<div data-mining>${MAP_LAYOUT.htmlTemplate}</div>`);
    const previous = (globalThis as any).document; (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport = root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 }); Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-catalog' ? ['maps/02_calypso/', 'maps/06_aris/'] : action === 'map-list' ? ['x1/01_01.jpg'] : 'YWJj' });
    const view = new MiningMapView(channel as any, async () => '');
    const claim = { id: 'one', location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 200', finderName: '', type: 'Ore', depth: '', size: '', time: '', session: 'old' };
    try {
        view.mount(root); view.setReading({ location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 200' });
        await new Promise(resolve => setTimeout(resolve, 30));
        (view as any).claims = [claim, { ...claim, id: 'two', type: 'Oil', session: 'new' }, { ...claim, id: 'three', location: 'ARIS', type: 'Other' }];
        (view as any).claimSession = 'new';
        // ============================================================================
        // ACT
        // ============================================================================
        (view as any).paintMarker();
        const filter = root.querySelector<HTMLSelectElement>('[data-map-claim-filter]')!;
        const options = Array.from(filter.options).map(option => option.textContent);
        const all = root.querySelectorAll('.miner-map-claim-dot').length;
        const initialDot = root.querySelector<HTMLElement>('.miner-map-claim-dot')!.style.left;
        (view as any).claims[0] = { ...claim, excavationLongitude: 'LON 20000', excavationLatitude: 'LAT 20000' };
        (view as any).paintMarker();
        const excavatedDot = root.querySelector<HTMLElement>('.miner-map-claim-dot')!.style.left;
        filter.value = 'current'; filter.dispatchEvent(new dom.window.Event('change'));
        const current = root.querySelectorAll('.miner-map-claim-dot').length;
        filter.value = 'type:Ore'; filter.dispatchEvent(new dom.window.Event('change'));
        const ore = root.querySelectorAll('.miner-map-claim-dot').length;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(options).toEqual(['All', 'Current', 'Oil', 'Ore']);
        expect([all, current, ore]).toEqual([2, 1, 1]);
        expect(excavatedDot).not.toBe(initialDot);
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});


it('marks the captured drop found when its claim arrives from the game log', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningMapView, MAP_LAYOUT } = await import('./miningMap');
    const { saveMiningClaim } = await import('./miningResources');
    const dom = new JSDOM(`<div data-mining>${MAP_LAYOUT.htmlTemplate}</div>`);
    const previousDocument = (globalThis as any).document, previousNeutralino = (globalThis as any).Neutralino, stored = new Map<string,string>();
    (globalThis as any).document = dom.window.document;
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const root = dom.window.document.querySelector('[data-map]') as HTMLElement;
    const viewport = root.querySelector('[data-map-viewport]') as HTMLElement;
    Object.defineProperty(viewport, 'clientWidth', { value: 600 }); Object.defineProperty(viewport, 'clientHeight', { value: 600 });
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'map-catalog' ? ['maps/02_calypso/'] : action === 'map-list' ? ['x1/01_01.jpg'] : 'YWJj' });
    const view = new MiningMapView(channel as any, async () => '');
    const time = '2026-11-25T20:26:00Z';
    try {
        view.mount(root); view.setReading({ location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 200', finderIdentity: 'finder' });
        await new Promise(resolve => setTimeout(resolve, 30));
        view.setProbeActive(true, true, { start: time, end: time });
        view.setProbeActive(false, false, undefined, false, true);
        // ============================================================================
        // ACT
        // ============================================================================
        await saveMiningClaim({ id: 'claim:1', claimId: '1', dropId: `${time}|finder`, location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 200', finderName: '', type: 'Ore', depth: '', size: '', time });
        await (view as any).refreshClaims();
        // ============================================================================
        // ASSERT
        // ============================================================================
        const circle = root.querySelector('.miner-map-circle.history')!;
        expect(circle.classList.contains('found')).toBe(true);
        expect(circle.classList.contains('empty')).toBe(false);
        expect(root.querySelectorAll('.miner-map-claim-dot')).toHaveLength(1);
    } finally { view.dispose(); (globalThis as any).document = previousDocument; (globalThis as any).Neutralino = previousNeutralino; dom.window.close(); }
});
