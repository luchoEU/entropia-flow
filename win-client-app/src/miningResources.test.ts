import { expect, it } from 'bun:test';
import { loadMiningResources, saveMiningResource, MiningResourcesView, MINING_RESOURCES_LAYOUT } from './miningResources';

it('persists found resources once and displays their captured details', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    let stored = '';
    (globalThis as any).Neutralino = { storage: { getData: async () => stored, setData: async (_: string, value: string) => { stored = value; } } };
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
