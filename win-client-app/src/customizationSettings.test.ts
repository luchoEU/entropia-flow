import { describe, expect, it } from 'bun:test';
import { chooserSettingsChoices, customizationLayoutChoices, LayoutSelectionWriter } from './menuLayout';
import { conversationSystemLayout, CONVERSATION_LAYOUT_ID } from './conversationLayout';
import { definitionSystemLayout } from './definitionLayout';
import { conversationWindowData, definitionWindowData } from './editorOpen';
import { normalizeClientSettings } from './clientSettings';

describe('customization layout settings', () => {
    it('chooses the first available matching layout when a selection is missing', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layouts = { first: { name: 'First', builtinDataSources: ['layoutChooser'] }, second: { name: 'Second', builtinDataSources: ['layoutChooser'] }, ordinary: { name: 'Ordinary' } };
        // ============================================================================
        // ACT
        // ============================================================================
        const empty = chooserSettingsChoices(layouts, '');
        const missing = chooserSettingsChoices(layouts, 'deleted');
        const retained = chooserSettingsChoices(layouts, 'second');
        const unavailable = chooserSettingsChoices({ ordinary: layouts.ordinary }, 'deleted');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(empty.selected).toBe('first');
        expect(missing).toMatchObject({ selected: 'first', unavailable: true });
        expect(retained.selected).toBe('second');
        expect(unavailable.selected).toBe('');
    });
    it('lists compatible copies and chooses the built-in fallback independently', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const chat = conversationSystemLayout(), definition = definitionSystemLayout();
        const layouts = { [CONVERSATION_LAYOUT_ID]: chat, 'entropiaflow.layout-definition': definition, copy: { ...chat, name: 'My chat', author: 'Me' }, other: { name: 'Other' } };
        // ============================================================================
        // ACT
        // ============================================================================
        const selected = customizationLayoutChoices(layouts, 'copy', 'chat');
        const fallback = customizationLayoutChoices(layouts, 'missing', 'definition');
        const settings = normalizeClientSettings({ conversationLayoutId: 'copy', definitionLayoutId: 'def-copy' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected.selected).toBe('copy');
        expect(selected.options.map(option => option.label)).toContain('My chat - Me');
        expect(selected.options.map(option => option.id)).not.toContain('other');
        expect(fallback).toMatchObject({ selected: 'entropiaflow.layout-definition', unavailable: true });
        expect(settings.conversationLayoutId).toBe('copy'); expect(settings.definitionLayoutId).toBe('def-copy');
        expect(conversationWindowData('target', undefined, undefined, 'copy').layoutId).toBe('copy');
        expect(definitionWindowData('target', undefined, undefined, undefined, 'def-copy').layoutId).toBe('def-copy');
    });
    it('does not let an automatic save overwrite a newer manual selection', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void;
        let started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const reading = new Promise<void>(resolve => { started = resolve; });
        let settings = { chooserLayoutId: '', conversationLayoutId: 'chat' };
        let reads = 0;
        const writer = new LayoutSelectionWriter(async () => { if (++reads === 1) { started(); await gate; } return { ...settings }; }, async value => { settings = value; });
        // ============================================================================
        // ACT
        // ============================================================================
        const automatic = writer.save('chooserLayoutId', 'automatic');
        await reading;
        const manual = writer.save('chooserLayoutId', 'manual');
        release(); await Promise.all([automatic, manual]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(settings).toEqual({ chooserLayoutId: 'manual', conversationLayoutId: 'chat' });
    });
    it('cancels a pending automatic selection when no matching layout remains', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, started!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const reading = new Promise<void>(resolve => { started = resolve; });
        let writes = 0;
        const writer = new LayoutSelectionWriter(async () => { started(); await gate; return { chooserLayoutId: '' }; }, async () => { writes++; });
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = writer.save('chooserLayoutId', 'removed');
        await reading;
        writer.cancel('chooserLayoutId');
        release(); await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(writes).toBe(0);
    });
    it('groups the three independently labelled layout selectors in one settings section', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const html = require('node:fs').readFileSync(require('node:path').join(import.meta.dir, '../resources/settings.html'), 'utf8');
        const dom = new JSDOM(html);
        // ============================================================================
        // ACT
        // ============================================================================
        const section = dom.window.document.querySelector('section[aria-labelledby="layoutSettingsTitle"]');
        const selectors = [...section.querySelectorAll('select')].map((select: HTMLSelectElement) => select.id);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selectors).toEqual(['chooserLayout', 'conversationLayout', 'definitionLayout']);
        for (const id of selectors) expect(section.querySelector(`label[for="${id}"]`)).not.toBeNull();
        expect(section.querySelectorAll('[role="status"]')).toHaveLength(3);
        dom.window.close();
    });
    it('presents the selector inline without a heading or idle paragraph', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = conversationSystemLayout();
        const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
        const dom = new JSDOM(layout.htmlTemplate);
        // ============================================================================
        // ACT
        // ============================================================================
        const label = dom.window.document.querySelector('label.conversation-selector');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layout.name).toBe('Customization chat');
        expect(label?.querySelector('select')).not.toBeNull();
        expect(layout.cssTemplate).toContain('.conversation-selector{display:flex;');
        expect(dom.window.document.querySelector('h1,h2')).toBeNull();
        expect(dom.window.document.body.textContent).not.toContain('Starting voice sends');
        dom.window.close();
    });
});
