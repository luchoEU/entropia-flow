const { expect, it } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { promote, promotedSource, promotedTypeScript } = require('./promote-layout');

it('promotes clone content while retaining source identity and required data sources', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = JSON.stringify({ schema: 1, name: 'Built-in', author: 'Entropia Flow', lastModified: 0, builtinDataSources: ['commonVariables'], htmlTemplate: 'old' });
    const clone = { schema: 2, name: 'My copy', author: 'Private', lastModified: 123, htmlTemplate: 'new', formulaJavaScript: 'return { value: 1 };', builtinDataSources: ['layoutCatalog'], readonly: false, favoriteRoles: ['pilot'] };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = JSON.parse(promotedSource(original, clone));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toMatchObject({ name: 'Built-in', author: 'Entropia Flow', lastModified: 0, htmlTemplate: 'new', builtinDataSources: ['commonVariables', 'layoutCatalog'] });
    expect(result.favoriteRoles).toBeUndefined(); expect(result.readonly).toBeUndefined();
});

it('replaces a TypeScript built-in definition without changing surrounding code or required sources', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const original = "const shared = 'keep';\nexport function definitionSystemLayout() {\n  return { name: 'Built-in', author: 'Entropia Flow', readonly: true, purpose: 'layout-definition' as const, builtinDataSources: ['layoutCatalog' as const], htmlTemplate: shared };\n}\nconst after = 'unchanged';\n";
    const clone = { schema: 2, name: 'Copy', htmlTemplate: '<p>New</p>', formulaJavaScript: 'return { ok: true };', resizeMode: 'reflow' };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = promotedTypeScript(original, clone, 'definitionSystemLayout');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toStartWith("const shared = 'keep';\nexport function definitionSystemLayout() {");
    expect(result).toEndWith("\nconst after = 'unchanged';\n");
    expect(result).toContain("name: 'Built-in'");
    expect(result).toContain("purpose: 'layout-definition' as const");
    expect(result).toContain('htmlTemplate: "<p>New</p>"');
    expect(result).toContain('builtinDataSources: ["layoutCatalog"]');
});

it('refuses changed or invalid source before replacing the target', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'promote-source-')));
    const dir = path.join(root, 'chrome-extension/src/view/application/helpers/layout');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'received-damage.entropiaflow.layout.json');
    const original = JSON.stringify({ schema: 1, name: 'Received Damage', author: 'Entropia Flow', htmlTemplate: 'old' });
    fs.writeFileSync(file, original);
    const hash = crypto.createHash('sha256').update(original).digest('hex');
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        expect(() => promote(root, { target: 'entropiaflow.received-damage', expectedHash: 'old', clone: { schema: 2 } })).toThrow('changed');
        expect(() => promote(root, { target: 'entropiaflow.received-damage', expectedHash: hash, clone: { schema: 2, formulaJavaScript: 'return {' } })).toThrow();
        expect(() => promote(root, { target: 'entropiaflow.received-damage', expectedHash: hash, clone: { schema: 2, htmlTemplate: '{{#unclosed}}' } })).toThrow('Invalid htmlTemplate');
        expect(fs.readFileSync(file, 'utf8')).toBe(original);
        promote(root, { target: 'entropiaflow.received-damage', expectedHash: hash, clone: { schema: 2, htmlTemplate: 'updated' } });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(JSON.parse(fs.readFileSync(file, 'utf8')).htmlTemplate).toBe('updated');
        expect(fs.readdirSync(dir)).toEqual(['received-damage.entropiaflow.layout.json']);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

it('compares effective promoted content without treating formatting or clone identity as changes', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { sameContent } = require('./promote-layout');
    const source = '{ "name": "Built-in", "dependencies": ["required"], "htmlTemplate": "same" }';
    const clone = { schema: 2, name: 'Copy', htmlTemplate: 'same', dependencies: [] };
    const typescript = "function test() { return { name: 'Built-in', htmlTemplate: `same` }; }";
    // ============================================================================
    // ACT
    // ============================================================================
    const equal = sameContent(source, clone, {});
    const changed = sameContent(source, { ...clone, htmlTemplate: 'changed' }, {});
    const equalTypescript = sameContent(typescript, { schema: 2, htmlTemplate: 'same' }, { function: 'test' });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(equal).toBe(true);
    expect(changed).toBe(false);
    expect(equalTypescript).toBe(true);
});
