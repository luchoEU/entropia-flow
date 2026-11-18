import { expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mountPromoteLayoutSource } from './promoteLayoutSource';

it('only mounts the source action for editable layouts in a development bundle', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<section><div class="definition-toolbar"><button data-stream-action="layout-clone" data-action-name="copy">Clone</button></div><section class="definition-section"><dl></dl></section></section>');
    const root = dom.window.document.querySelector('section') as HTMLElement;
    const trashed: string[] = [];
    const api = { layouts: { copy: { name: 'Copy', clonedFrom: 'entropiaflow.layout-conversation' }, builtin: { name: 'Built-in', readonly: true }, 'entropiaflow.layout-conversation': { name: 'Customization chat', readonly: true } }, exportLayout: async () => JSON.stringify({ schema: 2, htmlTemplate: 'copy' }), trashLayout: async (id: string) => { trashed.push(id); } };
    const output = mkdtempSync(join(tmpdir(), 'entropia-promotion-test-'));
    const oldNeutralino = (globalThis as any).Neutralino, oldOs = (globalThis as any).NL_OS;
    try {
        const build = await Bun.build({ entrypoints: [join(import.meta.dir, 'promoteLayoutSource.ts')], outdir: output, target: 'bun', define: { __ENTROPIA_DEVELOPMENT__: 'true', __ENTROPIA_CHECKOUT__: JSON.stringify('/checkout'), __ENTROPIA_NODE__: JSON.stringify('/node') } });
        expect(build.success).toBe(true);
        const development = await import(join(output, 'promoteLayoutSource.js'));
        // ============================================================================
        // ACT
        // ============================================================================
        mountPromoteLayoutSource(root, api);
        const releaseCount = root.querySelectorAll('[data-promote-source]').length;
        development.mountPromoteLayoutSource(root, api);
        development.mountPromoteLayoutSource(root, api);
        const developmentCount = root.querySelectorAll('[data-promote-source]').length;
        const ancestry = root.querySelector('.definition-section dl')!.textContent;
        let dialogs = 0;
        let saved = '', command = '', confirmation = '', finished = false;
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).Neutralino = { filesystem: { getStats: async () => ({}), readFile: async () => 'original source', writeFile: async (_path: string, value: string) => { if (!JSON.parse(value).compare) saved = value; }, remove: async () => { if (saved && command) finished = true; } }, os: { getPath: async () => '/tmp', showMessageBox: async (_title: string, message: string) => { confirmation += message; return 'YES'; }, execCommand: async (value: string) => { command = value; return { exitCode: 0, stdOut: '{"unchanged":false}' };  } } };
        (dom.window.HTMLDialogElement.prototype as any).showModal = function () { dialogs++; this.returnValue = 'next'; this.dispatchEvent(new dom.window.Event('close')); };
        root.querySelector<HTMLButtonElement>('[data-promote-source]')!.click();
        for (let i = 0; i < 30 && !finished; i++) await new Promise(resolve => setTimeout(resolve, 5));
        const automaticDialogs = dialogs;
        api.layouts.copy.clonedFrom = 'unknown';
        finished = false;
        root.querySelector<HTMLButtonElement>('[data-promote-source]')!.click();
        for (let i = 0; i < 30 && !finished; i++) await new Promise(resolve => setTimeout(resolve, 5));
        root.querySelector<HTMLElement>('[data-stream-action="layout-clone"]')!.dataset.actionName = 'builtin';
        development.mountPromoteLayoutSource(root, api);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(releaseCount).toBe(0);
        expect(developmentCount).toBe(1);
        expect(ancestry).toContain('Cloned fromCustomization chat (entropiaflow.layout-conversation)');
        expect(automaticDialogs).toBe(0);
        expect(dialogs).toBe(1);
        expect(root.querySelector('[data-promote-source]')).toBeNull();
        expect(confirmation).toContain('Customization chat');
        expect(confirmation).toContain('/checkout/win-client-app/src/conversationLayout.ts');
        expect(confirmation).toContain('Copy will be moved to trash');
        expect(trashed).toEqual(['copy', 'copy']);
        expect(JSON.parse(saved)).toMatchObject({ target: 'entropiaflow.layout-conversation', clone: { schema: 2, htmlTemplate: 'copy' } });
        expect(command).toContain('promote-layout.js');
    } finally { (globalThis as any).Neutralino = oldNeutralino; (globalThis as any).NL_OS = oldOs; dom.window.close(); rmSync(output, { recursive: true, force: true }); }
});

it('disables and re-enables promotion as the source comparison changes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const dom = new JSDOM('<section><div class="definition-toolbar"><button data-stream-action="layout-clone" data-action-name="copy"></button></div></section>');
    const root = dom.window.document.querySelector('section') as HTMLElement;
    const api = { layouts: { copy: { name: 'Copy', clonedFrom: 'entropiaflow.hunt' }, 'entropiaflow.hunt': { name: 'Hunt', readonly: true } }, exportLayout: async () => JSON.stringify({ schema: 2 }), trashLayout: async () => {} };
    const output = mkdtempSync(join(tmpdir(), 'entropia-promotion-state-'));
    const oldNeutralino = (globalThis as any).Neutralino, oldOs = (globalThis as any).NL_OS;
    let unchanged = true;
    try {
        await Bun.build({ entrypoints: [join(import.meta.dir, 'promoteLayoutSource.ts')], outdir: output, target: 'bun', define: { __ENTROPIA_DEVELOPMENT__: 'true', __ENTROPIA_CHECKOUT__: JSON.stringify('/checkout'), __ENTROPIA_NODE__: JSON.stringify('/node') } });
        const development = await import(join(output, 'promoteLayoutSource.js'));
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).Neutralino = { filesystem: { writeFile: async () => {}, remove: async () => {} }, os: { getPath: async () => '/tmp', execCommand: async () => ({ exitCode: 0, stdOut: JSON.stringify({ unchanged }) }) } };
        // ============================================================================
        // ACT
        // ============================================================================
        development.mountPromoteLayoutSource(root, api);
        await new Promise(resolve => setTimeout(resolve, 20));
        const button = root.querySelector<HTMLButtonElement>('[data-promote-source]')!;
        const initiallyDisabled = button.disabled;
        const explanation = button.title;
        unchanged = false;
        development.mountPromoteLayoutSource(root, api);
        await new Promise(resolve => setTimeout(resolve, 20));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initiallyDisabled).toBe(true);
        expect(explanation).toContain('same content');
        expect(button.disabled).toBe(false);
    } finally { (globalThis as any).Neutralino = oldNeutralino; (globalThis as any).NL_OS = oldOs; dom.window.close(); rmSync(output, { recursive: true, force: true }); }
});
