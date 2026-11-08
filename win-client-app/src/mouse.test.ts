import { expect, it } from 'bun:test';
import { Mouse } from './mouse';

it('lets scanner and window controls receive clicks while keeping the surrounding area draggable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area"><div class="area"></div><img id="reset" data-click="flowSetLast"><div id="skill-background" data-skill-scanner><p id="skill-status">Ready</p><details><summary><span>Skill extraction scan</span></summary><button>Calibrate</button></details></div><nav id="entropia-flow-client-nav"><img id="minimize" class="entropia-flow-client-control"><img id="close" class="entropia-flow-client-control"></nav></div>');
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
        Object.defineProperties(scanner, { offsetWidth: { value: 300 }, clientWidth: { value: 285 }, offsetHeight: { value: 200 }, clientHeight: { value: 200 } });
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
        expect(dragTargets).toEqual(['DIV', 'skill-status', 'skill-background']);
        expect(clicked).toEqual(['summary span', 'button', '#minimize', '#close', '#reset']);
    } finally {
        (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino;
        dom.window.close();
    }
});
