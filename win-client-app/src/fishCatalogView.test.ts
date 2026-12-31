import { expect, it } from 'bun:test';
const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
import layout from '../../chrome-extension/src/view/application/helpers/layout/fish-catalog.entropiaflow.layout.json';
import { parseNexusFish } from './fishCatalog';
import { FishCatalogView } from './fishCatalogView';

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const mount = () => new JSDOM(layout.htmlTemplate).window.document.querySelector('[data-fish-catalog]') as HTMLElement;

it('shows Nexus fish with local catches and keeps the filters across a redraw', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const fish = parseNexusFish([{ Name: '<Pike>', Properties: { Rarity: 'Rare' }, Planets: [{ Name: 'Calypso' }] }, { Name: 'Cod' }]);
    const view = new FishCatalogView({
        cached: async () => [], download: async () => fish,
        catches: async () => [{ id: '1', fish: '<Pike>', time: '2026-12-30T20:26:03.000Z', location: 'Port Atlantis', longitude: 'LON 10', latitude: 'LAT 20' }],
    });
    const first = mount();
    const second = mount();
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        view.mount(first);
        await settle();
        const summary = first.querySelector('[data-fish-summary]')!.textContent;
        const collapsed = first.querySelector('[data-fish-list]')!.textContent;
        (first.querySelector('.fish-toggle') as HTMLElement).click();
        const expanded = first.querySelector('[data-fish-list]')!.innerHTML;
        const status = first.querySelector('[data-fish-status]') as HTMLSelectElement;
        status.value = 'missing';
        status.dispatchEvent(new (first.ownerDocument.defaultView as any).Event('change'));
        view.mount(second);
        await settle();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(summary).toBe('1 / 2 caught');
        expect(collapsed).toContain('✔ 1 · last 2026-12-30 20:26:03 UTC');
        expect(collapsed).toContain('Not caught');
        expect(expanded).toContain('&lt;Pike&gt;');
        expect(expanded).toContain('Port Atlantis · LON 10 · LAT 20');
        expect(expanded).toContain('Unknown');
        expect((second.querySelector('[data-fish-status]') as HTMLSelectElement).value).toBe('missing');
        expect(second.querySelectorAll('.fish-entry').length).toBe(1);
        expect(second.textContent).toContain('Cod');
    } finally { view.dispose(); }
});

it('uses the cached list offline and retries later when there is none', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const offline = async (): Promise<never> => { throw new Error('offline'); };
    const cached = new FishCatalogView({ cached: async () => parseNexusFish([{ Name: 'Cod' }]), download: offline, catches: offline });
    let time = 0, attempts = 0;
    const empty = new FishCatalogView({
        cached: async () => [], catches: async () => [],
        download: async () => { if (!attempts++) throw new Error('offline'); return parseNexusFish([{ Name: 'Pike' }]); },
    }, () => time);
    const cachedRoot = mount();
    const emptyRoot = mount();
    const consoleError = console.error;
    console.error = () => {};
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        cached.mount(cachedRoot);
        empty.mount(emptyRoot);
        await settle();
        const unavailable = emptyRoot.textContent;
        time = 60000;
        await empty.refresh();
        await settle();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(cachedRoot.textContent).toContain('Showing the last downloaded fish list');
        expect(cachedRoot.textContent).toContain('Unable to load catches');
        expect(cachedRoot.textContent).toContain('Catches unknown');
        expect(unavailable).toContain('Unable to load fish from Entropia Nexus');
        expect(emptyRoot.textContent).toContain('Pike');
    } finally { cached.dispose(); empty.dispose(); console.error = consoleError; }
});
