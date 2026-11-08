import { describe, expect, it, mock } from 'bun:test';
import { ConversationController } from './conversationController';
import { conversationSystemLayout, CONVERSATION_LAYOUT_ID } from './conversationLayout';
import { conversationWindowData } from './editorOpen';

const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
const flush = () => new Promise(resolve => setTimeout(resolve, 10));

describe('layout conversation overlay', () => {
    it('opens an independent normal overlay with the requested target', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = conversationSystemLayout();
        // ============================================================================
        // ACT
        // ============================================================================
        const opened = conversationWindowData('hunt', 'request', 123);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(opened.layoutId).toBe(CONVERSATION_LAYOUT_ID);
        expect(opened.initialState).toEqual({ conversationTarget: 'hunt' });
        expect(opened.openRequest).toBe('request');
        expect(layout.resizeMode).toBe('reflow');
        expect(layout.htmlTemplate).toContain('flow-panel');
        expect(layout.htmlTemplate).toContain('flow-button');
    });
    it('offers editable layouts only while retaining a read-only target', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const layouts = { editable: { name: 'Editable', readonly: false }, builtin: { name: 'Built in', readonly: true } };
        const storage = { loadStream: async () => ({ layouts }), loadLayoutConversation: async () => [], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => {}, select: () => {}, openDefinition: async () => {} });
        // ============================================================================
        // ACT
        // ============================================================================
        controller.mount(root, 'builtin'); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        const picker = root.querySelector<HTMLSelectElement>('select')!;
        expect(Array.from(picker.options).map(option => option.value)).toEqual(['', 'editable']);
        expect(picker.value).toBe('');
        expect(root.querySelector<HTMLElement>('[data-conversation-readonly]')!.hidden).toBe(false);
        expect(root.querySelector<HTMLButtonElement>('[data-conversation-definition]')!.disabled).toBe(false);
        controller.dispose(); dom.window.close();
    });
    it('offers only the prompt when no layouts are editable', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const storage = { loadStream: async () => ({ layouts: { builtin: { name: 'Built in', readonly: true } } }) };
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => {}, select: () => {}, openDefinition: async () => {} });
        // ============================================================================
        // ACT
        // ============================================================================
        controller.mount(root, ''); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        const picker = root.querySelector<HTMLSelectElement>('select')!;
        expect(Array.from(picker.options).map(option => option.value)).toEqual(['']);
        expect(picker.value).toBe('');
        controller.dispose(); dom.window.close();
    });
    it('loads, sends, switches targets, and stops voice for read-only layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const layouts = { a: { name: 'Alpha', readonly: false }, b: { name: 'Beta', readonly: true }, c: { name: 'Charlie', readonly: false } };
        const storage = { loadStream: async () => ({ layouts }), loadLayoutConversation: async () => [{ role: 'assistant', text: '<safe>' }], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        const send = mock(async () => {}), select = mock(() => {}), stop = Object.assign(mock(() => {}), { settled: async () => {}, updateLayout: () => {} });
        const voice = mock(() => stop);
        const controller = new ConversationController({ storage: async () => storage as any, send, select, openDefinition: async () => {}, voice: voice as any });
        // ============================================================================
        // ACT
        // ============================================================================
        controller.mount(root, 'a'); await flush();
        const input = root.querySelector('textarea')!; input.value = 'Make it blue'; input.dispatchEvent(new dom.window.Event('input'));
        root.querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { cancelable: true })); await flush();
        root.querySelector<HTMLButtonElement>('[data-conversation-voice]')!.click();
        const picker = root.querySelector<HTMLSelectElement>('select')!; picker.value = 'c'; picker.dispatchEvent(new dom.window.Event('change')); await flush();
        controller.mount(root, 'b'); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(send).toHaveBeenCalledWith('layout-agent-message', { id: 'a', input: 'Make it blue' });
        expect(select).toHaveBeenCalledWith('c');
        expect(stop).toHaveBeenCalled();
        expect(root.querySelector<HTMLElement>('[data-conversation-form]')!.hidden).toBe(true);
        expect(root.querySelector('[data-conversation-messages]')!.textContent).toContain('<safe>');
        expect(root.querySelector('[data-conversation-messages]')!.querySelector('safe')).toBeNull();
        controller.dispose(); dom.window.close();
    });
});
