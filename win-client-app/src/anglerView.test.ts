import { expect, it } from 'bun:test';
const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
import { AnglerView, type AnglerViewSources } from './anglerView';
import type { ClockPlace } from './clock';

const sources = (changes: Partial<AnglerViewSources>): AnglerViewSources => ({
    catches: async () => [], cached: async () => [], download: async () => { throw new Error('offline'); },
    places: async () => [], namePlace: async () => {}, ...changes,
});
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const fish = (name: string) => ({ name, planets: [], biomes: [], lures: [] });
const row = (id: string, name: string) => ({ id, fish: name, time: '2026-11-25T20:26:03.000Z', location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 200' });

const inDom = async (run: (root: HTMLElement) => Promise<void>) => {
    const dom = new JSDOM('<div data-angler><input data-angler-place><button data-angler-place-save></button><div data-angler-status></div><div data-angler-list></div><div data-angler-error></div></div>');
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    try { await run(dom.window.document.querySelector('[data-angler]') as HTMLElement); }
    finally { (globalThis as any).document = previous; dom.window.close(); }
};

it('shows only loot that Entropia Nexus lists as fish', () => inDom(async root => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const view = new AnglerView(async () => {}, sources({ catches: async () => [row('1', 'ruby carp'), row('2', 'Shrapnel')], download: async () => [fish('Ruby Carp')] }));
    // ============================================================================
    // ACT
    // ============================================================================
    view.mount(root);
    await settle();
    view.dispose();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.textContent).toContain('ruby carp');
    expect(root.textContent).not.toContain('Shrapnel');
}));

it('reports that fish cannot be told apart without a list', () => inDom(async root => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const view = new AnglerView(async () => {}, sources({ catches: async () => [row('1', 'Shrapnel')] }));
    // ============================================================================
    // ACT
    // ============================================================================
    view.mount(root);
    await settle();
    view.dispose();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(root.textContent).toContain('Unable to load fish from Entropia Nexus');
    expect(root.textContent).not.toContain('Shrapnel');
}));

it('names the current place, shows it on catches and leaves the field empty elsewhere', () => inDom(async root => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let places: ClockPlace[] = [];
    const view = new AnglerView(async () => {}, sources({
        catches: async () => [row('1', 'Ruby Carp')], cached: async () => [fish('Ruby Carp')], places: async () => places,
        namePlace: async (position, name) => { places = [{ ...position, id: 'p', name }]; },
    }));
    const input = root.querySelector('input')!;
    const button = root.querySelector('button')!;
    const position = { location: 'Calypso', longitude: 'LON 100', latitude: 'LAT 200' };
    // ============================================================================
    // ACT
    // ============================================================================
    view.mount(root);
    await settle();
    const disabledWithoutRadar = button.disabled;
    view.setReading(position as any);
    input.value = ' Lake ';
    input.dispatchEvent(new (root.ownerDocument.defaultView as any).Event('input'));
    button.click();
    await settle();
    const named = input.value;
    const listed = root.querySelector('[data-angler-list]')!.textContent;
    view.setReading({ ...position, longitude: 'LON 9000' } as any);
    const elsewhere = input.value;
    view.dispose();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(disabledWithoutRadar).toBe(true);
    expect(named).toBe('Lake');
    expect(listed).toContain('Lake · Calypso');
    expect(elsewhere).toBe('');
}));

it('renders catch details safely and deletes the chosen record', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const dom = new JSDOM('<div data-angler><div data-angler-list>Loading</div><div data-angler-error></div></div>');
    const previous = (globalThis as any).document;
    (globalThis as any).document = dom.window.document;
    const removed: string[] = [];
    let rows = [{ id: '1', fish: '<fish>', time: '2026-11-25T20:26:03.000Z', location: 'Calypso', longitude: 'LON 10', latitude: 'LAT 20' }];
    const view = new AnglerView(async id => { removed.push(id); rows = []; }, sources({ catches: async () => rows, cached: async () => [{ name: '<Fish>', planets: [], biomes: [], lures: [] }] }));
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
