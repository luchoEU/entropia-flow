import { expect, it } from 'bun:test';
import { loadMiningResources, saveMiningResource, MiningResourcesView, MINING_RESOURCES_LAYOUT } from './miningResources';

it('persists found resources once and displays their captured details', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM(MINING_RESOURCES_LAYOUT.htmlTemplate);
    const previousDocument = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const resource = { id: 'sample', location: 'Calypso', longitude: 'LON 12', latitude: 'LAT 34', finderName: 'Finder', type: 'Aether Dust', depth: '344 m', size: 'Minimal (1)', time: '2026-11-17T00:00:00Z' };
    const view = new MiningResourcesView();
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await saveMiningResource(resource);
        await saveMiningResource(resource);
        const saved = await loadMiningResources();
        const root = dom.window.document.querySelector('[data-mining-resources]');
        view.mount(root);
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved).toEqual([resource]);
        expect(root.textContent).toContain('Aether Dust');
        expect(root.textContent).toContain('LON 12');
        expect(root.textContent).toContain('344 m');
    } finally { view.dispose(); (globalThis as any).document = previousDocument; (globalThis as any).Neutralino = previous; dom.window.close(); }
});


it('clears resources after reset and rejects delayed old writes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const stored = new Map<string, string>();
    let release!: () => void, entered!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    let delay = false;
    (globalThis as any).Neutralino = { storage: {
        getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); },
        setData: async (key: string, value: string) => { if (delay && key.startsWith('mining-resource-history')) { entered(); await blocked; delay = false; } stored.set(key, value); },
    } };
    const old = { id: 'old', location: 'Calypso', longitude: '12', latitude: '34', finderName: '', type: 'Old', depth: '', size: '', time: '' };
    try {
        await saveMiningResource(old);
        delay = true;
        const pending = saveMiningResource({ ...old, id: 'delayed' });
        await started;
        // ============================================================================
        // ACT
        // ============================================================================
        stored.set('mining-map-reset', 'new-session');
        const afterReset = await loadMiningResources();
        release(); await pending;
        const afterDelayedWrite = await loadMiningResources();
        const fresh = { ...old, id: 'fresh', type: 'New' };
        await saveMiningResource(fresh);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(afterReset).toEqual([]);
        expect(afterDelayedWrite).toEqual([]);
        expect(await loadMiningResources()).toEqual([fresh]);
    } finally { release?.(); (globalThis as any).Neutralino = previous; }
});

it('updates an open resource list when another layout resets', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino, previousDocument = (globalThis as any).document;
    const stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM(MINING_RESOURCES_LAYOUT.htmlTemplate);
    (globalThis as any).document = dom.window.document;
    const view = new MiningResourcesView();
    try {
        await saveMiningResource({ id: 'old', location: '', longitude: '', latitude: '', finderName: '', type: 'Old resource', depth: '', size: '', time: '' });
        const root = dom.window.document.querySelector('[data-mining-resources]');
        view.mount(root); await new Promise(resolve => setTimeout(resolve, 30));
        const before = root.textContent;
        // ============================================================================
        // ACT
        // ============================================================================
        stored.set('mining-map-reset', 'new-session');
        await new Promise(resolve => setTimeout(resolve, 2300));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toContain('Old resource');
        expect(root.textContent).toContain('No resources found yet.');
    } finally { view.dispose(); (globalThis as any).document = previousDocument; (globalThis as any).Neutralino = previous; dom.window.close(); }
});

it('retains legacy resources when a reset token already exists at upgrade', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const resource = { id: 'legacy', location: '', longitude: '', latitude: '', finderName: '', type: 'Legacy', depth: '', size: '', time: '' };
    const stored = new Map<string, string>([['mining-map-reset', 'existing-token'], ['mining-resource-history', JSON.stringify([resource])]]);
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const before = await loadMiningResources();
        stored.set('mining-map-reset', 'later-reset');
        const after = await loadMiningResources();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toEqual([resource]);
        expect(after).toEqual([]);
    } finally { (globalThis as any).Neutralino = previous; }
});


it('prepares an optional resource history when the storage directory does not exist yet', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: {
        getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTDIR', message: 'Storage directory does not exist' }; return stored.get(key); },
        setData: async (key: string, value: string) => { stored.set(key, value); },
    } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await loadMiningResources();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual([]);
        expect(stored.get('mining-resource-history-migrated')).toBe('1');
    } finally { (globalThis as any).Neutralino = previous; }
});

it('recovers from a storage failure while the list remains open', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino, previousDocument = (globalThis as any).document;
    let unavailable = true;
    (globalThis as any).Neutralino = { storage: { getData: async () => { throw { code: unavailable ? 'NE_ST_STKEYRE' : 'NE_ST_NOSTKEX' }; }, setData: async () => { if (unavailable) throw Error('unavailable'); } } };
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM(MINING_RESOURCES_LAYOUT.htmlTemplate);
    (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-mining-resources]');
    const view = new MiningResourcesView();
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root); await new Promise(resolve => setTimeout(resolve, 20));
        const error = root.textContent;
        unavailable = false;
        await new Promise(resolve => setTimeout(resolve, 2100));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(error).toContain('Unable to load resources');
        expect(root.textContent).toContain('No resources found yet.');
    } finally { view.dispose(); (globalThis as any).document = previousDocument; (globalThis as any).Neutralino = previous; dom.window.close(); }
});

it('loads and saves a reset generation using valid storage keys', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const stored = new Map<string, string>([['mining-map-reset', '01234567-89ab-cdef-0123-456789abcdef']]);
    (globalThis as any).Neutralino = { storage: {
        getData: async (key: string) => { if (key.length > 50) throw { code: 'NE_ST_INVSTKY' }; if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); },
        setData: async (key: string, value: string) => { if (key.length > 50) throw { code: 'NE_ST_INVSTKY' }; stored.set(key, value); },
    } };
    const resource = { id: 'valid', location: '', longitude: '', latitude: '', finderName: '', type: 'Ore', depth: '', size: '', time: '' };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await saveMiningResource(resource);
        const result = await loadMiningResources();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual([resource]);
    } finally { (globalThis as any).Neutralino = previous; }
});

it('finishes a slow read when the layout is mounted again', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino, previousDocument = (globalThis as any).document;
    let release!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (key === 'mining-resource-history-migrated') { await blocked; return '1'; } throw { code: 'NE_ST_NOSTKEX' }; }, setData: async () => {} } };
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM(MINING_RESOURCES_LAYOUT.htmlTemplate);
    (globalThis as any).document = dom.window.document;
    const root = dom.window.document.querySelector('[data-mining-resources]');
    const view = new MiningResourcesView();
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root); view.mount(root); release();
        await new Promise(resolve => setTimeout(resolve, 20));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(root.textContent).toContain('No resources found yet.');
    } finally { release(); view.dispose(); (globalThis as any).document = previousDocument; (globalThis as any).Neutralino = previous; dom.window.close(); }
});
