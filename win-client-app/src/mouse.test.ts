import { expect, it } from 'bun:test';
import { Mouse } from './mouse';

it('lets scanner and window controls receive clicks while keeping the surrounding area draggable', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<div id="entropia-flow-client-hover-area"><div class="area"></div><img id="reset" data-click="flowSetLast"><div data-skill-scanner><details><summary><span>Skill extraction scan</span></summary><button>Calibrate</button></details></div><nav id="entropia-flow-client-nav"><img id="minimize" class="entropia-flow-client-control"><img id="close" class="entropia-flow-client-control"></nav></div>');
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
        const down = (element: Element) => element.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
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
        await new Promise(resolve => setTimeout(resolve, 60));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(dragTargets).toEqual(['DIV']);
        expect(clicked).toEqual(['summary span', 'button', '#minimize', '#close', '#reset']);
    } finally {
        (globalThis as any).window = previous.window; (globalThis as any).document = previous.document; (globalThis as any).Neutralino = previous.neutralino;
        dom.window.close();
    }
});
