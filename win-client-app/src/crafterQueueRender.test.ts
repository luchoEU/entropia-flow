import { describe, expect, it } from 'bun:test';

const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');

describe('Crafter recipe queue in the native renderer', () => {
    it('queues displayed rows, updates their status, and releases them on navigation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<div id="stream"></div>', { pretendToBeVisual: true });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const oldFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = dom.window[name];
        globalThis.requestAnimationFrame = () => 0;
        const actions: any[] = [];
        const action = async (value: any) => { actions.push(value); };
        const layout = { name: 'Crafter', htmlTemplate: '<div data-crafter-queue>{{#rows}}<div data-crafter-queue-name="{{name}}"><span data-crafter-queue-status></span></div>{{/rows}}</div>', cssTemplate: '' };
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const draw = (data: any, id = 'queue-test') => (render as any)({ viewId: id, layout, data }, () => {}, 1, undefined, undefined, undefined, undefined, undefined, undefined, false, undefined, undefined, action);
            // ============================================================================
            // ACT
            // ============================================================================
            await draw({ rows: [{ name: 'A' }, { name: 'B' }], crafterSource: { blueprints: {} } });
            for (let i = 0; i < 20 && !actions.length; i++) await new Promise(resolve => setTimeout(resolve, 0));
            await draw({ rows: [{ name: 'A' }, { name: 'B' }], crafterSource: { blueprints: { B: { web: { blueprint: { errors: [{ message: 'offline' }] } } } }, recipeLoads: { A: 'loading', B: 'failed' } } });
            const status = dom.window.document.querySelector('[data-crafter-queue-status]')?.textContent;
            (dom.window.document.querySelector('[data-crafter-queue-name="B"] button') as HTMLButtonElement).click();
            for (let i = 0; i < 20 && !actions.some(item => item.type === 'crafter-recipe-load'); i++) await new Promise(resolve => setTimeout(resolve, 0));
            await draw({ rows: [{ name: 'A' }], crafterSource: { blueprints: {}, recipeLoads: { A: 'loading' } } });
            for (let i = 0; i < 20 && actions.filter(item => item.type === 'crafter-queue-set').length < 2; i++) await new Promise(resolve => setTimeout(resolve, 0));
            await draw({ rows: [], crafterSource: { blueprints: {} } }, 'different-view');
            for (let i = 0; i < 20 && actions.filter(item => item.type === 'crafter-queue-set').length < 3; i++) await new Promise(resolve => setTimeout(resolve, 0));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(actions.filter(item => item.type === 'crafter-queue-set').map(item => JSON.parse(item.value))).toEqual([['A', 'B'], ['A'], []]);
            expect(actions).toContainEqual({ type: 'crafter-recipe-load', name: 'B' });
            expect(status).toContain('Loading');
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = oldFrame;
            dom.window.close();
        }
    });
});
