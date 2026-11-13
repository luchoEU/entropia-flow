import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInitialStreamState } from '../../chrome-extension/src/stream/defaultLayouts';
import { executeLayoutJavaScript } from '../../chrome-extension/src/background/client/formulaJavaScript';

const puppeteer = require('../../chrome-extension/node_modules/puppeteer');
const bundle = resolve(import.meta.dir, '../../chrome-extension/dist.win/clientStream.js');
let available = false;
try { available = existsSync(puppeteer.executablePath()) && existsSync(bundle); } catch { /* Browser is optional. */ }

describe('layout scrolling', () => {
    (available ? it : it.skip)('updates the owned list before a hide save completes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const browser = await puppeteer.launch({ headless: true });
        try {
            const page = await browser.newPage();
            // The test checks DOM updates, not frame painting. Headless Chrome can
            // stop animation frames when the VM owns the foreground display.
            await page.evaluateOnNewDocument(() => {
                window.requestAnimationFrame = (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 16);
            });
            await page.setRequestInterception(true);
            page.on('request', (request: any) => request.respond(request.url().endsWith('/clientStream.js')
                ? { status: 200, contentType: 'application/javascript', body: readFileSync(bundle) }
                : { status: 200, contentType: 'text/html', body: '<div id="stream"></div><script src="/clientStream.js"></script>' }));
            await page.goto('http://layout.test/');
            const layout = createInitialStreamState().layouts['entropiaflow.trader-owned-items'];
            const items = Array.from({ length: 2380 }, (_, i) => ({ n: `Item ${i}`, c: `Group ${i % 91}`, q: '1', v: '1.00', hidden: { name: false, container: false, value: false, any: false } }));
            const source = { hidden: { name: [], container: [], show: false, value: -1 }, options: {} };
            const inventory = { available: true, owned: items, favorites: [], auction: [] };
            const data = new Function('traderInventory', 'traderSource', 'traderItemMetadata', layout.formulaJavaScript!)(inventory, source, {});
            Object.assign(data, { traderInventory: inventory, traderSource: source, traderItemMetadata: {} });
            await page.evaluate(async ({ layout, data }: any) => {
                await (window as any).ClientStream.render({ viewId: 'owned-test', layout, data }, () => {}, 1, { width: 1, height: 1 }, undefined, { width: 900, height: 600 }, undefined, undefined, undefined, false, null, undefined, () => new Promise(() => {}));
            }, { layout, data });
            const name = await page.$eval('[data-stream-action="trader-hide-name"]', (button: HTMLElement) => button.dataset.actionName);
            // ============================================================================
            // ACT
            // ============================================================================
            // The target is already visible; use its coordinates to avoid a
            // headless viewport observer waiting for a compositor frame.
            const button = await page.$('[data-stream-action="trader-hide-name"]');
            const point = await button.clickablePoint();
            await page.mouse.move(point.x, point.y);
            await page.mouse.click(point.x, point.y);
            await page.waitForFunction((target: string) => !Array.from(document.querySelectorAll<HTMLElement>('[data-stream-action="trader-hide-name"]')).some(button => button.dataset.actionName === target), { timeout: 3000, polling: 100 }, name);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(await page.$eval('.trader-owned', (element: HTMLElement) => element.textContent)).toContain('2379 items');
        } finally { await browser.close(); }
    }, 30000);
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
            const value = 'A long value with another line '.repeat(30);
            const calculate = (state: Record<string, string>) => Object.fromEntries(executeLayoutJavaScript(layout.formulaJavaScript!, { streamVariables: { sample: value, short: 'ok', details: { longFieldName: 1, anotherField: 'ore' } }, ...state }).map(item => [item.name, item.value]));
            const data = calculate({});
            await page.evaluate(async ({ layout, data }: any) => {
                (window as any).actions = [];
                await (window as any).ClientStream.render({ viewId: 'variables', layout, data }, (action: string) => (window as any).actions.push(action), 1, { width: 1, height: 1 }, undefined, { width: 900, height: 600 });
            }, { layout, data });
            await page.waitForFunction(() => !(document.querySelector('[aria-label="Expand value of sample"]') as HTMLButtonElement).hidden);
            const preview = await page.$eval('[aria-label="Expand value of sample"]', (button: HTMLElement) => { const node = button.parentElement!.querySelector<HTMLElement>('[data-overflow-text]')!; return { width: node.clientWidth, text: node.textContent }; });
            const shortInfo = await page.$eval('[aria-label="Expand value of short"]', (node: HTMLButtonElement) => { const t = node.parentElement!.querySelector<HTMLElement>('[data-overflow-text]')!; return { hidden: node.hidden, width: t.clientWidth, scroll: t.scrollWidth }; });
            const schemaVisible = await page.$eval('[aria-label="Expand schema of details"]', (node: HTMLButtonElement) => !node.hidden);
            // ============================================================================
            // ACT
            // ============================================================================
            const originalWidth = await page.$eval('[data-column-resize="variablesWidthValue"]', (node: Element) => node.closest('th')!.getBoundingClientRect().width);
            const handle = await page.$('[data-column-resize="variablesWidthValue"]');
            const box = await handle.boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2); await page.mouse.up();
            const expand = await page.$('[aria-label="Expand value of sample"]');
            const expandBox = await expand.boundingBox();
            await page.mouse.click(expandBox.x + expandBox.width / 2, expandBox.y + expandBox.height / 2);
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
            expect(preview.width).toBeGreaterThan(10);
            expect(preview.text).toStartWith('A long value');
            expect(shortInfo).toMatchObject({ hidden: true });
            expect(schemaVisible).toBe(true);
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
