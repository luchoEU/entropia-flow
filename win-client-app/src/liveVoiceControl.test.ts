import { describe, expect, it } from 'bun:test';
import { setupLiveVoice } from './liveVoiceControl';

describe('live voice control', () => {
    it('shows a missing-key error and lets the user retry', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<button>Start voice</button><div></div>');
        const button = dom.window.document.querySelector('button') as HTMLButtonElement;
        const status = dom.window.document.querySelector('div') as HTMLElement;
        const old = (globalThis as any).Neutralino;
        (globalThis as any).Neutralino = { storage: { getData: async () => { throw new Error('Missing settings'); } } };
        const stop = setupLiveVoice(button, status, 'layout', () => 'layout', async () => []);

        // ============================================================================
        // ACT
        // ============================================================================
        button.click(); await new Promise(resolve => setTimeout(resolve, 0));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(status.textContent).toContain('Gemini API key');
        expect(button.disabled).toBe(false);
        expect(button.getAttribute('aria-pressed')).toBe('false');
        stop(); (globalThis as any).Neutralino = old; dom.window.close();
    });
});
