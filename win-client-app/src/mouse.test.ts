import { expect, it } from 'bun:test';
import { Mouse } from './mouse';

it('allows selectable layout text and the native context menu', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area"><p id="text">A message</p><input></div>');
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino };
    (globalThis as any).window = dom.window; (globalThis as any).document = dom.window.document;
    const hover = dom.window.document.getElementById('entropia-flow-client-hover-area');
    let drags = 0;
    (globalThis as any).Neutralino = { window: { unsetDraggableRegion: async () => {}, setDraggableRegion: async () => hover.addEventListener('pointerdown', () => drags++) } };
    try {
        Mouse.init(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        const text = dom.window.document.getElementById('text');
        const context = new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        // ============================================================================
        // ACT
        // ============================================================================
        text.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        text.dispatchEvent(context);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(drags).toBe(0);
        expect(context.defaultPrevented).toBe(false);
        await new Promise(resolve => setTimeout(resolve, 220));
    } finally { (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino; dom.window.close(); }
});

it('leaves platform cut shortcuts available in editable inputs', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area"><input value="selected text"></div>');
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino };
    (globalThis as any).window = dom.window; (globalThis as any).document = dom.window.document;
    (globalThis as any).Neutralino = { window: { unsetDraggableRegion: async () => {}, setDraggableRegion: async () => {} } };
    try {
        Mouse.init(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        const input = dom.window.document.querySelector('input');
        const macCut = new dom.window.KeyboardEvent('keydown', { key: 'x', metaKey: true, bubbles: true, cancelable: true });
        const windowsCut = new dom.window.KeyboardEvent('keydown', { key: 'x', ctrlKey: true, bubbles: true, cancelable: true });
        // ============================================================================
        // ACT
        // ============================================================================
        input.dispatchEvent(macCut); input.dispatchEvent(windowsCut);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(macCut.defaultPrevented).toBe(false);
        expect(windowsCut.defaultPrevented).toBe(false);
    } finally { (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino; dom.window.close(); }
});

it('lets scanner and window controls receive clicks while keeping the surrounding area draggable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area"><div class="area"></div><img id="reset" data-click="flowSetLast"><div id="skill-background" data-skill-scanner style="overflow:auto"><p id="skill-status">Ready</p><details><summary><span>Skill extraction scan</span></summary><button>Calibrate</button></details></div><nav id="entropia-flow-client-nav"><img id="minimize" class="entropia-flow-client-control"><img id="close" class="entropia-flow-client-control"></nav></div>');
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino };
    (globalThis as any).window = dom.window; (globalThis as any).document = dom.window.document;
    const dragTargets: string[] = [], clicked: string[] = [];
    const hover = dom.window.document.getElementById('entropia-flow-client-hover-area');
    (globalThis as any).Neutralino = { window: {
        unsetDraggableRegion: async () => {},
        setDraggableRegion: async () => hover.addEventListener('pointerdown', (event: any) => dragTargets.push(event.target.id || event.target.tagName)),
    } };
    try {
        Mouse.init();
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        const down = (element: Element, clientX = 50, clientY = 50) => element.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX, clientY }));
        const scanner = dom.window.document.querySelector('#skill-background') as HTMLElement;
        Object.defineProperties(scanner, { offsetWidth: { value: 300 }, clientWidth: { value: 285 }, offsetHeight: { value: 200 }, clientHeight: { value: 200 }, scrollHeight: { value: 500 } });
        scanner.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, x: 0, y: 0, toJSON() {} });
        for (const selector of ['summary span', 'button', '#minimize', '#close', '#reset']) dom.window.document.querySelector(selector).addEventListener('click', () => clicked.push(selector));
        // ============================================================================
        // ACT
        // ============================================================================
        for (const selector of ['summary span', 'button', '#minimize', '#close', '#reset']) {
            const element = dom.window.document.querySelector(selector);
            down(element); element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        }
        down(dom.window.document.querySelector('.area'));
        dom.window.document.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
        down(dom.window.document.querySelector('#skill-status'));
        dom.window.document.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
        down(dom.window.document.querySelector('#skill-background'));
        dom.window.document.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
        down(scanner, 295, 50); // The native scrollbar gutter must not start a window drag.
        dom.window.document.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 60));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(dragTargets).toEqual(['DIV', 'skill-background']);
        expect(clicked).toEqual(['summary span', 'button', '#minimize', '#close', '#reset']);
    } finally {
        (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino;
        dom.window.close();
    }
});

it('does not start a native window drag on a minimized icon press', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area" class="entropia-flow-client-minimized"><img id="entropia-flow-client-minimize" role="button"></div>');
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino };
    (globalThis as any).window = dom.window; (globalThis as any).document = dom.window.document;
    const hover = dom.window.document.getElementById('entropia-flow-client-hover-area'), icon = dom.window.document.getElementById('entropia-flow-client-minimize');
    let nativeStarts = 0, restores = 0;
    (globalThis as any).Neutralino = { window: { unsetDraggableRegion: async () => {}, setDraggableRegion: async () => hover.addEventListener('pointerdown', () => nativeStarts++), beginDrag: async () => { nativeStarts++; } } };
    icon.addEventListener('click', () => restores++);
    try {
        await Mouse.init(); await Promise.resolve(); await Promise.resolve();
        // ============================================================================
        // ACT
        // ============================================================================
        icon.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 12, clientY: 12, screenX: 12, screenY: 12 }));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(nativeStarts).toBe(0);
        dom.window.document.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 12, clientY: 12, screenX: 12, screenY: 12 }));
        expect(restores).toBe(1);
    } finally { (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino; dom.window.close(); }
});

it('drags the minimized icon without restoring it, and restores on a click', async () => {
    // ARRANGE
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area" class="entropia-flow-client-minimized"><img id="entropia-flow-client-minimize" class="entropia-flow-client-control" role="button"></div>');
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino };
    (globalThis as any).window = dom.window; (globalThis as any).document = dom.window.document;
    Object.defineProperty(dom.window, 'innerWidth', { value: 28 }); Object.defineProperty(dom.window, 'innerHeight', { value: 28 });
    const hover = dom.window.document.getElementById('entropia-flow-client-hover-area');
    const icon = dom.window.document.getElementById('entropia-flow-client-minimize');
    let drags = 0, restores = 0;
    (globalThis as any).Neutralino = { window: { unsetDraggableRegion: async () => {}, setDraggableRegion: async () => hover.addEventListener('pointerdown', () => drags++), beginDrag: async () => { drags++; } } };
    icon.addEventListener('click', () => restores++);
    try {
        Mouse.init(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        const emit = (target: Element | Document, type: string, x: number) => target.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 12, screenX: x, screenY: 12, detail: type === 'click' ? 1 : 0 }));
        // ACT
        emit(icon, 'pointerdown', 10); emit(dom.window.document, 'pointermove', 15); emit(dom.window.document, 'pointerup', 15); emit(icon, 'click', 15);
        const restoredAfterDrag = restores;
        emit(icon, 'pointerdown', 10); emit(dom.window.document, 'pointerup', 10); emit(icon, 'click', 10);
        // ASSERT
        expect(drags).toBe(1); expect(restoredAfterDrag).toBe(0); expect(restores).toBe(1);
    } finally { (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino; dom.window.close(); }
});

it('restores a minimized overlay when native pointer capture retargets the release and click', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area" class="entropia-flow-client-minimized"><img id="entropia-flow-client-minimize" class="entropia-flow-client-control" role="button"></div>');
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino };
    (globalThis as any).window = dom.window; (globalThis as any).document = dom.window.document;
    const hover = dom.window.document.getElementById('entropia-flow-client-hover-area');
    const icon = dom.window.document.getElementById('entropia-flow-client-minimize');
    let restores = 0;
    (globalThis as any).Neutralino = { window: { unsetDraggableRegion: async () => {}, setDraggableRegion: async () => {} } };
    icon.addEventListener('click', () => restores++);
    try {
        Mouse.init(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        const emit = (target: Element, type: string) => target.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, button: 0, clientX: 12, clientY: 12, screenX: 12, screenY: 12, detail: type === 'click' ? 1 : 0 }));
        // ============================================================================
        // ACT
        // ============================================================================
        emit(icon, 'pointerdown'); emit(hover, 'pointerup'); emit(hover, 'click');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restores).toBe(1);
    } finally { (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino; dom.window.close(); }
});

it('restores once on pointer release when native dragging suppresses the click', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area" class="entropia-flow-client-minimized"><img id="entropia-flow-client-minimize" role="button"></div>');
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino };
    (globalThis as any).window = dom.window; (globalThis as any).document = dom.window.document;
    const hover = dom.window.document.getElementById('entropia-flow-client-hover-area');
    const icon = dom.window.document.getElementById('entropia-flow-client-minimize');
    let restores = 0;
    (globalThis as any).Neutralino = { window: { unsetDraggableRegion: async () => {}, setDraggableRegion: async () => {} } };
    icon.addEventListener('click', () => restores++);
    try {
        Mouse.init(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        const emit = (target: Element, type: string) => target.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, button: 0, clientX: 12, clientY: 12, screenX: 12, screenY: 12, detail: type === 'click' ? 1 : 0 }));
        // ============================================================================
        // ACT
        // ============================================================================
        emit(icon, 'pointerdown'); emit(hover, 'pointerup');
        const afterRelease = restores;
        emit(hover, 'click');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(afterRelease).toBe(1); expect(restores).toBe(1);
    } finally { (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino; dom.window.close(); }
});

it('drags layout backgrounds while keeping selectable rows and scrollbars usable', async () => {
    // ==========================================================================
    // ARRANGE
    // ==========================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area"><div class="layout"><div id="background"></div><div data-layout="example"><span id="row">Select</span></div><div id="scroll" style="overflow:auto"><span id="scroll-content">Content</span></div></div></div>');
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino };
    (globalThis as any).window = dom.window; (globalThis as any).document = dom.window.document;
    const hover = dom.window.document.getElementById('entropia-flow-client-hover-area');
    const scroll = dom.window.document.getElementById('scroll');
    Object.defineProperties(scroll, { offsetWidth: { value: 300 }, clientWidth: { value: 285 }, offsetHeight: { value: 200 }, clientHeight: { value: 200 }, scrollHeight: { value: 500 } });
    scroll.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, x: 0, y: 0, toJSON() {} });
    const drags: string[] = [];
    (globalThis as any).Neutralino = { window: { unsetDraggableRegion: async () => {}, setDraggableRegion: async () => hover.addEventListener('pointerdown', (event: any) => drags.push(event.target.id)) } };
    try {
        Mouse.init(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        const down = (element: Element, x: number) => element.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: 50 }));
        const up = () => dom.window.document.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
        // ======================================================================
        // ACT
        // ======================================================================
        down(dom.window.document.getElementById('background'), 50); up();
        down(dom.window.document.getElementById('row'), 50); up();
        down(scroll, 295); up();
        down(dom.window.document.getElementById('scroll-content'), 50); up();
        // ======================================================================
        // ASSERT
        // ======================================================================
        expect(drags).toEqual(['background']);
    } finally { (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino; dom.window.close(); }
});

it('only starts conversation window dragging from its handle', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area"><section><span id="handle" data-flow-drag-handle>⠿</span><div id="message">Selectable message</div><select id="selector"></select><button id="button">Send</button></section></div>');
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino };
    (globalThis as any).window = dom.window; (globalThis as any).document = dom.window.document;
    const hover = dom.window.document.getElementById('entropia-flow-client-hover-area');
    const drags: string[] = [];
    (globalThis as any).Neutralino = { window: { unsetDraggableRegion: async () => {}, setDraggableRegion: async () => hover.addEventListener('pointerdown', (event: any) => drags.push(event.target.id)) } };
    try {
        Mouse.init(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        // ============================================================================
        // ACT
        // ============================================================================
        for (const id of ['message', 'selector', 'button', 'handle']) {
            dom.window.document.getElementById(id).dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
        }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(drags).toEqual(['handle']);
    } finally { dom.window.document.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true })); (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino; dom.window.close(); }
});
