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
