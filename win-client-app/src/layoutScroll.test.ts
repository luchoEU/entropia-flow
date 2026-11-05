import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInitialStreamState } from '../../chrome-extension/src/stream/defaultLayouts';
import { executeLayoutJavaScript } from '../../chrome-extension/src/background/client/formulaJavaScript';

const puppeteer = require('../../chrome-extension/node_modules/puppeteer');
const bundle = resolve(import.meta.dir, '../resources/stream/clientStream.js');
let available = false;
try { available = existsSync(puppeteer.executablePath()) && existsSync(bundle); } catch { /* Browser is optional. */ }

describe('layout scrolling', () => {
    (available ? it : it.skip)('resizes a Variables column and opens a complete value', async () => {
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
            await page.goto('http://layout.test/');
            const layout = createInitialStreamState().layouts['entropiaflow.variables'];
            const value = 'A long value\nwith another line';
            const calculate = (state: Record<string, string>) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { streamVariables: { sample: value }, ...state }).map(item => [item.name, item.value]));
            const data = calculate({});
            await page.evaluate(async ({ layout, data }: any) => {
                (window as any).actions = [];
                await (window as any).ClientStream.render({ viewId: 'variables', layout, data }, (action: string) => (window as any).actions.push(action), 1, { width: 1, height: 1 }, undefined, { width: 900, height: 600 });
            }, { layout, data });
            // ============================================================================
            // ACT
            // ============================================================================
            const originalWidth = await page.$eval('[data-column-resize="variablesWidthValue"]', (node: Element) => node.closest('th')!.getBoundingClientRect().width);
            const handle = await page.$('[data-column-resize="variablesWidthValue"]');
            const box = await handle.boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2); await page.mouse.up();
            await page.click('[aria-label="Expand value of sample"]');
            const actions = await page.evaluate(() => (window as any).actions);
            const resize = actions.map((action: string) => action.startsWith('set-input:') ? JSON.parse(action.slice(10)) : undefined).find((action: any) => action?.key === 'variablesWidthValue');
            await page.evaluate(async ({ layout, data }: any) => {
                await (window as any).ClientStream.render({ viewId: 'variables', layout, data }, () => {}, 1, { width: 1, height: 1 }, undefined, { width: 900, height: 600 });
            }, { layout, data: calculate({ variablesWidthValue: resize.value }) });
            const restoredWidth = await page.$eval('[data-column-resize="variablesWidthValue"]', (node: Element) => node.closest('th')!.getBoundingClientRect().width);
            const expanded = calculate({ variablesExpanded: 'v:sample' });
            await page.evaluate(async ({ layout, data }: any) => {
                await (window as any).ClientStream.render({ viewId: 'variables', layout, data }, () => {}, 1, { width: 1, height: 1 }, undefined, { width: 900, height: 600 });
            }, { layout, data: expanded });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(actions.some((action: string) => action.startsWith('set-input:') && JSON.parse(action.slice(10)).key === 'variablesWidthValue')).toBe(true);
            expect(restoredWidth).toBeGreaterThan(originalWidth + 30);
            expect(actions).toContain('set-input:' + JSON.stringify({ key: 'variablesExpanded', value: 'v:sample' }));
            expect(await page.$eval('.variables-expanded pre', (node: Element) => node.textContent)).toBe(value);
            expect(await page.$('[data-state-key="variablesExpanded"]')).not.toBeNull();
        } finally { await browser.close(); }
    }, 30000);
    (available ? it : it.skip)('uses the resized viewport for the Variables layout', async () => {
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
            await page.goto('http://layout.test/');
            const layout = createInitialStreamState().layouts['entropiaflow.variables'];
            const data = Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { streamVariables: { avatar: 'Trader' } }).map(item => [item.name, item.value]));
            // ============================================================================
            // ACT
            // ============================================================================
            const sizes = await page.evaluate(async ({ layout, data }: any) => {
                const render = (width: number, height: number) => (window as any).ClientStream.render({ viewId: 'variables', layout, data }, () => {}, 1, { width: 1, height: 1 }, undefined, { width, height });
                await render(600, 300);
                const measure = () => { const rect = document.querySelector('.variables')!.getBoundingClientRect(); return [Math.round(rect.width), Math.round(rect.height)]; };
                const first = measure();
                await render(900, 600);
                return { first, resized: measure() };
            }, { layout, data });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(sizes.first).toEqual([600, 300]);
            expect(sizes.resized).toEqual([900, 600]);
        } finally { await browser.close(); }
    }, 30000);
    (available ? it : it.skip)('preserves the current position across redraws without overriding later scrolling or another layout', async () => {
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
            await page.goto('http://layout.test/');
            // ============================================================================
            // ACT
            // ============================================================================
            const positions = await page.evaluate(async () => {
                const layout = { resizeMode: 'reflow', htmlTemplate: '<div>{{#rows}}<p>{{.}}</p>{{/rows}}</div>', cssTemplate: 'p{height:30px}' };
                const draw = (viewId: string) => (window as any).ClientStream.render({ viewId, layout, data: { rows: Array.from({ length: 40 }, (_, i) => String(i)) } }, () => {}, 1, { width: 1, height: 1 }, undefined, { width: 250, height: 150 });
                await draw('first');
                let root = document.querySelector<HTMLElement>('.layout-root')!;
                root.scrollTop = 500;
                await draw('first');
                root = document.querySelector<HTMLElement>('.layout-root')!;
                const afterRefresh = root.scrollTop;
                root.scrollTop = 800;
                await new Promise(resolve => setTimeout(resolve, 160));
                const afterUserScroll = root.scrollTop;
                await draw('second');
                return { afterRefresh, afterUserScroll, afterSwitch: document.querySelector<HTMLElement>('.layout-root')!.scrollTop };
            });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(positions).toEqual({ afterRefresh: 500, afterUserScroll: 800, afterSwitch: 0 });
        } finally { await browser.close(); }
    }, 30000);
});
