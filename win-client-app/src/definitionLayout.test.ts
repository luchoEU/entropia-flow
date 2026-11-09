import { describe, expect, it } from 'bun:test';
import { JSDOM } from '../../chrome-extension/node_modules/jsdom';
import Mustache from '../../chrome-extension/node_modules/mustache';
import { executeLayoutJavaScript } from '../../chrome-extension/src/background/client/formulaJavaScript';
import { definitionSystemLayout } from './definitionLayout';

function calculate(context: Record<string, unknown>) {
    return Object.fromEntries(executeLayoutJavaScript(definitionSystemLayout().formulaJavaScript, context).map(item => [item.name, item.value])) as any;
}

describe('Layout Definition', () => {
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
