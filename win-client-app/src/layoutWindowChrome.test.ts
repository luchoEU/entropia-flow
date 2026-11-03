import { describe, expect, it } from 'bun:test';
import { appendLayoutEditorHeading, setEditorReadonly, setOverviewTitle, setupLayoutWindowChrome, specificationWindowOptions, designSystemWindowOptions, designSystemWindowUrl, designSystemChatUrl, designSystemHistoryButtons } from './layoutWindowChrome';

describe('layout specification window', () => {
    it('shows the layout name once and updates the title bar when renamed', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main id="app"><header id="spec-drag-region"></header></main>');
        const doc = dom.window.document as Document;
        appendLayoutEditorHeading(doc, doc.getElementById('app')!, false);
        setOverviewTitle(doc, 'Original');
        // ============================================================================
        // ACT
        // ============================================================================
        setOverviewTitle(doc, 'Renamed');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(doc.title).toBe('Renamed Definition');
        expect(doc.getElementById('spec-drag-region')?.textContent).toBe('Renamed Definition');
        expect(doc.querySelector('h1')).toBeNull();
        expect(doc.getElementById('app')?.textContent).toBe('Renamed Definition');
        dom.window.close();
    });

    it('retains the conversation heading', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main id="app"></main>');
        const doc = dom.window.document as Document;
        // ============================================================================
        // ACT
        // ============================================================================
        appendLayoutEditorHeading(doc, doc.getElementById('app')!, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(doc.querySelector('h1')?.textContent).toBe('Layout conversation');
        expect(doc.querySelector('h1')?.id).toBe('title');
        dom.window.close();
    });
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
        const resize = doc.querySelector('[aria-label="Resize Definition window"]')!;
        resize.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        (doc.querySelector('[aria-label="Close Definition window"]') as HTMLButtonElement).click();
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
        const resize = doc.querySelector('[aria-label="Resize Definition window"]')!;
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

    it('uses the Mac top-left anchored resize for the custom handle', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main id="app"></main>');
        const previous = (globalThis as any).NL_OS;
        (globalThis as any).NL_OS = 'Darwin';
        const sizes: any[] = []; const fallback: any[] = [];
        (dom.window as any).webkit = { messageHandlers: { flowResizeFromTopLeft: { postMessage: (size: any) => sizes.push(size) } } };
        setupLayoutWindowChrome(dom.window.document, dom.window.document.getElementById('app')!, {
            close: async () => {}, setDragRegion: async () => {}, getSize: async () => ({ width: 400, height: 350 }),
            setSize: async size => { fallback.push(size); },
        });
        const resize = dom.window.document.querySelector('[aria-label="Resize Definition window"]')!;
        // ============================================================================
        // ACT
        // ============================================================================
        resize.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sizes).toEqual([{ width: 400, height: 370 }]);
        expect(fallback).toEqual([]);
        (globalThis as any).NL_OS = previous;
        dom.window.close();
    });

    it('returns a manually resized Mac window to its opening size before maximizing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main id="app"></main>');
        const previousOS = (globalThis as any).NL_OS;
        (globalThis as any).NL_OS = 'Darwin';
        Object.defineProperty(dom.window.screen, 'width', { value: 1200 });
        Object.defineProperty(dom.window.screen, 'height', { value: 800 });
        let current = { width: 500, height: 400 };
        const sizes: typeof current[] = [];
        setupLayoutWindowChrome(dom.window.document, dom.window.document.getElementById('app')!, {
            close: async () => {}, setDragRegion: async () => {}, getSize: async () => ({ ...current }),
            setSize: async size => { current = size; sizes.push(size); },
        });
        await new Promise(resolve => setTimeout(resolve, 0));
        current = { width: 650, height: 500 };
        const resize = dom.window.document.querySelector('[aria-label="Resize Definition window"]')!;
        // ============================================================================
        // ACT
        // ============================================================================
        resize.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        resize.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sizes).toEqual([{ width: 500, height: 400 }, { width: 1200, height: 800 }]);
        (globalThis as any).NL_OS = previousOS;
        dom.window.close();
    });

    it('toggles a Mac custom resize handle between the screen and its opening size', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main id="app"></main>');
        const doc = dom.window.document as Document;
        const previousOS = (globalThis as any).NL_OS;
        (globalThis as any).NL_OS = 'Darwin';
        Object.defineProperty(dom.window.screen, 'width', { value: 1200 });
        Object.defineProperty(dom.window.screen, 'height', { value: 800 });
        let current = { width: 500, height: 400 };
        const sizes: typeof current[] = [];
        setupLayoutWindowChrome(doc, doc.getElementById('app')!, {
            close: async () => {}, setDragRegion: async () => {},
            getSize: async () => ({ ...current }),
            setSize: async size => { current = size; sizes.push(size); },
        });
        await new Promise(resolve => setTimeout(resolve, 0));
        const resize = doc.querySelector('[aria-label="Resize Definition window"]')!;
        // ============================================================================
        // ACT
        // ============================================================================
        resize.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        resize.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sizes).toEqual([{ width: 1200, height: 800 }, { width: 500, height: 400 }]);
        (globalThis as any).NL_OS = previousOS;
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


    it('lets the focused design preview fill the space left by the controls', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const { readFileSync } = require('fs');
        const css = readFileSync(`${import.meta.dir}/../resources/css/layoutEditor.css`, 'utf8');
        const dom = new JSDOM(`<html class="spec-overlay design-overlay design-focused"><head><style>${css}</style></head><body><main id="app"><header class="spec-window-bar">Title</header><div class="toolbar">Controls</div><div role="status">Status</div><iframe id="design-preview"></iframe></main></body></html>`);
        const doc = dom.window.document;

        // ============================================================================
        // ACT
        // ============================================================================
        const app = dom.window.getComputedStyle(doc.getElementById('app'));
        const preview = dom.window.getComputedStyle(doc.getElementById('design-preview'));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(app.display).toBe('flex');
        expect(app.flexDirection).toBe('column');
        expect(app.overflow).toBe('hidden');
        expect(preview.flexGrow).toBe('1');
        expect(preview.minHeight).toBe('0');
        expect(preview.height).not.toContain('190px');
        dom.window.close();
    });

    it('hides editing controls for read-only items while keeping viewing and cloning available', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main><p data-editor-readonly hidden>Read-only. Clone to edit.</p><button data-editor-edit hidden>Open chat</button><button data-editor-edit hidden>Start voice</button><button data-editor-edit hidden>Undo</button><button data-editor-edit hidden>Redo</button><button data-editor-edit hidden>Clear conversation</button><form data-editor-edit hidden><textarea></textarea></form><button>Open overlay</button><button>Clone</button></main>');
        const root = dom.window.document.querySelector('main')!;
        const controls = [...root.querySelectorAll('[data-editor-edit]')] as HTMLElement[];
        const notice = root.querySelector('[data-editor-readonly]') as HTMLElement;

        // ============================================================================
        // ACT
        // ============================================================================
        setEditorReadonly(root, true);
        const readOnly = { visible: !notice.hidden, allHidden: controls.every(control => control.hidden) };
        setEditorReadonly(root, false);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readOnly).toEqual({ visible: true, allHidden: true });
        expect(notice.hidden).toBe(true);
        expect(controls.every(control => !control.hidden)).toBe(true);
        expect([...root.querySelectorAll('button:not([data-editor-edit])')].every(button => !button.hidden)).toBe(true);
        dom.window.close();
    });

    it('keeps clone and export available for both layouts and trash only for editable layouts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main><button>Overlay</button><button>Clone</button><button>Export</button><button data-editor-edit hidden>Move to trash</button></main>');
        const root = dom.window.document.querySelector('main')!;
        const buttons = [...root.querySelectorAll('button')] as HTMLButtonElement[];
        // ============================================================================
        // ACT
        // ============================================================================
        setEditorReadonly(root, true);
        const readonly = buttons.map(button => button.hidden);
        setEditorReadonly(root, false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readonly).toEqual([false, false, false, true]);
        expect(buttons.every(button => !button.hidden)).toBe(true);
        dom.window.close();
    });

    it('keeps hidden editing controls out of the rendered toolbar', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const fs = require('node:fs');
        const path = require('node:path');
        const css = fs.readFileSync(path.join(__dirname, '../resources/css/layoutEditor.css'), 'utf8');
        const dom = new JSDOM(`<style>${css}</style><button class="flow-button" data-editor-edit hidden>Move to trash</button>`);
        const clone = dom.window.document.querySelector('button')!;
        // ============================================================================
        // ACT
        // ============================================================================
        const display = dom.window.getComputedStyle(clone).display;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(display).toBe('none');
        dom.window.close();
    });

    it('opens the separate chat for the same design system and dispatches accessible history actions', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<main></main>');
        const doc = dom.window.document as Document;
        const commands: string[] = [];
        const id = 'system & special';

        // ============================================================================
        // ACT
        // ============================================================================
        const buttons = designSystemHistoryButtons(doc, command => commands.push(command));
        doc.querySelector('main')!.append(...buttons);
        buttons[0].click(); buttons[1].click();
        const url = new URL(designSystemChatUrl(id), 'http://localhost');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(url.pathname).toBe('/designSystems.html');
        expect(url.searchParams.get('mode')).toBe('chat');
        expect(url.searchParams.get('id')).toBe(id);
        expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual(['Undo', 'Redo']);
        expect(buttons.every(button => button.querySelector('[aria-hidden="true"]'))).toBe(true);
        expect(commands).toEqual(['undo-design-system', 'redo-design-system']);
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
