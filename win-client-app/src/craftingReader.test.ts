import { describe, expect, it } from 'bun:test';
import { CraftingView, runCraftingReader, type CraftingReading } from './craftingReader';
const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');

describe('automatic crafting reader', () => {
    it('shows an error tooltip only when recognition reports a problem', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<div data-crafting-detection></div>');
        const view = new CraftingView(async () => {}) as any;
        view.root = dom.window.document.body;
        view.detecting = false;
        view.detail = 'Window obscured.';
        // ============================================================================
        // ACT
        // ============================================================================
        view.paint();
        const icon = dom.window.document.querySelector('.crafting-error-icon');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(icon?.getAttribute('title')).toBe('Window obscured.');
        expect(icon?.getAttribute('aria-label')).toContain('Window obscured.');
        view.detail = '';
        view.paint();
        expect(dom.window.document.querySelector('.crafting-error-icon')).toBeNull();
    });
    it('shows detection as an accessible icon and clears it on success', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<span data-crafting-detection></span>');
        const view = new CraftingView(async () => {}) as any;
        view.root = dom.window.document.body;
        view.detecting = true;
        view.detail = '';
        // ============================================================================
        // ACT
        // ============================================================================
        view.paint();
        const icon = dom.window.document.querySelector('[data-crafting-detection] [role="status"]');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(icon?.getAttribute('aria-label')).toBe('Detecting construction window');
        expect(dom.window.document.body.textContent).not.toContain('Detecting construction window');
        view.detecting = false;
        view.paint();
        expect(dom.window.document.querySelector('[data-crafting-detection]')?.textContent).toBe('');
    });
    it('hides saved diagnostic paths and reports recognition errors', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const controller = new AbortController(), states: Array<[boolean, string | undefined]> = [];
        let calls = 0;
        const adapter = { detect: async () => ({ blueprint: 'Widget Blueprint', results: [], diagnostic: '/private/diagnostics' }), read: async () => { throw new Error('Window obscured. Diagnostic saved at /private/diagnostics'); } };
        // ============================================================================
        // ACT
        // ============================================================================
        await runCraftingReader(adapter, controller.signal, async () => {}, (detecting, detail) => states.push([detecting, detail]), async () => { if (++calls === 2) controller.abort(); });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(states).toContainEqual([false, '']);
        expect(states).toContainEqual([true, 'Window obscured.']);
        expect(JSON.stringify(states)).not.toContain('/private/diagnostics');
    });
    it('detects first, reads sequentially each second, and redetects after failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const controller = new AbortController(), calls: string[] = [], delays: number[] = [], states: boolean[] = [], published: string[] = [];
        const value: CraftingReading = { blueprint: 'Widget Blueprint', results: [] };
        let clock = 0, reads = 0;
        const adapter = { detect: async () => { calls.push('detect'); clock += 200; return value; }, read: async () => { calls.push('read'); clock += 300; if (++reads === 1) throw new Error('moved'); return value; } };
        // ============================================================================
        // ACT
        // ============================================================================
        await runCraftingReader(adapter, controller.signal, async result => { published.push(result.blueprint); }, state => states.push(state), async (_signal, ms) => { delays.push(ms); clock += ms; if (delays.length === 4) controller.abort(); }, () => clock);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toEqual(['detect', 'read', 'detect', 'read']);
        expect(delays).toEqual([800, 700, 800, 700]);
        expect(states).toContain(true);
        expect(states).toContain(false);
        expect(published).toEqual(['Widget Blueprint', 'Widget Blueprint']);
    });
});
