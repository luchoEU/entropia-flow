import { describe, expect, it } from 'bun:test';

describe('layout menu rendering', () => {
    it('renders selectors that identify layout, role, and favorite clicks', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM('<div id="stream"></div>');
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const previousAnimationFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;

        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const html = '<div class="menu-container"><button data-role="hunter">Hunter</button><div data-layout="one"><span>Layout</span><button data-fav="one">Favorite</button></div></div>';

            // ============================================================================
            // ACT
            // ============================================================================
            await render({ data: {}, layout: { htmlTemplate: html, cssTemplate: '' } } as any, () => {});
            const label = document.querySelector('[data-layout] span');
            const favorite = document.querySelector('[data-fav]');
            const role = document.querySelector('[data-role]');
            let selected: string | null | undefined;
            document.querySelector('.menu-container')?.addEventListener('click', event => {
                selected = (event.target as Element).closest('[data-layout]')?.getAttribute('data-layout');
            });
            label?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(label?.closest('[data-layout]')?.getAttribute('data-layout')).toBe('one');
            expect(selected).toBe('one');
            expect(favorite?.getAttribute('data-fav')).toBe('one');
            expect(role?.getAttribute('data-role')).toBe('hunter');
        } finally {
            for (const name of names) {
                const value = previous.get(name);
                if (value === undefined) delete (globalThis as any)[name];
                else (globalThis as any)[name] = value;
            }
            globalThis.requestAnimationFrame = previousAnimationFrame;
            dom.window.close();
        }
    });
});
