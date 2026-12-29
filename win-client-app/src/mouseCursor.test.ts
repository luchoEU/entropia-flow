import { expect, it } from 'bun:test';
import { Mouse } from './mouse';

async function withOverlay(os: string, html: string, run: (dom: any, hover: (id: string, x?: number) => string | null) => void) {
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM(`<div id="entropia-flow-client-hover-area">${html}</div>`);
    const previous = { window: globalThis.window, document: globalThis.document, neutralino: (globalThis as any).Neutralino, os: (globalThis as any).NL_OS };
    Object.assign(globalThis as any, { window: dom.window, document: dom.window.document, NL_OS: os });
    (globalThis as any).Neutralino = { window: { unsetDraggableRegion: async () => {}, setDraggableRegion: async () => {} } };
    const hover = (id: string, x = 50) => {
        dom.window.document.getElementById(id).dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: 50 }));
        return dom.window.document.documentElement.getAttribute('data-flow-drag-cursor');
    };
    try {
        Mouse.init(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
        run(dom, hover);
    } finally {
        dom.window.document.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
        Object.assign(globalThis as any, { window: previous.window, document: previous.document, Neutralino: previous.neutralino, NL_OS: previous.os });
        dom.window.close();
    }
}

const LAYOUT = '<div id="background"><p id="text">Message</p><button id="button">Send</button><span id="resize" data-column-resize="name"></span></div>';

for (const [os, idle, dragging] of [['Windows', 'move', 'move'], ['Darwin', 'grab', 'grabbing']]) {
    it(`shows the ${os} drag cursor only where dragging moves the overlay`, async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        await withOverlay(os, LAYOUT, (dom, hover) => {
            // ============================================================================
            // ACT
            // ============================================================================
            const background = hover('background');
            const others = [hover('text'), hover('button'), hover('resize'), hover('background', 2)];
            hover('background');
            dom.window.document.getElementById('background').dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
            const pressed = dom.window.document.documentElement.getAttribute('data-flow-drag-cursor');
            dom.window.document.getElementById('background').dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, clientX: 50, clientY: 50 }));
            const released = dom.window.document.documentElement.getAttribute('data-flow-drag-cursor');

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(background).toBe(idle);
            expect(others).toEqual([null, null, null, null]);
            expect(pressed).toBe(dragging);
            expect(released).toBe(idle);
        });
    });
}

it('shows the drag cursor only on the drag handle when the layout has one', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    await withOverlay('Darwin', '<div id="background"><span id="handle" data-flow-drag-handle>⠿</span></div>', (_dom, hover) => {
        // ============================================================================
        // ACT
        // ============================================================================
        const cursors = [hover('handle'), hover('background')];

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(cursors).toEqual(['grab', null]);
    });
});

it('shows the drag cursor on the minimized restore icon', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    await withOverlay('Windows', '<button id="entropia-flow-client-minimize">+</button>', (dom, hover) => {
        dom.window.document.getElementById('entropia-flow-client-hover-area').classList.add('entropia-flow-client-minimized');

        // ============================================================================
        // ACT
        // ============================================================================
        const cursor = hover('entropia-flow-client-minimize');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(cursor).toBe('move');
    });
});
