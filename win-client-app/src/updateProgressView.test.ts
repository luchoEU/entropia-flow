import { describe, expect, it } from 'bun:test';
import { updateProgressView } from './updateProgressView';

describe('Windows update progress view', () => {
    it('updates the native progress control and accessible status', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<progress id="bar" max="100" value="0"></progress><div id="status" role="status"></div>');
        // ============================================================================
        // ACT
        // ============================================================================
        updateProgressView(dom.window.document, { pct: 37, status: 'Downloading…' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(dom.window.document.querySelector('#bar').value).toBe(37);
        expect(dom.window.document.querySelector('#status').textContent).toBe('Downloading…');
        dom.window.close();
    });

    it('clamps invalid or out-of-range progress values', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<progress id="bar" max="100" value="0"></progress><div id="status"></div>');
        const bar = dom.window.document.querySelector('#bar');
        // ============================================================================
        // ACT
        // ============================================================================
        updateProgressView(dom.window.document, { pct: 145, status: 'Installing' });
        const high = bar.value;
        updateProgressView(dom.window.document, { pct: Number.NaN, status: 'Preparing' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(high).toBe(100);
        expect(bar.value).toBe(0);
        dom.window.close();
    });
});

it('sizes the update window to its content and keeps a compact minimum', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { updateProgressHeight } = await import('./updateProgressView');
    // ============================================================================
    // ACT
    // ============================================================================
    const compact = updateProgressHeight(160, 128, 80);
    const wrapped = updateProgressHeight(116, 84, 112);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(compact).toBe(116);
    expect(wrapped).toBe(144);
});

it('closes only the progress process on a native close event', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).Neutralino;
    const events = new Map<string, () => void>();
    let exits = 0;
    (globalThis as any).Neutralino = { init: () => {}, events: { on: (name: string, listener: () => void) => events.set(name, listener) }, app: { exit: async () => { exits++; } } };
    try {
        await import('./updateProgress');
        // ============================================================================
        // ACT
        // ============================================================================
        events.get('windowClose')?.();
        await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events.has('windowClose')).toBe(true);
        expect(exits).toBe(1);
    } finally { (globalThis as any).Neutralino = previous; }
});
