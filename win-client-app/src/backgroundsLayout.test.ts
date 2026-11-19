import { describe, expect, it } from 'bun:test';
import { mountBackgroundsLayout, readOpenOverlays } from './backgroundsLayout';
import { BACKGROUNDS_LAYOUT_ID, backgroundsSystemLayout } from '../../chrome-extension/src/stream/backgroundsLayout';
import { createInitialStreamState } from '../../chrome-extension/src/stream/defaultLayouts';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';

describe('Backgrounds layout', () => {
    it('installs a read-only built-in definition', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = createInitialStreamState();
        // ============================================================================
        // ACT
        // ============================================================================
        const layout = state.layouts[BACKGROUNDS_LAYOUT_ID];
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout).toEqual({ ...backgroundsSystemLayout(), layoutSpecification: expect.any(String) });
        expect(layout.htmlTemplate).toContain('data-background-browser');
        expect(layout.readonly).toBe(true);
    });

    it('installs the layout in an existing standalone stream', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = createInitialStreamState();
        delete state.layouts[BACKGROUNDS_LAYOUT_ID];
        const entries = new Map<string, unknown>([[STORAGE_VIEW_STREAM, state]]);
        const area = {
            get: async (key: string) => entries.get(key),
            set: async (key: string, value: unknown) => { entries.set(key, value); },
            remove: async (key: string) => { entries.delete(key); },
            clear: async () => { entries.clear(); },
        };
        const storage = new StandaloneStreamStorage(area);
        // ============================================================================
        // ACT
        // ============================================================================
        const restored = await storage.loadStream();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored.layouts[BACKGROUNDS_LAYOUT_ID]).toEqual({ ...backgroundsSystemLayout(), layoutSpecification: expect.any(String) });
        expect((entries.get(STORAGE_VIEW_STREAM) as typeof state).layouts[BACKGROUNDS_LAYOUT_ID]).toBeDefined();
    });

    it('applies the selected background to the chosen overlay and toggles its favorite', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main></main>');
        const container = dom.window.document.querySelector('main') as HTMLElement;
        const values = new Map<string, string>([
            ['window-1', JSON.stringify({ overlayId: 'first', layoutId: 'hunt', time: Date.now() })],
            ['window-2', JSON.stringify({ overlayId: 'second', layoutId: 'hunt', time: Date.now() })],
            ['window-3', JSON.stringify({ overlayId: 'third', layoutId: 'inventory', time: Date.now() })],
        ]);
        const priorDocument = (globalThis as any).document;
        const priorNeutralino = (globalThis as any).Neutralino;
        const priorInterval = globalThis.setInterval;
        const priorResizeObserver = globalThis.ResizeObserver;
        let resizeCallback: ((entries: any[]) => void) | undefined;
        (globalThis as any).ResizeObserver = class {
            constructor(callback: (entries: any[]) => void) { resizeCallback = callback; }
            observe() {}
            disconnect() {}
        };
        const timers: ReturnType<typeof setInterval>[] = [];
        (globalThis as any).document = dom.window.document;
        (globalThis as any).Neutralino = { storage: {
            // This test exercises the overlay producer without a main-client
            // consumer; unrelated socket polling must not drain its queue.
            getKeys: async () => [...values.keys()].filter(key => !key.startsWith('message-')),
            getData: async (key: string) => values.get(key)!,
            setData: async (key: string, value: string) => { values.set(key, value); },
        } };
        globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
            const timer = priorInterval(...args); timers.push(timer); return timer;
        }) as typeof setInterval;
        const flush = () => new Promise(resolve => setTimeout(resolve, 0));
        try {
            const previews: number[] = [];
            const drawPreview = async (type: number) => { previews.push(type); };
            mountBackgroundsLayout(container, { hunt: { name: 'Hunt' }, inventory: { name: 'Inventory' } }, drawPreview);
            await flush();
            const select = container.querySelector('select') as HTMLSelectElement;
            const labels = [...select.options].map(option => option.textContent);

            // ============================================================================
            // ACT
            // ============================================================================
            select.value = 'second';
            select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
            mountBackgroundsLayout(container, { hunt: { name: 'Hunt' }, inventory: { name: 'Inventory' } }, drawPreview);
            await flush();
            expect((container.querySelector('select') as HTMLSelectElement).value).toBe('second');
            expect(previews.slice(0, 8)).toEqual([0, 1, 2, 3, 4, 6, 7, 5]);
            const preview = container.querySelector('.background-preview')!;
            resizeCallback!([{ target: preview, contentRect: { width: 240, height: 110 } }]);
            expect((preview.firstElementChild as HTMLElement).style.width).toBe('240px');
            expect((preview.firstElementChild as HTMLElement).style.height).toBe('110px');
            const dark = [...container.querySelectorAll('button')].find(button => button.textContent === 'Dark') as HTMLButtonElement;
            (dark.closest('.background-card')!.querySelector('.background-preview') as HTMLElement).click();
            await flush();
            const star = container.querySelector('[data-background-star="1"]') as HTMLButtonElement;
            star.click();
            await flush();

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(labels).toEqual(['Hunt (1)', 'Hunt (2)', 'Inventory']);
            const messages = [...values.entries()].filter(([key]) => key.startsWith('message-')).map(([, value]) => JSON.parse(value));
            expect(messages).toEqual([{ type: 'set-background', payload: { overlayId: 'second', layoutId: 'hunt', backgroundType: 1 }, to: 'chrome-extension' }]);
            expect(values.get('background-favorite-1')).toBe('1');
            expect(container.querySelector('[data-background-star="1"]')?.getAttribute('aria-pressed')).toBe('true');
            expect(container.querySelector('[role="status"]')?.textContent).toBe('');
            values.delete('window-2');
            mountBackgroundsLayout(container, { hunt: { name: 'Hunt' }, inventory: { name: 'Inventory' } }, drawPreview);
            await flush();
            expect((container.querySelector('select') as HTMLSelectElement).value).toBe('first');
            expect([...(container.querySelector('select') as HTMLSelectElement).options].map(option => option.textContent)).toEqual(['Hunt', 'Inventory']);
        } finally {
            for (const timer of timers) clearInterval(timer);
            globalThis.setInterval = priorInterval;
            (globalThis as any).ResizeObserver = priorResizeObserver;
            (globalThis as any).document = priorDocument;
            (globalThis as any).Neutralino = priorNeutralino;
            dom.window.close();
        }
    });

    it('lists independent live overlays and excludes closed, expired, and invalid records', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const now = 100000;
        const entries: Record<string, string> = {
            'window-1': JSON.stringify({ overlayId: 'first', layoutId: 'hunt', time: now }),
            'window-2': JSON.stringify({ overlayId: 'second', layoutId: 'hunt', time: now }),
            'window-3': JSON.stringify({ overlayId: 'closed', layoutId: 'hunt', time: now }),
            'overlay-closed-3': '1',
            'window-4': JSON.stringify({ overlayId: 'expired', layoutId: 'hunt', time: 1 }),
            'window-5': '{',
        };
        const storage = { getKeys: async () => Object.keys(entries), getData: async (key: string) => entries[key] };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await readOpenOverlays(now, storage);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.map(item => item.overlayId)).toEqual(['first', 'second']);
    });
});
