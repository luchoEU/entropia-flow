import { expect, it } from 'bun:test';
import { runMiningReader, validateMiningReading } from './miningReader';

it('displays available claim details and clears them with the next reading', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningView, MINING_LAYOUT } = await import('./miningReader');
    const dom = new JSDOM(`<main>${MINING_LAYOUT.htmlTemplate}</main>`);
    const root = dom.window.document.querySelector('[data-mining]') as HTMLElement;
    let resume: (() => void) | undefined;
    let count = 0;
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'mining-calibrate' ? {} : { location: 'ARIS', longitude: 'LON 1', latitude: 'LAT 2', finderName: 'Finder', ...(++count === 1 ? { claimActive: true, claimDepth: '450 m', claimType: 'Lysterium', claimSize: 'III' } : {}) } });
    const view = new MiningView(channel, () => new Promise<void>(resolve => { resume = resolve; }));
    // ============================================================================
    // ACT
    // ============================================================================
    view.mount(root);
    await new Promise(resolve => setTimeout(resolve, 0));
    const claim = root.querySelector<HTMLElement>('[data-mining-claim]')!;
    const first = claim.textContent;
    resume?.();
    await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(first).toContain('450 m');
    expect(first).toContain('Lysterium');
    expect(first).toContain('III');
    expect(claim.hidden).toBe(true);
    view.dispose();
});

it('tracks sending through searching and completes on results', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningView, MINING_LAYOUT } = await import('./miningReader');
    const dom = new JSDOM(`<main>${MINING_LAYOUT.htmlTemplate}</main>`);
    const root = dom.window.document.querySelector('[data-mining]') as HTMLElement;
    const states = ['sending', 'sending', 'searching', undefined, 'empty', 'sending', 'searching', 'found'];
    let index = 0;
    const observations: [boolean, boolean][] = [];
    let resume: (() => void) | undefined;
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => {
        if (action === 'mining-calibrate') return {};
        const position = index++;
        return { location: 'ARIS', longitude: 'LON 1', latitude: 'LAT 2', finderName: 'Finder', probeState: states[position], finderIdentity: 'original' };
    } });
    const view = new MiningView(channel, () => new Promise<void>(resolve => { resume = resolve; }), () => {}, (active, detected) => observations.push([active, detected]));
    // ============================================================================
    // ACT
    // ============================================================================
    view.mount(root);
    for (let i = 0; i < states.length; i++) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (i < states.length - 1) resume?.();
    }
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(observations.filter(([, detected]) => detected)).toEqual([[true, true], [true, true]]);
    expect(observations).toEqual([[false,false], [true,true], [true,false], [true,false], [true,false], [false,false], [true,true], [true,false], [false,false]]);
    view.dispose();
});

it('shows the finder name from a reading and clears it on failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningView, MINING_LAYOUT } = await import('./miningReader');
    const dom = new JSDOM(`<main>${MINING_LAYOUT.htmlTemplate}</main>`);
    const root = dom.window.document.querySelector('[data-mining]') as HTMLElement;
    let next: (() => void) | undefined;
    let count = 0;
    const channel = () => ({ open: async () => {}, close: () => {}, request: async (action: string) => action === 'mining-calibrate' ? {} : ++count === 1 ? { location: 'ARIS', longitude: 'LON 1', latitude: 'LAT 2', finderName: 'TerraMaster 5 (L)' } : { location: '', longitude: '', latitude: '' } });
    const view = new MiningView(channel, () => new Promise<void>(resolve => { next = resolve; }));
    // ============================================================================
    // ACT
    // ============================================================================
    view.mount(root);
    await new Promise(resolve => setTimeout(resolve, 0));
    const label = root.querySelector('[data-mining-finder]') as HTMLElement;
    const visible = !label.hidden && label.textContent === 'TerraMaster 5 (L)';
    next?.();
    await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(visible).toBe(true);
    expect(label.hidden).toBe(true);
    view.dispose();
});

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

it('offers mining layouts under the Miner chooser role', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { buildMenuData } = await import('./menuLayout');
    const data = { layouts: { 'entropiaflow.client.mining': { name: 'Mining' }, 'entropiaflow.client.mining-resources': { name: 'Mining Resources' } } };
    // ============================================================================
    // ACT
    // ============================================================================
    const menu = buildMenuData({ activeRole: 'miner', searchQuery: '' }, data, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(menu.roles.find(role => role.id === 'miner')?.icon).toBe('⛏️');
    expect(menu.layouts.map(layout => layout.id)).toContain('entropiaflow.client.mining');
    expect(menu.layouts.map(layout => layout.id)).toContain('entropiaflow.client.mining-resources');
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

it('records a found resource against the first sending frame', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => stored.get(key) || '', setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const { MiningView } = await import('./miningReader');
    const events: any[] = [];
    const view = new MiningView(undefined, undefined, () => {}, (active, detected, interval, found) => events.push({active, detected, interval, found}));
    const drop = { location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 200', finderName: 'Finder', finderIdentity: 'window', probeState: 'sending', captureStart: '2026-11-17T00:00:00Z', captureEnd: '2026-11-17T00:00:01Z' };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        (view as any).publish(drop);
        (view as any).publish({ ...drop, longitude: 'LON 300', probeState: 'searching' });
        (view as any).publish({ ...drop, longitude: 'LON 400', probeState: 'found', claimType: 'Aether Dust', claimDepth: '344 m', claimSize: 'Minimal (1)' });
        (view as any).publish({ ...drop, longitude: 'LON 400', probeState: 'found', claimType: 'Aether Dust' });
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        const resources = JSON.parse(stored.get('mining-resource-history')!);
        expect(resources).toHaveLength(1);
        expect(resources[0]).toMatchObject({ longitude: 'LON 100', latitude: 'LAT 200', type: 'Aether Dust', depth: '344 m', size: 'Minimal (1)' });
        expect(events.map(event => [event.active, event.detected, event.found])).toEqual([[true,true,false], [true,false,false], [false,false,true], [false,false,false]]);
    } finally { view.dispose(); (globalThis as any).Neutralino = previous; }
});

it('ends an active attempt when the finder becomes unavailable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { MiningView } = await import('./miningReader');
    const events: boolean[] = [];
    const view = new MiningView(undefined, undefined, () => {}, active => events.push(active));
    const reading = { location: 'ARIS', longitude: 'LON 1', latitude: 'LAT 2', finderName: 'Finder', finderIdentity: 'one', probeState: 'sending' };
    // ============================================================================
    // ACT
    // ============================================================================
    (view as any).publish(reading);
    (view as any).publish({ location: 'ARIS', longitude: 'LON 1', latitude: 'LAT 2' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(events).toEqual([true, false]);
});

it('does not restore a claim when reset occurs during its attempt', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: {
        getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); },
        setData: async (key: string, value: string) => { stored.set(key, value); },
    } };
    const { MiningView } = await import('./miningReader');
    const { loadMiningResources } = await import('./miningResources');
    const view = new MiningView();
    const drop = { location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 200', finderName: 'Finder', finderIdentity: 'window', probeState: 'sending', captureStart: '2026-11-17T00:00:00Z', captureEnd: '2026-11-17T00:00:01Z' };
    try {
        (view as any).publish(drop);
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ACT
        // ============================================================================
        stored.set('mining-map-reset', 'new-session');
        (view as any).publish({ ...drop, probeState: 'found', claimType: 'Petonium Stone' });
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await loadMiningResources()).toEqual([]);
    } finally { view.dispose(); (globalThis as any).Neutralino = previous; }
});

it('stores the radius in effect when the probe was captured', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const dropTime = Date.parse('2026-11-17T00:00:01Z');
    const stored = new Map<string, string>([['mining-map-state', JSON.stringify({ radius: 80, radiusBaseline: 50, radiusChanges: [{ at: dropTime + 1000, value: 80 }] })]]);
    (globalThis as any).Neutralino = { storage: {
        getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); },
        setData: async (key: string, value: string) => { stored.set(key, value); },
    } };
    const { MiningView } = await import('./miningReader');
    const { loadMiningResources } = await import('./miningResources');
    const view = new MiningView();
    const drop = { location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 200', finderName: 'Finder', finderIdentity: 'window', probeState: 'sending', captureStart: '2026-11-17T00:00:00Z', captureEnd: '2026-11-17T00:00:01Z' };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        (view as any).publish(drop);
        (view as any).publish({ ...drop, probeState: 'found', claimType: 'Petonium Stone' });
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((await loadMiningResources())[0].radius).toBe(50);
    } finally { view.dispose(); (globalThis as any).Neutralino = previous; }
});

it('backs off after a shared reader connection fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const { MiningView, MINING_LAYOUT } = await import('./miningReader');
    const dom = new JSDOM(`<main>${MINING_LAYOUT.htmlTemplate}</main>`);
    const root = dom.window.document.querySelector('[data-mining]') as HTMLElement;
    const waits: number[] = [];
    let view: InstanceType<typeof MiningView>;
    const channel = { selfScheduled: true, open: async () => { throw new Error('offline'); }, request: async () => ({}), close: () => {} };
    view = new MiningView(async () => channel, async (_signal, ms) => { waits.push(ms); view.dispose(); });
    // ============================================================================
    // ACT
    // ============================================================================
    view.mount(root);
    await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(waits).toEqual([500]);
});
