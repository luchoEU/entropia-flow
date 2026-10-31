import { describe, expect, it } from 'bun:test';
import { setupLayoutWindowChrome, specificationWindowOptions, designSystemWindowOptions, designSystemWindowUrl } from './layoutWindowChrome';

describe('layout specification window', () => {
    it('uses a borderless overlay window and exposes accessible close and resize controls', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main id="app"></main>');
        const doc = dom.window.document as Document;
        const sizes: { width: number; height: number }[] = [];
        let closed = false; let dragRegion = '';
        const app = doc.getElementById('app')!;
        // ============================================================================
        // ACT
        // ============================================================================
        setupLayoutWindowChrome(doc, app, {
            close: async () => { closed = true; },
            setDragRegion: async id => { dragRegion = id; },
            getSize: async () => ({ width: 800, height: 650 }),
            setSize: async size => { sizes.push(size); },
        });
        const resize = doc.querySelector('[aria-label="Resize specification window"]')!;
        resize.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        (doc.querySelector('[aria-label="Close specification window"]') as HTMLButtonElement).click();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(specificationWindowOptions.borderless).toBe(true);
        expect(specificationWindowOptions.transparent).toBe(true);
        expect(dragRegion).toBe('spec-drag-region');
        expect(sizes).toEqual([{ width: 820, height: 650 }]);
        expect(closed).toBe(true);
        expect(doc.documentElement.classList.contains('spec-overlay')).toBe(true);
        dom.window.close();
    });

    it('resizes by pointer drag and enforces the minimum window size', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main id="app"></main>');
        const doc = dom.window.document as Document;
        const sizes: { width: number; height: number }[] = [];
        setupLayoutWindowChrome(doc, doc.getElementById('app')!, {
            close: async () => {}, setDragRegion: async () => {},
            getSize: async () => ({ width: 400, height: 350 }),
            setSize: async size => { sizes.push(size); },
        });
        const resize = doc.querySelector('[aria-label="Resize specification window"]')!;
        const pointer = (type: string, x: number, y: number) => {
            const event = new dom.window.Event(type, { bubbles: true });
            Object.assign(event, { pointerId: 1, button: 0, screenX: x, screenY: y });
            return event;
        };
        // ============================================================================
        // ACT
        // ============================================================================
        resize.dispatchEvent(pointer('pointerdown', 100, 100));
        await Promise.resolve();
        resize.dispatchEvent(pointer('pointermove', -100, -100));
        resize.dispatchEvent(pointer('pointerup', -100, -100));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sizes).toEqual([{ width: 350, height: 300 }]);
        dom.window.close();
    });


    it('provides design-system window chrome without replacing manager content', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main id="app"><div id="manager">Manager and conversation</div></main>');
        const doc = dom.window.document as Document;
        const app = doc.getElementById('app')!;
        // ============================================================================
        // ACT
        // ============================================================================
        setupLayoutWindowChrome(doc, app, {
            close: async () => {}, setDragRegion: async () => {},
            getSize: async () => ({ width: 850, height: 760 }), setSize: async () => {},
        }, { title: 'Overlay design systems', label: 'design systems', minWidth: 400, minHeight: 350, className: 'design-overlay' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(designSystemWindowOptions.borderless).toBe(true);
        expect(designSystemWindowOptions.transparent).toBe(true);
        expect(doc.querySelector('[aria-label="Close design systems window"]')).not.toBeNull();
        expect(doc.querySelector('[aria-label="Resize design systems window"]')).not.toBeNull();
        expect(doc.getElementById('manager')?.textContent).toBe('Manager and conversation');
        expect(doc.documentElement.classList.contains('design-overlay')).toBe(true);
        dom.window.close();
    });


    it('opens the requested design-system specification using a safely encoded id', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const id = 'custom & special';
        // ============================================================================
        // ACT
        // ============================================================================
        const url = designSystemWindowUrl(id);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(new URL(url, 'http://localhost').searchParams.get('id')).toBe(id);
        expect(designSystemWindowUrl()).toBe('/designSystems.html');
    });

});
