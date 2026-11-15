import { expect, it } from 'bun:test';
import { runMiningReader, validateMiningReading } from './miningReader';

it('accepts changing location and labeled coordinates and rejects malformed readings', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const reading = { location: 'Arkadia', longitude: 'lon 12345', latitude: 'LAT 71120' };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = validateMiningReading(reading);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual({ location: 'Arkadia', longitude: 'LON 12345', latitude: 'LAT 71120' });
    expect(validateMiningReading({ ...reading, longitude: 'LON 12x' })).toBeUndefined();
    expect(validateMiningReading({ ...reading, location: '' })).toBeUndefined();
});

it('clears failed readings and recalibrates before recovering', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController();
    let calibrations = 0, reads = 0;
    const values: unknown[] = [];
    const adapter = {
        calibrate: async () => { calibrations++; return { location: 1, longitude: 2, latitude: 3 }; },
        read: async () => { reads++; return { location: 'Calypso', longitude: reads === 2 ? 'bad' : 'LON 72021', latitude: 'LAT 71120' }; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    await runMiningReader(adapter, controller.signal, value => { values.push(value); if (values.length === 3) controller.abort(); }, async () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calibrations).toBe(2);
    expect(values[1]).toBeUndefined();
    expect(values[2]).toEqual(values[0]);
});

it('offers the Mining layout under the Miner chooser role', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { buildMenuData } = await import('./menuLayout');
    const data = { layouts: { 'entropiaflow.client.mining': { name: 'Mining' } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const menu = buildMenuData({ activeRole: 'miner', searchQuery: '' }, data, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(menu.roles.find(role => role.id === 'miner')?.icon).toBe('⛏️');
    expect(menu.layouts.map(layout => layout.id)).toContain('entropiaflow.client.mining');
});

it('stops without publishing when closed during calibration', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController();
    const values: unknown[] = [];
    let reads = 0;
    const adapter = {
        calibrate: async () => { controller.abort(); return { location: 1, longitude: 2, latitude: 3 }; },
        read: async () => { reads++; return { location: 'Calypso', longitude: 'LON 72021', latitude: 'LAT 71120' }; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    await runMiningReader(adapter, controller.signal, value => values.push(value), async () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(values).toEqual([]);
    expect(reads).toBe(0);
});

it('displays live readings, clears failures, recalibrates, and closes its connection', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningView, MINING_LAYOUT } = await import('./miningReader');
    const dom = new JSDOM(`<main>${MINING_LAYOUT.htmlTemplate}</main>`);
    const root = dom.window.document.querySelector('[data-mining]') as HTMLElement;
    let opened = 0, closed = 0, reads = 0;
    let advance: (() => void) | undefined;
    const wait = (signal: AbortSignal) => new Promise<void>(resolve => { advance = resolve; signal.addEventListener('abort', () => resolve(), { once: true }); });
    const channel = () => ({
        open: async () => { opened++; },
        close: () => { closed++; },
        request: async (action: string) => action === 'mining-calibrate' ? {} : ++reads === 2
            ? { location: 'Calypso', longitude: 'invalid', latitude: 'LAT 71120' }
            : { location: reads === 1 ? 'Calypso' : 'Arkadia', longitude: reads === 1 ? 'LON 72021' : 'LON 12345', latitude: 'LAT 71120' },
    });
    const view = new MiningView(async () => channel(), wait);
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
    const text = () => Array.from(root.querySelectorAll('[data-mining-location], [data-mining-longitude], [data-mining-latitude]')).map((child: Element) => child.textContent);
    // ============================================================================
    // ACT
    // ============================================================================
    view.mount(root);
    await settle();
    const first = text();
    advance!(); await settle();
    const unavailable = text();
    advance!(); await settle();
    const recovered = text();
    view.dispose();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first).toEqual(['Calypso', 'LON 72021', 'LAT 71120']);
    expect(unavailable).toEqual(['--', '--', '--']);
    expect(recovered).toEqual(['Arkadia', 'LON 12345', 'LAT 71120']);
    expect(opened).toBe(2);
    expect(closed).toBe(2);
});

it('shows Detecting while calibration is in progress', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningView, MINING_LAYOUT } = await import('./miningReader');
    const root = new JSDOM(`<main>${MINING_LAYOUT.htmlTemplate}</main>`).window.document.querySelector('[data-mining]') as HTMLElement;
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const channel = { open: async () => {}, close: () => {}, request: async (action: string) => {
        if (action === 'mining-calibrate') { await pending; return {}; }
        return { location: 'Calypso', longitude: 'LON 72021', latitude: 'LAT 71120' };
    } };
    const view = new MiningView(async () => channel, signal => new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true })));
    // ============================================================================
    // ACT
    // ============================================================================
    view.mount(root);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    const during = Array.from(root.querySelectorAll('[data-mining-location], [data-mining-longitude], [data-mining-latitude]')).filter((el: any) => !el.hidden).map(el => el.textContent);
    finish();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    const after = Array.from(root.querySelectorAll('[data-mining-location], [data-mining-longitude], [data-mining-latitude]')).filter((el: any) => !el.hidden).map(el => el.textContent);
    view.dispose();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(during).toEqual(['Detecting...']);
    expect(after).toEqual(['Calypso', 'LON 72021', 'LAT 71120']);
});

it('starts readings at 500 ms intervals without overlapping slow reads', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController();
    let clock = 0, reads = 0;
    const waits: number[] = [], starts: number[] = [];
    const adapter = {
        calibrate: async () => ({ location: 1, longitude: 2, latitude: 3 }),
        read: async () => { starts.push(clock); clock += ++reads === 1 ? 200 : 700; return { location:'ARIS', longitude:'LON 1', latitude:'LAT 2' }; },
    };
    // ============================================================================
    // ACT
    // ============================================================================
    await runMiningReader(adapter, controller.signal, () => { if (reads === 3) controller.abort(); }, async (_signal, ms) => { waits.push(ms); clock += ms; }, () => clock);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(starts).toEqual([0, 500, 1200]);
    expect(waits).toEqual([300, 0]);
});
