import { describe, expect, it } from 'bun:test';
import { conversationSystemLayout, CONVERSATION_LAYOUT_ID } from './conversationLayout';

const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');

describe('conversation overlay redraw', () => {
    it('reproduces how the old redraw replaces the live layout tree', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<main><div class="layout-root"><section>existing chat</section></div></main>');
        const previousDocument = globalThis.document, previousWindow = globalThis.window;
        globalThis.window = dom.window as any;
        globalThis.document = dom.window.document;
        const { init, h } = await import('../../chrome-extension/node_modules/snabbdom/build/index.js');
        const patch = init([]);
        const root = dom.window.document.querySelector('.layout-root')!;
        // ============================================================================
        // ACT
        // ============================================================================
        patch(root, h('div', { props: { className: 'layout-root' } }, [h('section', 'new selector')]));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(root.isConnected).toBe(false);
        expect(dom.window.document.querySelector('main')?.textContent).toBe('new selector');
        globalThis.document = previousDocument; globalThis.window = previousWindow;
        dom.window.close();
    });
    it('keeps a single live conversation and draft across repeated redraws', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<div id="stream"><div class="loading"></div><style></style></div>', { pretendToBeVisual: true });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const oldFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = conversationSystemLayout();
            const single = { viewId: CONVERSATION_LAYOUT_ID, data: {}, layout };
            await (render as any)(single, () => {}, 1, { width: 100, height: 50 });
            const first = dom.window.document.querySelector('[data-layout-conversation]')!;
            const input = first.querySelector('textarea')!;
            input.value = 'Unsent message';
            input.focus();
            // ============================================================================
            // ACT
            // ============================================================================
            await (render as any)(single, () => {}, 1, { width: 100, height: 50 });
            await (render as any)(single, () => {}, 1, { width: 100, height: 50 });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(dom.window.document.querySelectorAll('[data-layout-conversation]')).toHaveLength(1);
            expect(dom.window.document.querySelector('[data-layout-conversation]') === first).toBe(true);
            expect(input.value).toBe('Unsent message');
            expect(dom.window.document.activeElement === input).toBe(true);
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = oldFrame;
            dom.window.close();
        }
    });
});
