import { describe, expect, it } from 'bun:test';
import { JSDOM } from '../../chrome-extension/node_modules/jsdom';
import Mustache from '../../chrome-extension/node_modules/mustache';
import { buildDefinitionData, definitionContentLayout, definitionSystemLayout } from './definitionLayout';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const puppeteer = require('../../chrome-extension/node_modules/puppeteer');
const bundle = resolve(import.meta.dir, '../resources/stream/clientStream.js');
let browserAvailable = false;
try { browserAvailable = existsSync(puppeteer.executablePath()) && existsSync(bundle); } catch { /* Browser is optional. */ }

describe('Definition system layout', () => {
    (browserAvailable ? it : it.skip)('renders and selects a target through the ordinary layout renderer', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const browser = await puppeteer.launch({ headless: true });
        try {
            const page = await browser.newPage();
            await page.setRequestInterception(true);
            page.on('request', (request: any) => request.respond(request.url().endsWith('/clientStream.js')
                ? { status: 200, contentType: 'application/javascript', body: readFileSync(bundle) }
                : { status: 200, contentType: 'text/html', body: '<div id="stream"></div><script src="/clientStream.js"></script>' }));
            await page.goto('http://definition.test/');
            const data = buildDefinitionData([], undefined, undefined, { choosing: true, targets: [{ id: 'hunt', name: 'Hunting' }] });
            // ============================================================================
            // ACT
            // ============================================================================
            await page.evaluate(async ({ layout, data }: any) => {
                (window as any).actions = [];
                await (window as any).ClientStream.render({ viewId: 'entropiaflow.layout-definition', layout, data }, (action: string) => (window as any).actions.push(action), 1, { width: 1, height: 1 }, undefined, { width: 500, height: 400 });
            }, { layout: definitionSystemLayout(), data });
            await page.click('[data-click="definition:target:0"]');
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(await page.$eval('#stream', (node: Element) => node.textContent)).toContain('Hunting');
            expect(await page.evaluate(() => (window as any).actions)).toContain('definition:target:0');
            expect(await page.$('iframe')).toBeNull();
        } finally { await browser.close(); }
    }, 30000);
    it('shows the chooser directly in the normal layout template', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const data = buildDefinitionData([], undefined, undefined, { choosing: true, targets: [{ id: 'hunt', name: 'Hunting' }] });
        const oldTemplate = '<div data-definition-layout class="definition-layout"><div data-definition-frame></div></div>';
        // ============================================================================
        // ACT
        // ============================================================================
        const oldView = new JSDOM(Mustache.render(oldTemplate, data));
        const view = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, data));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(oldView.window.document.body.textContent).not.toContain('Hunting');
        expect(view.window.document.body.textContent).toContain('Hunting');
        expect(view.window.document.querySelector('[data-click="definition:target:0"]')).not.toBeNull();
        expect(view.window.document.querySelector('iframe,[data-definition-frame]')).toBeNull();
    });
    it('offers a target chooser before a definition is selected', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = { choosing: true, targets: [{ id: 'one', name: 'Hunting' }, { id: 'two', name: 'Loot' }] };
        // ============================================================================
        // ACT
        // ============================================================================
        const dom = new JSDOM(Mustache.render(definitionContentLayout().htmlTemplate, buildDefinitionData([], undefined, undefined, state)));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(dom.window.document.querySelector('[data-click="definition:target:0"]')?.textContent).toBe('Hunting');
        expect(dom.window.document.querySelector('[data-click="definition:target:1"]')?.textContent).toBe('Loot');
        expect(dom.window.document.querySelector('[data-click="definition:overlay"]')).toBeNull();
    });
    it('filters and sorts rows while keeping copy actions tied to the original row', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const rows = [{ source: 'local', name: 'Zebra', value: 'one', description: '' }, { source: 'local', name: 'Alpha', value: 'two', description: '' }];
        // ============================================================================
        // ACT
        // ============================================================================
        const data = buildDefinitionData(rows, undefined, { images: [], information: { name: 'Test', editable: false, description: '', author: '', lastModified: '', roles: '', dependencies: '' } }, { filter: 'local', expanded: { variables: true } });
        const dom = new JSDOM(Mustache.render(definitionContentLayout().htmlTemplate, data));
        // ============================================================================
        // ASSERT
        // ============================================================================
        const rendered = [...dom.window.document.querySelectorAll('tbody tr')];
        expect(rendered.map(row => row.children[1].textContent)).toEqual(['Alpha', 'Zebra']);
        expect(rendered[0].querySelector('button')?.getAttribute('data-click')).toBe('definition:copy:1');
        expect(rows[0].name).toBe('Zebra');
    });

    it('escapes inspected content and protects read-only controls', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const content = { information: { name: '<img src=x onerror=alert(1)>', editable: false, description: 'Test', author: 'A', lastModified: 'Today', roles: '', dependencies: '' }, images: [{ name: 'Unsafe', value: 'javascript:alert(1)' }] };
        const state = { readonly: true, expanded: { information: true, images: true } };
        // ============================================================================
        // ACT
        // ============================================================================
        const dom = new JSDOM(Mustache.render(definitionContentLayout().htmlTemplate, buildDefinitionData([], undefined, content, state)));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(dom.window.document.body.textContent).toContain('<img src=x onerror=alert(1)>');
        expect(dom.window.document.querySelector('img')).toBeNull();
        expect(dom.window.document.querySelector('[data-click="definition:trash"]')).toBeNull();
        expect(dom.window.document.querySelector('[data-click="definition:edit-name"]')).toBeNull();
    });

    it('keeps separate window filters, expansion and editable name drafts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const rows = [{ source: 'local', name: 'First', value: 'one', description: '' }, { source: 'local', name: 'Second', value: 'two', description: '' }];
        const content = { information: { name: 'Original', editable: true, description: '', author: '', lastModified: '', roles: '', dependencies: '' }, images: [] };
        // ============================================================================
        // ACT
        // ============================================================================
        const first = new JSDOM(Mustache.render(definitionContentLayout().htmlTemplate, buildDefinitionData(rows, undefined, content, { filter: 'First', editingName: true, nameDraft: 'Draft', expanded: { information: true, variables: true } })));
        const second = new JSDOM(Mustache.render(definitionContentLayout().htmlTemplate, buildDefinitionData(rows, undefined, content, { filter: 'Second', expanded: { variables: true } })));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.window.document.querySelector('input[aria-label="Layout name"]')?.getAttribute('value')).toBe('Draft');
        expect(first.window.document.querySelector('tbody')?.textContent).toContain('First');
        expect(first.window.document.querySelector('tbody')?.textContent).not.toContain('Second');
        expect(second.window.document.querySelector('tbody')?.textContent).toContain('Second');
        expect(second.window.document.querySelector('input[aria-label="Layout name"]')).toBeNull();
    });
});
