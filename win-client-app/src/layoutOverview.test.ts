import { describe, expect, it } from 'bun:test';
import { layoutOverview } from '../../chrome-extension/src/stream/layoutOverview';

describe('generated layout overview', () => {
    it('shows current values from nested sections and CSS safely', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { name: 'My layout', description: 'Example', htmlTemplate: '{{#items}}{{name}} {{meta.count}}{{/items}} {{missing}} {{zero}}', cssTemplate: 'color: {{color}}' } as any;
        const data = { items: [{ name: '<first>', meta: { count: 0 } }, { name: 'second', meta: { count: 2 } }], zero: 0, color: 'red' };
        // ============================================================================
        // ACT
        // ============================================================================
        const html = layoutOverview(layout, data);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).toContain('&lt;first&gt;');
        expect(html).toContain('second');
        expect(html).toContain('red');
        expect(html).toContain('Unavailable');
        expect(html).toContain('0');
        expect(html).not.toContain('<h1>');
        expect(html).not.toContain('<first>');
    });

    it('updates values and distinguishes null, empty and missing data', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { name: 'Test', htmlTemplate: '{{value}} {{empty}} {{nothing}} {{missing}}' } as any;
        // ============================================================================
        // ACT
        // ============================================================================
        const first = layoutOverview(layout, { value: 0, empty: '', nothing: null });
        const second = layoutOverview(layout, { value: 42, empty: '', nothing: null });
        const unavailable = layoutOverview(layout);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first).toContain('<td>0</td>');
        expect(second).toContain('<td>42</td>');
        expect(first).toContain('<td>&quot;&quot;</td>');
        expect(first).toContain('<td>null</td>');
        expect(first).toContain('<td>Unavailable</td>');
        expect(unavailable).toContain('<td>Unavailable</td>');
    });
    it('renders client details safely and identifies missing fields', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = { description: 'Description', author: '<Author>', lastModified: 0, roles: ['hunter'], dependencies: [] } as any;
        // ============================================================================
        // ACT
        // ============================================================================
        const html = layoutOverview(layout, undefined, false, true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(html).toContain('&lt;Author&gt;');
        expect(html).toContain('hunter');
        expect(html).toContain('Dependencies');
        expect(html).toContain('<dt>Resize mode</dt><dd>Scale</dd>');
        expect(layoutOverview({ ...layout, resizeMode: 'reflow' }, undefined, false, true)).toContain('<dt>Resize mode</dt><dd>Reflow</dd>');
        expect(html).toContain('Not specified');
        expect(html).not.toContain('<Author>');
    });

});

it('shows the authored specification safely and identifies an absent specification', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = { name: 'Example', author: '', lastModified: 0, layoutSpecification: '## Purpose\n<script>unsafe()</script>' };
    // ============================================================================
    // ACT
    // ============================================================================
    const html = layoutOverview(layout, undefined, false, true);
    const empty = layoutOverview({ ...layout, layoutSpecification: undefined }, undefined, false, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(html).toContain('<summary>Specification</summary>');
    expect(html).toContain('&lt;script&gt;unsafe()&lt;/script&gt;');
    expect(html).not.toContain('<script>unsafe()');
    expect(empty).toContain('No specification yet.');
});
