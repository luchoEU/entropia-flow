/** @jest-environment node */
import puppeteer from 'puppeteer'
import { createInitialStreamState } from './defaultLayouts'

it('sizes the standard chooser naturally and fills a resized viewport', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] })
    try {
        const page = await browser.newPage()
        const chooser = createInitialStreamState().layouts['entropiaflow.chooser']
        await page.setContent(`<style>${chooser.cssTemplate}</style><div class="layout-root" style="position:absolute;width:max-content;height:max-content;overflow:hidden"><section class="menu-container"><div class="menu-header">Search</div><div class="menu-body">${'<div class="menu-item">Layout</div>'.repeat(30)}</div></section></div>`)

        // ============================================================================
        // ACT
        // ============================================================================
        const natural = await page.$eval('.layout-root', el => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height }))
        await page.$eval('.layout-root', el => { const root = el as HTMLElement; root.style.width = '320px'; root.style.height = '300px'; root.style.overflow = 'auto' })
        const resized = await page.$eval('.menu-container', el => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height, scrollable: (el.querySelector('.menu-body') as HTMLElement).scrollHeight > (el.querySelector('.menu-body') as HTMLElement).clientHeight }))

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(natural.width).toBe(450)
        expect(natural.height).toBeGreaterThanOrEqual(250)
        expect(natural.height).toBeLessThanOrEqual(500)
        expect(resized).toEqual({ width: 320, height: 300, scrollable: true })
    } finally { await browser.close() }
}, 30000)
