import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';

const puppeteer = require('../../chrome-extension/node_modules/puppeteer');
let browserAvailable = false;
try { browserAvailable = existsSync(puppeteer.executablePath()); } catch { /* Browser is optional. */ }

(browserAvailable ? it : it.skip)('keeps the OCR rectangle responsive and the separate skill scanner scrollable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const source = readFileSync(new URL('./render.ts', import.meta.url), 'utf8');
    const layout = source.split('[OCR_LAYOUT_ID]: {')[1].split('action: () =>')[0];
    const html = layout.match(/htmlTemplate:\s*`([\s\S]*?)`/)![1];
    const css = layout.match(/cssTemplate:\s*`([\s\S]*?)`/)![1];
    const skillLayout = source.split('[SKILL_SCANNER_LAYOUT_ID]: {')[1].split('} : {})')[0];
    const skillHtml = skillLayout.match(/htmlTemplate:\s*`([\s\S]*?)`/)![1];
    const skillCss = skillLayout.match(/cssTemplate:\s*`([\s\S]*?)`/)![1];
    expect(layout).toContain("resizeMode: 'reflow'");
    expect(skillLayout).toContain("resizeMode: 'reflow'");
    expect(html).not.toContain('data-skill-scanner');
    expect(skillHtml).toContain('data-skill-scanner');
    expect(skillHtml).not.toContain("class='area'");
    const browser = await puppeteer.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent(`<style>html,body{margin:0} #host{width:400px;height:300px} ${css}</style><div id="host">${html}</div>`);
        // ============================================================================
        // ACT
        // ============================================================================
        const sizes = await page.evaluate(() => {
            const measure = () => {
                const host = document.querySelector('#host')!.getBoundingClientRect();
                const area = document.querySelector('.area')!.getBoundingClientRect();
                return { areaWidth: area.width, areaHeight: area.height, bottom: area.bottom - host.top, hostHeight: host.height, font: getComputedStyle(document.querySelector('.title')!).fontSize };
            };
            const small = measure();
            const host = document.querySelector<HTMLElement>('#host')!;
            host.style.width = '600px'; host.style.height = '500px';
            return { small, large: measure() };
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sizes.small.bottom).toBeLessThanOrEqual(sizes.small.hostHeight);
        expect(sizes.large.bottom).toBeLessThanOrEqual(sizes.large.hostHeight);
        expect(sizes.large.areaWidth).toBeGreaterThan(sizes.small.areaWidth);
        expect(sizes.large.areaHeight).toBeGreaterThan(sizes.small.areaHeight + 100);
        expect(sizes.large.font).toBe(sizes.small.font);
        await page.setContent(`<style>html,body{margin:0} #host{width:400px;height:300px} ${skillCss}</style><div id="host">${skillHtml}</div>`);
        const overflow = await page.evaluate(() => {
            const panel = document.querySelector<HTMLElement>('[data-skill-scanner]')!;
            panel.innerHTML += '<p style="height:1000px">Long calibration</p>';
            const host = document.querySelector('#host')!.getBoundingClientRect();
            const rect = panel.getBoundingClientRect();
            return { scrollable: panel.scrollHeight > panel.clientHeight, bottom: rect.bottom - host.top, height: host.height };
        });
        expect(overflow.scrollable).toBe(true);
        expect(overflow.bottom).toBeLessThanOrEqual(overflow.height);
    } finally { await browser.close(); }
}, 30000);
