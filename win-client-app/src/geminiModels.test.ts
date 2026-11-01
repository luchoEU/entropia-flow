import { describe, expect, it } from 'bun:test';
import { listGeminiModels, GeminiModelSelector } from './geminiModels';

const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

describe('Gemini model discovery', () => {
    it('loads every page, filters unsuitable models, and sends the key only in a header', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: { url: string; init?: RequestInit }[] = [];
        const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
            calls.push({ url: String(url), init });
            return calls.length === 1 ? response({ models: [
                { name: 'models/gemini-2.5-flash', displayName: 'Flash', supportedGenerationMethods: ['generateContent'] },
                { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
                { name: 'models/gemini-2.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
            ], nextPageToken: 'page two' }) : response({ models: [
                { name: 'models/gemini-2.5-pro', displayName: 'Pro', supportedGenerationMethods: ['generateContent'] },
                { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            ] });
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const models = await listGeminiModels('secret-key', fetcher as typeof fetch);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(models.map(model => model.id)).toEqual(['gemini-2.5-flash', 'gemini-2.5-pro']);
        expect(calls).toHaveLength(2);
        expect(calls[1].url).toContain('pageToken=page+two');
        expect(calls.every(call => !call.url.includes('secret-key'))).toBe(true);
        expect((calls[0].init?.headers as Record<string, string>)['x-goog-api-key']).toBe('secret-key');
    });

    it('offers only discovered Live models with supported application profiles', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const fetcher = (async () => response({ models: [
            { name: 'models/gemini-3.8-live', supportedGenerationMethods: ['bidiGenerateContent'] },
            { name: 'models/gemini-3.8-live-extended-thinking', supportedGenerationMethods: ['bidiGenerateContent'] },
            { name: 'models/gemini-3.1-flash-live-preview', supportedGenerationMethods: ['bidiGenerateContent'] },
            { name: 'models/gemini-3.8-live', supportedGenerationMethods: ['generateContent'] },
        ] })) as typeof fetch;
        // ============================================================================
        // ACT
        // ============================================================================
        const models = await listGeminiModels('key', fetcher, 'voice');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(models.map(model => model.id)).toEqual(['gemini-3.8-live', 'gemini-3.8-live-extended-thinking']);
    });

    it('keeps a saved model selected and asks for a selection if it disappears', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<select></select><span></span><button></button>');
        const select = dom.window.document.querySelector('select') as HTMLSelectElement;
        const status = dom.window.document.querySelector('span') as HTMLElement;
        const retry = dom.window.document.querySelector('button') as HTMLButtonElement;
        const load = async () => [{ id: 'gemini-a', displayName: 'A' }, { id: 'gemini-b', displayName: 'B' }];
        const selector = new GeminiModelSelector(select, status, retry, load);
        // ============================================================================
        // ACT
        // ============================================================================
        await selector.refresh('key', 'gemini-b');
        const preserved = select.value;
        await selector.refresh('key', 'no-longer-available');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(preserved).toBe('gemini-b');
        expect(select.value).toBe('');
        expect(status.textContent).toContain('no longer available');
        expect(select.disabled).toBe(false);
        dom.window.close();
    });

    it('retries a failed lookup using the saved key and selection', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<select></select><span></span><button></button>');
        const select = dom.window.document.querySelector('select') as HTMLSelectElement;
        const status = dom.window.document.querySelector('span') as HTMLElement;
        const retry = dom.window.document.querySelector('button') as HTMLButtonElement;
        let attempts = 0;
        const selector = new GeminiModelSelector(select, status, retry, async () => {
            if (++attempts === 1) throw new Error('network');
            return [{ id: 'gemini-a', displayName: 'A' }];
        });
        await selector.refresh('key', 'gemini-a');
        // ============================================================================
        // ACT
        // ============================================================================
        retry.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(attempts).toBe(2);
        expect(select.value).toBe('gemini-a');
        expect(status.textContent).toBe('Models loaded.');
        dom.window.close();
    });

    it('handles no key, failure, retry, and stale responses without exposing secrets', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<select></select><span></span><button></button>');
        const select = dom.window.document.querySelector('select') as HTMLSelectElement;
        const status = dom.window.document.querySelector('span') as HTMLElement;
        const retry = dom.window.document.querySelector('button') as HTMLButtonElement;
        let resolveOld!: (value: { id: string; displayName: string }[]) => void;
        const selector = new GeminiModelSelector(select, status, retry, key => key === 'old' ? new Promise(resolve => { resolveOld = resolve; }) : Promise.reject(new Error('secret-key')));
        // ============================================================================
        // ACT
        // ============================================================================
        const old = selector.refresh('old', 'gemini-old');
        await selector.refresh('secret-key', 'gemini-old');
        const failure = status.textContent;
        const retryAvailable = !retry.disabled;
        resolveOld([{ id: 'gemini-old', displayName: 'Old' }]);
        await old;
        const afterOld = status.textContent;
        await selector.refresh('', 'gemini-old');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(failure).toContain('Could not load');
        expect(failure).not.toContain('secret-key');
        expect(afterOld).toBe(failure);
        expect(retryAvailable).toBe(true);
        expect(select.disabled).toBe(true);
        expect(retry.disabled).toBe(true);
        expect(status.textContent).toContain('Save a Gemini API key');
        dom.window.close();
    });
});

describe('Gemini key autosave', () => {
    it('serializes overlapping saves and only refreshes after the latest edit', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GeminiKeyAutosave } = await import('./geminiModels');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<input><span></span>');
        const input = dom.window.document.querySelector('input') as HTMLInputElement;
        const status = dom.window.document.querySelector('span') as HTMLElement;
        const writes: string[] = []; const refreshed: string[] = [];
        let finishFirst!: () => void;
        const saver = new GeminiKeyAutosave(input, status, async key => {
            writes.push(key);
            if (writes.length === 1) await new Promise<void>(resolve => { finishFirst = resolve; });
        }, key => { refreshed.push(key); }, () => {}, 0);
        // ============================================================================
        // ACT
        // ============================================================================
        input.value = 'old'; input.dispatchEvent(new dom.window.Event('input'));
        await new Promise(resolve => setTimeout(resolve, 5));
        input.value = ''; input.dispatchEvent(new dom.window.Event('input'));
        await new Promise(resolve => setTimeout(resolve, 5));
        finishFirst();
        await saver.settled();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(writes).toEqual(['old', '']);
        expect(refreshed).toEqual(['']);
        expect(status.textContent).toBe('Key cleared.');
        dom.window.close();
    });

    it('shows a safe error and does not refresh models when persistence fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { GeminiKeyAutosave } = await import('./geminiModels');
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<input><span></span>');
        const input = dom.window.document.querySelector('input') as HTMLInputElement;
        const status = dom.window.document.querySelector('span') as HTMLElement;
        let refreshed = false;
        const saver = new GeminiKeyAutosave(input, status, async () => { throw new Error('secret-key'); }, () => { refreshed = true; }, () => {}, 0);
        // ============================================================================
        // ACT
        // ============================================================================
        input.value = 'secret-key'; input.dispatchEvent(new dom.window.Event('input'));
        await new Promise(resolve => setTimeout(resolve, 5));
        await saver.settled();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(status.textContent).toContain('Could not save');
        expect(status.textContent).not.toContain('secret-key');
        expect(refreshed).toBe(false);
        dom.window.close();
    });
});
