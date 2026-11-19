import { describe, expect, it } from 'bun:test';
import { JSDOM } from '../../chrome-extension/node_modules/jsdom';
import Mustache from '../../chrome-extension/node_modules/mustache';
import { executeDirectJavaScript, executeLayoutJavaScript } from '../../chrome-extension/src/background/client/formulaJavaScript';
import { definitionSystemLayout } from './definitionLayout';
import { DEFINITION_LAYOUT_ID, definitionSwitchPreview } from './editorOpen';

function calculate(context: Record<string, unknown>) {
    return Object.fromEntries(executeLayoutJavaScript(definitionSystemLayout().formulaJavaScript, context).map(item => [item.name, item.value])) as any;
}

describe('Layout Definition', () => {
    it('offers chat next to overlay only for editable targets', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const render = (readonly: boolean, busy = false) => new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate({ layoutCatalog: [{ id: 'a', name: 'A', readonly }], layoutSnapshotIds: 'a', layoutActionBusy: busy ? '1' : '0' }))).window.document;
        // ============================================================================
        // ACT
        // ============================================================================
        const editable = render(false);
        const readonly = render(true);
        const busy = render(false, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        const chat = editable.querySelector<HTMLButtonElement>('[data-stream-action="layout-chat"]')!;
        expect(chat.textContent).toBe('Chat');
        expect(chat.dataset.actionName).toBe('a');
        expect(chat.previousElementSibling?.getAttribute('data-stream-action')).toBe('layout-open');
        expect(readonly.querySelector('[data-stream-action="layout-chat"]')).toBeNull();
        expect(readonly.querySelector('[data-stream-action="layout-delete"]')).toBeNull();
        expect([...readonly.querySelectorAll<HTMLButtonElement>('.definition-toolbar button')].every(button => !button.disabled)).toBe(true);
        expect(busy.querySelector<HTMLButtonElement>('[data-stream-action="layout-chat"]')?.disabled).toBe(true);
    });
    it('keeps shared inputs unchanged when the bundled formula runs directly', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const context = {
            inventoryHistory: [{ itemlist: [{ n: 'Ore', q: '1' }] }],
            layoutCatalog: [{ id: 'a', name: 'A', formulaJavaScript: 'items', images: [{ name: 'icon', value: 'https://example.com/a.png' }] }],
            layoutSnapshots: { a: { definitionId: 'a', data: { items: [1] }, variables: [{ source: 'local', name: 'items', value: [1] }], referencedVariables: [{ source: 'local', name: 'items', value: '[1]', description: '' }] } },
            layoutSnapshotIds: 'a', definitionSection_variables: '1',
        };
        const before = JSON.stringify(context);
        // ============================================================================
        // ACT
        // ============================================================================
        const result = executeDirectJavaScript(definitionSystemLayout().formulaJavaScript, context, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.some(item => item.name === 'sections')).toBe(true);
        expect(JSON.stringify(context)).toBe(before);
    });
    it('shows status after the selector only for progress or errors', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'a', name: 'A' }], layoutSnapshots: {}, layoutSnapshotIds: 'a' };
        const render = (context: Record<string, unknown>) => new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(context))).window.document;
        // ============================================================================
        // ACT
        // ============================================================================
        const ready = render(input);
        const empty = render({ ...input, layoutSnapshotIds: '' });
        const busy = render({ ...input, layoutActionBusy: '1' });
        const error = render({ ...input, streamActionError: 'Save failed' });
        const missing = render({ ...input, layoutSnapshotIds: 'missing' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ready.querySelector('.definition-status')).toBeNull();
        expect(empty.querySelector('.definition-status')).toBeNull();
        expect(busy.querySelector('.definition-selector')?.nextElementSibling?.textContent).toBe('Updating…');
        expect(error.querySelector('.definition-selector')?.nextElementSibling?.textContent).toBe('Save failed');
        expect(missing.querySelector('.definition-status')?.textContent).toContain('no longer available');
    });
    it('shows the originating layout as text without a target selector', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'a', name: 'Hunting' }], layoutSnapshots: {}, layoutSnapshotIds: 'a', definitionFixedTarget: '1' };
        // ============================================================================
        // ACT
        // ============================================================================
        const document = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(input))).window.document;
        const missing = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate({ ...input, layoutCatalog: [] }))).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(document.querySelector('.definition-selector')?.textContent).toContain('Hunting');
        expect(document.querySelector('select[data-state-input="layoutSnapshotIds"]')).toBeNull();
        expect(missing.querySelector('.definition-status')?.textContent).toBe('This layout is no longer available.');
        expect(missing.querySelector('select[data-state-input="layoutSnapshotIds"]')).toBeNull();
    });
    it('keeps restored associated definitions scoped to their originating family', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'a', name: 'Root' }, { id: 'b', name: 'Copy', clonedFrom: 'a' }, { id: 'c', name: 'Other' }], layoutSnapshotIds: 'a', layoutSnapshotKey: 'overlay:one' };
        // ============================================================================
        // ACT
        // ============================================================================
        const document = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(input))).window.document;
        const select = document.querySelector<HTMLSelectElement>('select[data-state-input="layoutSnapshotIds"]')!;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([...select.options].map(option => option.value)).toEqual(['', 'a', 'b']);
        expect(select.dataset.stateClear).not.toContain('layoutSnapshotKey');
    });
    it('shows the originating clone family as an ordered selectable tree', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'z', name: 'Other' }, { id: 'c', name: 'Child', clonedFrom: 'b' }, { id: 'a', name: 'Root' }, { id: 'b', name: 'Branch', clonedFrom: 'a' }, { id: 'd', name: 'Alpha', clonedFrom: 'a' }], layoutSnapshotIds: 'b', definitionFixedTarget: '1' };
        const render = (context: Record<string, unknown>) => new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(context))).window.document;
        // ============================================================================
        // ACT
        // ============================================================================
        const select = render(input).querySelector<HTMLSelectElement>('select[data-state-input="layoutSnapshotIds"]')!;
        const changed = render({ ...input, layoutSnapshotIds: 'c' }).querySelector<HTMLSelectElement>('select[data-state-input="layoutSnapshotIds"]')!;
        const all = render({ ...input, definitionFixedTarget: '0', layoutSnapshotIds: '' }).querySelector<HTMLSelectElement>('select[data-state-input="layoutSnapshotIds"]')!;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([...select.options].map(option => option.value)).toEqual(['', 'a', 'd', 'b', 'c']);
        expect(select.value).toBe('b');
        expect(select.options[4].textContent).toContain('└ Child');
        expect(changed.value).toBe('c');
        expect([...changed.options].map(option => option.value)).toEqual(['', 'a', 'd', 'b', 'c']);
        expect([...all.options].map(option => option.value)).toEqual(['', 'z', 'a', 'd', 'b', 'c']);
    });
    it('includes missing-source layouts and cyclic relationships without looping', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'a', name: 'A', clonedFrom: 'b' }, { id: 'b', name: 'B', clonedFrom: 'a' }, { id: 'c', name: 'C', clonedFrom: 'missing' }], layoutSnapshotIds: 'a', definitionFixedTarget: '1' };
        // ============================================================================
        // ACT
        // ============================================================================
        const document = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(input))).window.document;
        const all = calculate({ ...input, definitionFixedTarget: '0' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([...document.querySelectorAll('select[data-state-input="layoutSnapshotIds"] option')].map(option => option.getAttribute('value'))).toEqual(['', 'a', 'b']);
        expect(all.targets.map((item: { id: string }) => item.id)).toEqual(['a', 'b', 'c']);
    });
    it('shows the initial layout and the cloned target through the live renderer', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<div id="stream"></div>', { pretendToBeVisual: true });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const oldFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = (dom.window as any)[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = definitionSystemLayout();
            const context = { layoutCatalog: [{ id: 'a', name: 'Original', readonly: true }, { id: 'b', name: 'Copy', clonedFrom: 'a' }], definitionFixedTarget: '1' };
            const draw = (target: string, busy = false) => (render as any)({ viewId: 'definition-live-selection', data: calculate({ ...context, layoutSnapshotIds: target, layoutActionBusy: busy ? '1' : '' }), layout }, () => {}, 1);
            // ============================================================================
            // ACT
            // ============================================================================
            await draw('a', true);
            const initial = dom.window.document.querySelector<HTMLSelectElement>('select[data-state-input="layoutSnapshotIds"]')!.value;
            const wasDisabled = dom.window.document.querySelector<HTMLButtonElement>('[data-stream-action="layout-open"]')!.disabled;
            await draw('b');
            const clone = dom.window.document.querySelector<HTMLSelectElement>('select[data-state-input="layoutSnapshotIds"]')!.value;
            const buttons = [...dom.window.document.querySelectorAll<HTMLButtonElement>('.definition-toolbar button')];
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(initial).toBe('a');
            expect(clone).toBe('b');
            expect(wasDisabled).toBe(true);
            expect(buttons.every(button => !button.disabled && button.dataset.actionName === 'b')).toBe(true);
            expect(buttons.some(button => button.dataset.streamAction === 'layout-chat')).toBe(true);
        } finally {
            for (const [name, value] of previous) (globalThis as any)[name] = value;
            globalThis.requestAnimationFrame = oldFrame;
            dom.window.close();
        }
    });
    it('renders both fast target switches with the matching actions', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM('<div id="stream"></div>', { pretendToBeVisual: true });
        const names = ['window', 'document', 'Node', 'DOMParser', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Element', 'SVGElement'] as const;
        const previous = new Map(names.map(name => [name, (globalThis as any)[name]]));
        const oldFrame = globalThis.requestAnimationFrame;
        for (const name of names) (globalThis as any)[name] = (dom.window as any)[name];
        globalThis.requestAnimationFrame = () => 0;
        try {
            const { render } = await import('../../chrome-extension/src/stream/clientRender');
            const layout = definitionSystemLayout();
            const inputs = { __definitionId: DEFINITION_LAYOUT_ID, layoutCatalog: [{ id: DEFINITION_LAYOUT_ID, formulaJavaScript: layout.formulaJavaScript }, { id: 'a', name: 'Original', readonly: true }, { id: 'b', name: 'Copy', clonedFrom: 'a' }], layoutSnapshots: {}, definitionFixedTarget: '1', layoutSnapshotIds: 'a' };
            const initial = { ...inputs, ...calculate(inputs) };
            const draw = async (data: any) => (render as any)({ viewId: 'definition-fast-switch', data, layout }, () => {}, 1);
            await draw(initial);
            // ============================================================================
            // ACT
            // ============================================================================
            const copy = definitionSwitchPreview(layout, initial, { layoutSnapshotIds: 'b' })!;
            await draw(copy);
            const copyTarget = dom.window.document.querySelector<HTMLButtonElement>('[data-stream-action="layout-chat"]')?.dataset.actionName;
            const original = definitionSwitchPreview(layout, copy, { layoutSnapshotIds: 'a' })!;
            await draw(original);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(copyTarget).toBe('b');
            expect(dom.window.document.querySelector('[data-stream-action="layout-chat"]')).toBeNull();
            expect(dom.window.document.querySelector<HTMLButtonElement>('[data-stream-action="layout-open"]')?.dataset.actionName).toBe('a');
        } finally {
            for (const name of names) (globalThis as any)[name] = previous.get(name);
            globalThis.requestAnimationFrame = oldFrame;
            dom.window.close();
        }
    });
    it('shows an explicit purpose selector for an editable definition', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'a', name: 'A', readonly: false, purpose: 'chooser' }], layoutSnapshotIds: 'a', layoutSnapshots: {}, definitionSection_information: '1' };
        // ============================================================================
        // ACT
        // ============================================================================
        const document = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(input))).window.document;
        const select = document.querySelector<HTMLSelectElement>('[data-stream-change-action="layout-purpose"]');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(select?.value).toBe('chooser');
        expect(select?.dataset.actionName).toBe('a');
        expect(Array.from(select!.options).map(option => option.value)).toEqual(['normal', 'chooser', 'customization-chat', 'layout-definition']);
    });
    it('lists targets and uses ordinary overlay state for selection', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'hunt', name: 'Hunting' }, { id: 'alpha', name: 'Alpha', readonly: true }], layoutSnapshots: {} };
        // ============================================================================
        // ACT
        // ============================================================================
        const data = calculate(input);
        const document = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, data)).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(definitionSystemLayout().builtinDataSources).toBeUndefined();
        const select = document.querySelector<HTMLSelectElement>('select[data-state-input="layoutSnapshotIds"]')!;
        expect([...select.options].map(option => option.value)).toEqual(['', 'alpha', 'hunt']);
        expect(select.value).toBe('');
        expect(select.dataset.stateClear).toContain('layoutSnapshotKey');
        const selected = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate({ ...input, layoutSnapshotIds: 'alpha' }))).window.document;
        expect(selected.querySelector<HTMLSelectElement>('select[data-state-input="layoutSnapshotIds"]')?.value).toBe('alpha');
        expect(document.body.textContent).toContain('Hunting');
        expect(document.querySelector('iframe')).toBeNull();
    });

    it('returns sections as regular calculated variables and displays them when self-inspecting', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = definitionSystemLayout();
        const first = calculate({ layoutCatalog: [{ ...layout, id: 'definition' }], layoutSnapshots: {}, layoutSnapshotIds: 'definition' });
        const snapshots = { definition: { data: first, variables: [{ source: 'local', name: 'sections', value: first.sections }] } };
        // ============================================================================
        // ACT
        // ============================================================================
        const second = calculate({ layoutCatalog: [{ ...layout, id: 'definition' }], layoutSnapshots: snapshots, layoutSnapshotIds: 'definition', definitionSection_variables: '1' });
        const document = new JSDOM(Mustache.render(layout.htmlTemplate, second)).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(Array.isArray(first.sections)).toBe(true);
        expect(document.querySelector('tbody')?.textContent).toContain('sections');
        expect(document.querySelector('[data-stream-action="copy"]')).not.toBeNull();
    });

    it('retains independent per-overlay filters and protects read-only layouts', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const target = { id: 'a', name: '<Test>', readonly: true, formulaJavaScript: 'return { First: 1, Second: 2 };' };
        const snapshots = { a: { variables: [{ source: 'local', name: 'First', value: 1 }, { source: 'local', name: 'Second', value: 2 }] } };
        const common = { layoutCatalog: [target], layoutSnapshots: snapshots, layoutSnapshotIds: 'a', definitionSection_variables: '1' };
        // ============================================================================
        // ACT
        // ============================================================================
        const first = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate({ ...common, definitionFilter: 'First' }))).window.document;
        const second = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate({ ...common, definitionFilter: 'Second' }))).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.querySelector('tbody')?.textContent).toContain('First');
        expect(first.querySelector('tbody')?.textContent).not.toContain('Second');
        expect(second.querySelector('tbody')?.textContent).toContain('Second');
        expect(first.querySelector('[data-stream-action="layout-delete"]')).toBeNull();
    });

    it('does not show an unrelated originating overlay after changing target', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], layoutSnapshotIds: 'b', layoutSnapshotKey: 'overlay:one', definitionSection_variables: '1',
            layoutSnapshots: { 'overlay:one': { definitionId: 'a', variables: [{ source: 'local', name: 'oldValue', value: 1 }] }, b: { definitionId: 'b', variables: [{ source: 'local', name: 'newValue', value: 2 }] } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const document = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(input))).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(document.querySelector('tbody')?.textContent).toContain('newValue');
        expect(document.querySelector('tbody')?.textContent).not.toContain('oldValue');
        expect(document.body.textContent).toContain('No associated overlay');
    });

    it('identifies a matching associated overlay and requests close only after deletion succeeds', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'a', name: 'A', readonly: false }], layoutSnapshotIds: 'a', layoutSnapshotKey: 'overlay:one', definitionSection_variables: '1',
            layoutSnapshots: { 'overlay:one': { definitionId: 'a', state: {}, variables: [] } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const document = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(input))).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(document.body.textContent).toContain('Values from the associated overlay.');
        expect(document.querySelector('[data-stream-action="layout-delete"]')?.getAttribute('data-action-close-on-success')).toBe('true');
    });

    it('renders shared source highlighting and sorts referenced roots', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'a', name: 'A', highlightedSource: { javascript: '<span class="token keyword">return</span> 1' } }], layoutSnapshotIds: 'a', definitionSection_variables: '1', definitionSection_javascript: '1', definitionSort: 'name', definitionAscending: '0',
            layoutSnapshots: { a: { referencedVariables: [{ source: 'local', name: 'Alpha', value: '1', copyValue: '1', description: '' }, { source: 'local', name: 'Zebra', value: '2', copyValue: '2', description: '' }] } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const document = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(input))).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([...document.querySelectorAll('tbody tr')].map(row => row.children[1].textContent)).toEqual(['Zebra', 'Alpha']);
        expect(document.querySelector('code .token.keyword')?.textContent).toBe('return');
        expect(document.querySelector('[data-click="set:definitionSort=name;set:definitionAscending=1"]')).not.toBeNull();
    });

    it('indicates when a recursive value cannot be copied in full', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const input = { layoutCatalog: [{ id: 'a', name: 'A' }], layoutSnapshotIds: 'a', definitionSection_variables: '1',
            layoutSnapshots: { a: { referencedVariables: [{ source: 'local', name: 'sections', value: 'bounded…', copyValue: 'bounded…', copyValueTruncated: true, description: '' }] } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const document = new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate(input))).window.document;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(document.querySelector('tbody')?.textContent).toContain('Copy is truncated.');
        expect(document.querySelector('[data-stream-action="copy"]')?.getAttribute('data-action-value')).toBe('bounded…');
    });
});

it('renders and edits a target specification safely while respecting read-only layouts', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const render = (readonly: boolean, editing = false) => new JSDOM(Mustache.render(definitionSystemLayout().htmlTemplate, calculate({
        layoutCatalog: [{ id: 'a', name: 'A', readonly, layoutSpecification: '<script>bad()</script>\nExpected layout' }],
        layoutSnapshotIds: 'a', definitionSection_specification: '1', definitionSpecEditing: editing ? '1' : '0',
    }))).window.document;
    // ============================================================================
    // ACT
    // ============================================================================
    const viewing = render(false), editing = render(false, true), readonly = render(true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(viewing.querySelector('script')).toBeNull();
    expect(viewing.body.textContent).toContain('<script>bad()</script>');
    expect(viewing.body.textContent).toContain('Edit specification');
    expect(editing.querySelector<HTMLTextAreaElement>('textarea')?.value).toContain('Expected layout');
    expect(editing.querySelector('[data-stream-action="layout-specification"]')).not.toBeNull();
    expect(readonly.body.textContent).not.toContain('Edit specification');
});

it('keeps an unedited specification out of the draft payload', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const context = { layoutCatalog: [{ id: 'a', name: 'A', layoutSpecification: 'A long specification' }], layoutSnapshotIds: 'a', definitionSection_specification: '1' };
    // ============================================================================
    // ACT
    // ============================================================================
    const viewing = calculate(context).sections.find((section: any) => section.key === 'specification').specification;
    const editing = calculate({ ...context, definitionSpecEditing: '1' }).sections.find((section: any) => section.key === 'specification').specification;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(viewing.text).toBe('A long specification');
    expect(viewing.draft).toBe('');
    expect(editing.draft).toBe('A long specification');
});
