import { expect, it } from 'bun:test';
import { creditMiningLoot, observeMiningLoot, MiningLootTracker, loadMiningResources, loadMiningClaimArchive, saveMiningResource, saveMiningClaim, parseMiningClaim, MiningResourcesView, MINING_RESOURCES_LAYOUT } from './miningResources';

it('reconciles joined OCR names in either order and repairs saved duplicates', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino, stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const found = { id: 'drop', location: 'Calypso', longitude: 'LON 12', latitude: 'LAT 34', finderName: 'Finder', type: 'BlausariamStone', depth: '344 m', size: 'III', time: '2026-11-25T20:26:00Z' };
    const claim = { ...found, id: 'claim:1', dropId: 'drop', claimId: '1', type: 'Blausariam Stone', depth: '', size: '' };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await saveMiningClaim(claim);
        await saveMiningResource(found);
        const live = await loadMiningResources();
        stored.set('mining-resource-history', '[]');
        await saveMiningResource(found);
        await saveMiningClaim(claim);
        const reverse = await loadMiningResources();
        stored.set('mining-resource-history', JSON.stringify([found, claim]));
        const repaired = await loadMiningResources();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(live).toHaveLength(1);
        expect(reverse).toHaveLength(1);
        expect(repaired).toHaveLength(1);
        expect(repaired[0]).toMatchObject({ claimId: '1', type: 'Blausariam Stone', depth: '344 m' });
    } finally { (globalThis as any).Neutralino = previous; }
});

it('matches log claims to a drop without merging distinct events', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino, stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const found = { id: 'drop', location: 'Calypso', longitude: 'LON 12', latitude: 'LAT 34', finderName: 'Finder', type: 'Blausariam Stone', depth: '344 m', size: 'III', time: '2026-11-25T20:26:00Z' };
    const claim = { ...found, id: 'claim:1', dropId: 'drop', claimId: '1', depth: '', size: '' };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const parsed = parseMiningClaim('2026-11-25 20:26:03 [System] [] You have claimed a resource! (Blausariam Stone)');
        await saveMiningResource(found);
        await saveMiningClaim(claim);
        await saveMiningClaim(claim);
        await saveMiningClaim({ ...claim, id: 'claim:2', claimId: '2', type: 'Lysterium Stone' });
        const list = await loadMiningResources();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(parsed?.name).toBe('Blausariam Stone');
        expect(list).toHaveLength(2);
        expect(list.find(row => row.claimId === '1')).toMatchObject({ depth: '344 m', type: 'Blausariam Stone' });
        expect(list.find(row => row.claimId === '2')).toMatchObject({ longitude: 'LON 12', type: 'Lysterium Stone' });
    } finally { (globalThis as any).Neutralino = previous; }
});

it('associates claim log messages with the latest observed drop', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino, stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const seen: string[] = [], tracker = new MiningLootTracker(id => seen.push(id));
    try {
        tracker.reading({ location: 'Calypso', longitude: 'LON 10', latitude: 'LAT 20', finderName: 'Finder', probeState: 'sending', captureEnd: '2026-11-25T20:25:00Z' });
        tracker.reading({ location: 'Calypso', longitude: 'LON 10', latitude: 'LAT 20', finderName: 'Finder', probeState: 'empty' });
        tracker.reading({ location: 'Calypso', longitude: 'LON 30', latitude: 'LAT 40', finderName: 'Finder', probeState: 'sending', captureEnd: '2026-11-25T20:26:00Z' });
        tracker.reading(undefined);
        // ============================================================================
        // ACT
        // ============================================================================
        tracker.receive([{ id: 'one', text: '2026-11-25 20:26:03 [System] [] You have claimed a resource! (Blausariam Stone)' }, { id: 'two', text: '2026-11-25 20:26:03 [System] [] You have claimed a resource! (Lysterium Stone)' }]);
        await new Promise(resolve => setTimeout(resolve, 50));
        const rows = await loadMiningResources();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(seen).toEqual(['one', 'two']);
        expect(rows).toHaveLength(2);
        expect(rows.every(row => row.longitude === 'LON 30')).toBe(true);
    } finally { tracker.dispose(); (globalThis as any).Neutralino = previous; }
});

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
        expect(root.textContent).toContain('Excavated: -- PED');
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


it('credits unique loot only to one matching claim within its original radius', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const claim = { id: 'one', location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 100', finderName: '', type: 'Ore', depth: '', size: '', time: '2026-01-01T00:00:00Z', radius: 50 };
    const loot = { id: 'loot-1', name: 'Ore', valuePed: 0.04, location: 'Calypso', longitude: 'LON 130', latitude: 'LAT 140', time: Date.parse('2026-01-01T00:01:00Z') };
    try {
        await saveMiningResource(claim);
        // ============================================================================
        // ACT
        // ============================================================================
        await creditMiningLoot({ ...loot, location: '02_Calypso' });
        await creditMiningLoot(loot);
        await creditMiningLoot({ ...loot, id: 'outside', longitude: 'LON 131' });
        await saveMiningResource({ ...claim, id: 'two' });
        const ambiguousHandled = await creditMiningLoot({ ...loot, id: 'ambiguous' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        const list = await loadMiningResources();
        expect(ambiguousHandled).toBe(true);
        expect(list.find(item => item.id === 'one')?.excavatedPed).toBe(0.04);
        expect(list.find(item => item.id === 'two')?.excavatedPed).toBeUndefined();
        expect(list.find(item => item.id === 'two')?.excavationLongitude).toBeUndefined();
    } finally { (globalThis as any).Neutralino = previous; }
});


it('credits timely loot and deduplicates replay after restarting the tracker', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const restartedTracker = new MiningLootTracker();
    const time = Date.parse('2026-01-01T00:00:10Z');
    const position = { location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 100', captureEnd: '2026-01-01T00:00:09.900Z' };
    const line = { id: 'stable-id', text: '2026-01-01 00:00:10 [System] [] You received Ore x (3) Value: 1.00 PED' };
    try {
        await saveMiningResource({ id: 'claim', location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 100', finderName: '', type: 'Ore', depth: '', size: '', time: '2026-01-01T00:00:00Z', radius: 50 });
        // ============================================================================
        // ACT
        // ============================================================================
        await observeMiningLoot([line], time + 100, [position]);
        restartedTracker.reading(position);
        restartedTracker.receive([line, { ...line, id: 'distinct-event' }], time + 100);
        await restartedTracker.flush(time + 200);
        await observeMiningLoot([{ ...line, id: 'late' }], time + 10000, [position]);
        await observeMiningLoot([{ ...line, id: 'future' }], time + 1500, [{ ...position, captureEnd: '2026-01-01T00:00:11.100Z' }]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((await loadMiningResources())[0].excavatedPed).toBe(2);
    } finally { restartedTracker.dispose(); (globalThis as any).Neutralino = previous; }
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


it('waits for delayed radar and claim readings and drops pending loot on reset', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const tracker = new MiningLootTracker();
    const time = Date.parse('2026-01-01T00:00:10Z');
    const position = { location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 100', captureEnd: '2026-01-01T00:00:09.900Z' };
    const line = { id: 'one', text: '2026-01-01 00:00:10 [System] [] You received Ore x (3) Value: 1.00 PED' };
    const claim = { id: 'claim', location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 100', finderName: '', type: 'Ore', depth: '', size: '', time: '2026-01-01T00:00:00Z', radius: 50 };
    try {
        tracker.receive([line], time + 100);
        await tracker.flush(time + 200);
        tracker.reading(position);
        await tracker.flush(time + 300);
        // ============================================================================
        // ACT
        // ============================================================================
        await saveMiningResource(claim);
        await tracker.flush(time + 400);
        tracker.receive([{ ...line, id: 'two' }], time + 100);
        await new Promise(resolve => setTimeout(resolve, 0));
        stored.set('mining-map-reset', 'new-session');
        await saveMiningResource({ ...claim, id: 'new-claim' });
        await tracker.flush(time + 500);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.parse(stored.get('mining-resource-history')!)[0].excavatedPed).toBe(1);
        expect((await loadMiningResources())[0].excavatedPed).toBeUndefined();
    } finally { tracker.dispose(); (globalThis as any).Neutralino = previous; }
});


it('retains reconciled claims across session resets', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino, stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const found = { id: 'drop', location: 'Calypso', longitude: 'LON 12', latitude: 'LAT 34', finderName: 'Finder', type: 'Ore', depth: '', size: '', time: '2026-11-25T20:26:00Z' };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await saveMiningResource(found);
        await saveMiningClaim({ ...found, id: 'claim:1', claimId: '1', dropId: 'drop' });
        stored.set('mining-map-reset', 'next');
        await saveMiningResource({ ...found, id: 'new', type: 'Oil' });
        const archive = await loadMiningClaimArchive();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(archive).toHaveLength(2);
        expect(archive.find(item => item.claimId === '1')?.session).toBe('');
        expect(archive.find(item => item.id === 'new')?.session).toBe('next');
    } finally { (globalThis as any).Neutralino = previous; }
});


it('retains the first unambiguous excavation position in the all-time claim', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino, stored = new Map<string, string>();
    (globalThis as any).Neutralino = { storage: { getData: async (key: string) => { if (!stored.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return stored.get(key); }, setData: async (key: string, value: string) => { stored.set(key, value); } } };
    const claim = { id: 'drop', location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 100', finderName: '', type: 'Ore', depth: '', size: '', time: '2026-01-01T00:00:00Z', radius: 50 };
    const loot = { id: 'one', name: 'Ore', valuePed: 1, location: 'Calypso', longitude: 'LON 120', latitude: 'LAT 130', time: Date.parse('2026-01-01T00:01:00Z') };
    try {
        await saveMiningResource(claim);
        // ============================================================================
        // ACT
        // ============================================================================
        await creditMiningLoot(loot);
        await creditMiningLoot({ ...loot, id: 'two', longitude: 'LON 125' });
        await saveMiningClaim({ ...claim, id: 'claim:1', claimId: '1', dropId: 'drop' });
        stored.set('mining-map-reset', 'new-session');
        const archive = await loadMiningClaimArchive();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(archive).toHaveLength(1);
        expect(archive[0]).toMatchObject({ claimId: '1', longitude: 'LON 100', excavationLongitude: 'LON 120', excavationLatitude: 'LAT 130' });
    } finally { (globalThis as any).Neutralino = previous; }
});
