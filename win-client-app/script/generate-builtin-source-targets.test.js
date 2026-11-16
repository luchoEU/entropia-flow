const { expect, it } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generate } = require('./generate-builtin-source-targets');

it('discovers registered sources and excludes unregistered or editable definitions', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-targets-'));
    const put = (file, content) => { const destination = path.join(root, file); fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, content); };
    put('chrome-extension/src/stream/defaultLayouts.ts', "import craft from '../view/application/helpers/layout/crafter-blueprints.entropiaflow.layout.json';\nconst layouts = { 'entropiaflow.crafter': loadBuiltinLayout(craft), 'entropiaflow.chooser': { readonly: false } };\n");
    put('chrome-extension/src/view/application/helpers/layout/crafter-blueprints.entropiaflow.layout.json', '{"name":"Blueprint"}');
    put('chrome-extension/src/view/application/helpers/layout/unregistered.entropiaflow.layout.json', '{"name":"Unused"}');
    put('win-client-app/src/standaloneStreamStorage.ts', "import { ID, layout } from './source';\nimport { EDITABLE, editable } from './editable';\nlayouts[ID] = layout(); layouts[EDITABLE] = editable();");
    put('win-client-app/src/source.ts', "export const ID = 'entropiaflow.system'; export function layout() { return { name: 'System', readonly: true }; }");
    put('win-client-app/src/editable.ts', "export const EDITABLE = 'entropiaflow.editable'; export function editable() { return { name: 'Editable', readonly: false }; }");
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const targets = generate(root);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(targets).toEqual([{ id: 'entropiaflow.crafter', file: 'crafter-blueprints.entropiaflow.layout.json' }, { id: 'entropiaflow.system', file: 'source.ts', function: 'layout', client: true }]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

it('includes the actual Crafter and system sources in the generated map', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = path.resolve(__dirname, '../..');
    // ============================================================================
    // ACT
    // ============================================================================
    const targets = generate(root);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(targets).toContainEqual({ id: 'entropiaflow.crafter', file: 'crafter-blueprints.entropiaflow.layout.json' });
    expect(targets).toContainEqual({ id: 'entropiaflow.layout-definition', file: 'definitionLayout.ts', function: 'definitionSystemLayout', client: true });
    expect(targets.some(target => target.id === 'entropiaflow.chooser')).toBe(false);
    expect(targets).toEqual(JSON.parse(fs.readFileSync(path.join(root, 'win-client-app/src/builtinSourceTargets.json'), 'utf8')));
});
