import { describe, expect, it } from 'bun:test';
import { setupLiveVoice } from './liveVoiceControl';

describe('live voice control', () => {
    it('unlocks audio on the start click and closes it if settings cannot start voice', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<button></button><div></div>');
        const button = dom.window.document.querySelector('button') as HTMLButtonElement;
        const status = dom.window.document.querySelector('div') as HTMLElement;
        const oldNeutralino = (globalThis as any).Neutralino;
        const oldAudio = globalThis.AudioContext;
        let resumed = false; let closed = false;
        (globalThis as any).AudioContext = class { resume() { resumed = true; return Promise.resolve(); } close() { closed = true; return Promise.resolve(); } };
        (globalThis as any).Neutralino = { storage: { getData: async () => { throw new Error('Missing settings'); } } };
        const stop = setupLiveVoice(button, status, 'layout', () => 'layout', async () => []);
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            button.click();
            const resumedDuringClick = resumed;
            await new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(resumedDuringClick).toBe(true);
            expect(closed).toBe(true);
            expect(status.textContent).toContain('Gemini API key');
        } finally {
            stop(); (globalThis as any).Neutralino = oldNeutralino; globalThis.AudioContext = oldAudio; dom.window.close();
        }
    });

    it('shows a missing-key error and lets the user retry', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<button>Start voice</button><div></div>');
        const button = dom.window.document.querySelector('button') as HTMLButtonElement;
        const status = dom.window.document.querySelector('div') as HTMLElement;
        const old = (globalThis as any).Neutralino;
        const records = new Map<string, string>();
        (globalThis as any).Neutralino = { storage: { getData: async () => { throw new Error('Missing settings'); }, setData: async (key: string, value: string) => records.set(key, value) } };
        const stop = setupLiveVoice(button, status, 'layout', () => 'layout', async () => []);

        // ============================================================================
        // ACT
        // ============================================================================
        button.click(); await new Promise(resolve => setTimeout(resolve, 20));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(status.textContent).toContain('Gemini API key');
        expect(button.disabled).toBe(false);
        const diagnostic = JSON.parse([...records.values()][0]);
        expect(diagnostic).toMatchObject({ source: 'voice', stage: 'voice setup', status: 'failed' });
        expect(diagnostic.error).toContain('Gemini API key');
        expect(button.getAttribute('aria-pressed')).toBe('false');
        stop(); (globalThis as any).Neutralino = old; dom.window.close();
    });
});
