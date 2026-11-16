import { describe, expect, it } from 'bun:test';
import { customizationLayoutChoices, LayoutSelectionWriter } from './menuLayout';
import { conversationSystemLayout, CONVERSATION_LAYOUT_ID } from './conversationLayout';
import { definitionSystemLayout } from './definitionLayout';
import { conversationWindowData, definitionWindowData, readDefinitionSelection, preferOriginSelection } from './editorOpen';
import { normalizeClientSettings } from './clientSettings';

describe('customization layout settings', () => {
    it('avoids fallback reads when the originating selection is already available', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let fallbacks = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await preferOriginSelection(Promise.resolve('selected'), async () => { fallbacks++; return { value: 'other', source: 'main' }; });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ value: 'selected', source: 'origin' });
        expect(fallbacks).toBe(0);
    });
    it('starts fallback promptly on failure and races it after the bounded wait', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let fire!: () => void, release!: (value: string) => void, fallbacks = 0;
        const origin = new Promise<string | undefined>(resolve => { release = resolve; });
        const fallback = () => { fallbacks++; return new Promise<{ value: string; source: 'main' }>(() => {}); };
        const schedule = (fn: () => void) => { fire = fn; return 1 as any; };
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = preferOriginSelection(origin, fallback, schedule, () => {});
        fire(); await Promise.resolve();
        release('origin');
        const winner = await pending;
        const failed = await preferOriginSelection(Promise.reject(new Error('offline')), async () => { fallbacks++; return { value: 'saved', source: 'main' }; }, schedule, () => {});
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(winner).toEqual({ value: 'origin', source: 'origin' });
        expect(failed).toEqual({ value: 'saved', source: 'main' });
        expect(fallbacks).toBe(2);
    });
    it('uses an originating read without waiting for other reads and ignores a failed origin', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let finish!: (value: string) => void;
        const main = new Promise<string>(resolve => { finish = resolve; });
        const pending = new Promise<string | undefined>(() => {});
        const sources: string[] = [];
        // ============================================================================
        // ACT
        // ============================================================================
        const fast = await readDefinitionSelection(main, pending, source => sources.push(source), Promise.resolve('origin-selection'));
        const fallback = readDefinitionSelection(main, pending, source => sources.push(source), Promise.reject(new Error('unavailable')));
        finish('saved-selection');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fast).toBe('origin-selection');
        expect(await fallback).toBe('saved-selection');
        expect(sources).toEqual(['origin', 'main']);
    });
    it('uses the first completed authoritative Definition read and falls back on failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: (value: string) => void;
        const main = new Promise<string>(resolve => { release = resolve; });
        // ============================================================================
        // ACT
        // ============================================================================
        const sources: string[] = [];
        const fast = await readDefinitionSelection(main, Promise.resolve('custom-definition'), source => sources.push(source));
        const fallback = readDefinitionSelection(main, Promise.resolve(undefined), source => sources.push(source));
        release('saved-definition');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fast).toBe('custom-definition');
        expect(await fallback).toBe('saved-definition');
        expect(sources).toEqual(['prepared', 'main']);
        expect(await readDefinitionSelection(Promise.resolve('saved'), Promise.reject(new Error('offline')))).toBe('saved');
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
        expect(section.querySelectorAll('button')).toHaveLength(0);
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
        expect(dom.window.document.querySelector('[data-flow-drag-handle]')?.getAttribute('title')).toBe('Drag to move');
        expect(layout.cssTemplate).toContain('user-select:text');
        expect(dom.window.document.querySelector('h1,h2')).toBeNull();
        expect(dom.window.document.body.textContent).not.toContain('Starting voice sends');
        dom.window.close();
    });
});
