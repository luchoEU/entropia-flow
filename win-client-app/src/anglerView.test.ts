import { expect, it } from 'bun:test';
const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
import { AnglerView } from './anglerView';

it('renders catch details safely and deletes the chosen record', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const dom = new JSDOM('<div data-angler><div data-angler-list>Loading</div><div data-angler-error></div></div>');
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const removed: string[] = [];
    let rows = [{ id: '1', fish: '<fish>', time: '2026-11-25T20:26:03.000Z', location: 'Calypso', longitude: 'LON 10', latitude: 'LAT 20' }];
    const view = new AnglerView(async id => { removed.push(id); rows = []; }, async () => rows);
    const root = dom.window.document.querySelector('[data-angler]') as HTMLElement;
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(root);
        await new Promise(resolve => setTimeout(resolve, 0));
        const text = root.textContent;
        const markup = root.innerHTML;
        root.querySelector('button')!.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(text).toContain('<fish>');
        expect(text).toContain('2026-11-25 20:26:03 UTC');
        expect(text).toContain('Calypso · LON 10 · LAT 20');
        expect(markup).toContain('&lt;fish&gt;');
        expect(removed).toEqual(['1']);
        expect(root.textContent).toContain('No catches yet.');
    } finally { view.dispose(); (globalThis as any).document = previous; dom.window.close(); }
});
