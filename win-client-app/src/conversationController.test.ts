import { describe, expect, it, mock } from 'bun:test';
import { ConversationController } from './conversationController';
import { conversationSystemLayout, CONVERSATION_LAYOUT_ID } from './conversationLayout';
import { ConversationOpenHandshake, conversationWindowData } from './editorOpen';

const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
const flush = () => new Promise(resolve => setTimeout(resolve, 10));

describe('layout conversation overlay', () => {
    it('opens comparison for the selected editable layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const storage = { loadStream: async () => ({ layouts: { a: { name: 'Alpha' } } }), loadLayoutConversation: async () => [], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        const openDiff = mock(async (_id: string) => {});
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => {}, select: () => {}, openDefinition: async () => {}, openDiff });
        controller.mount(root, 'a'); await flush();
        // ============================================================================
        // ACT
        // ============================================================================
        const button = root.querySelector<HTMLButtonElement>('[data-conversation-diff]')!;
        button.click(); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(button.hidden).toBe(false);
        expect(openDiff).toHaveBeenCalledWith('a', expect.objectContaining({ layout: expect.objectContaining({ name: 'Alpha' }) }));
        controller.dispose(); dom.window.close();
    });

    it('does not reuse the previous target or a snapshot while history navigation is pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        let release!: () => void;
        const pending = new Promise<void>(resolve => { release = resolve; });
        const layouts = { a: { name: 'Alpha' }, b: { name: 'Beta' } };
        const storage = { loadStream: async () => ({ layouts, layoutEditing: { a: { undo: [{}], redo: [] } } }), loadLayoutConversation: async () => [], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        const openDiff = mock(async (_id: string, _snapshot?: unknown) => {});
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => pending, select: () => {}, openDefinition: async () => {}, openDiff });
        controller.mount(root, 'a'); await flush();
        // ============================================================================
        // ACT
        // ============================================================================
        root.querySelector<HTMLButtonElement>('[data-conversation-previous]')!.click();
        root.querySelector<HTMLButtonElement>('[data-conversation-diff]')!.click(); await flush();
        controller.mount(root, 'b');
        root.querySelector<HTMLButtonElement>('[data-conversation-diff]')!.click(); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(openDiff.mock.calls[0]).toEqual(['a', undefined]);
        expect(openDiff.mock.calls[1][0]).toBe('b');
        expect((openDiff.mock.calls[1][1] as any)?.layout?.name).not.toBe('Alpha');
        release(); controller.dispose(); dom.window.close();
    });

    it('navigates persistent versions and updates the position', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const history = { undo: [{}, {}], redo: [] as object[], currentMessage: 'Latest change' };
        const storage = { loadStream: async () => ({ layouts: { a: { name: 'Alpha' } }, layoutEditing: { a: history } }), loadLayoutConversation: async () => [], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        const send = mock(async () => { history.undo.pop(); history.redo.push({}); history.currentMessage = 'Earlier change'; });
        const controller = new ConversationController({ storage: async () => storage as any, send, select: () => {}, openDefinition: async () => {} });
        controller.mount(root, 'a'); await flush();
        // ============================================================================
        // ACT
        // ============================================================================
        const initial = root.querySelector('[data-conversation-version]')!.textContent;
        const initialMessage = root.querySelector('[data-conversation-change-message]')!.textContent;
        root.querySelector<HTMLButtonElement>('[data-conversation-previous]')!.click();
        await flush(); controller.mount(root, 'a'); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial).toBe('Version 3 of 3');
        expect(initialMessage).toBe('Latest change');
        expect(send).toHaveBeenCalledWith('undo-layout', { id: 'a' });
        expect(root.querySelector('[data-conversation-version]')!.textContent).toBe('Version 2 of 3');
        expect(root.querySelector('[data-conversation-change-message]')!.textContent).toBe('Earlier change');
        expect(root.querySelector<HTMLButtonElement>('[data-conversation-next]')!.disabled).toBe(false);
        controller.dispose(); dom.window.close();
    });

    it('offers a working alternative after a 503 and retries the same message', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const previousNeutralino = (globalThis as any).Neutralino, previousFetch = globalThis.fetch;
        let settings = { geminiApiKey: 'secret', geminiModel: 'gemini-3.8-flash' };
        (globalThis as any).Neutralino = { storage: { getData: async () => JSON.stringify(settings), setData: async (_key: string, value: string) => { settings = JSON.parse(value); } } };
        globalThis.fetch = (async (url: any) => String(url).includes('?pageSize=')
            ? new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.7-flash', supportedGenerationMethods: ['generateContent'] }] }))
            : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }))) as typeof fetch;
        const status = { state: 'error' as const, detail: 'Unavailable', failure: { code: 503, model: 'gemini-3.8-flash', requestId: 'failure-1' } };
        const storage = { loadStream: async () => ({ layouts: { a: { name: 'Alpha' } } }), loadLayoutConversation: async () => [{ role: 'user' as const, text: 'Make it blue' }], loadLayoutAgentStatus: async () => status };
        const send = mock(async () => {});
        const controller = new ConversationController({ storage: async () => storage as any, send, select: () => {}, openDefinition: async () => {} });
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            controller.mount(root, 'a'); await flush(); await flush();
            const button = [...root.querySelectorAll('button')].find(item => item.textContent === 'Switch to gemini-3.7-flash')!;
            button.click(); await flush();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(settings.geminiModel).toBe('gemini-3.7-flash');
            expect(send).toHaveBeenCalledWith('layout-agent-message', { id: 'a', input: 'Make it blue', retry: true, timing: expect.objectContaining({ requestId: expect.any(String), submittedAt: expect.any(Number) }) });
        } finally {
            controller.dispose(); dom.window.close(); globalThis.fetch = previousFetch; (globalThis as any).Neutralino = previousNeutralino;
        }
    });
    it('shows timed request progress in the conversation until the response arrives', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        let status: { state: string; detail?: string } = { state: 'ready' }, messages: { role: 'user' | 'assistant'; text: string }[] = [];
        const storage = { loadStream: async () => ({ layouts: { a: { name: 'Alpha' } } }), loadLayoutConversation: async () => messages, loadLayoutAgentStatus: async () => status };
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => {}, select: () => {}, openDefinition: async () => {} });
        controller.mount(root, 'a'); await flush();
        const input = root.querySelector('textarea')!; input.value = 'Change it';
        // ============================================================================
        // ACT
        // ============================================================================
        root.querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
        const initial = root.querySelector('[data-conversation-progress]')?.textContent;
        status = { state: 'updating', detail: 'request' }; controller.mount(root, 'a'); await flush();
        const started = Date.now;
        Date.now = () => started() + 65000;
        try { controller.mount(root, 'a'); await flush(); } finally { Date.now = started; }
        const elapsed = root.querySelector('[data-conversation-progress]')?.textContent;
        messages = [{ role: 'assistant', text: 'Done' }]; status = { state: 'ready' };
        controller.mount(root, 'a'); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial).toContain('0:00');
        expect(initial).toContain('Loading the layout and conversation');
        expect(elapsed).toContain('Waiting for the assistant’s response');
        expect(elapsed).toContain('1:05');
        expect(root.querySelector('[data-conversation-progress]')).toBeNull();
        expect(root.querySelector('[data-conversation-messages]')!.textContent).toContain('Done');
        expect(root.querySelector('[data-conversation-status]')).toBeNull();
        controller.dispose(); dom.window.close();
    });
    it('shows an introduction and an error in the conversation until cleared', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        let status = { state: 'error', detail: 'Request failed' };
        const storage = { loadStream: async () => ({ layouts: { a: { name: 'Alpha' } } }), loadLayoutConversation: async () => [{ role: 'user', text: 'Hello' }], loadLayoutAgentStatus: async () => status };
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => { status = { state: 'ready', detail: '' }; }, select: () => {}, openDefinition: async () => {} });
        controller.mount(root, 'a'); await flush();
        const box = root.querySelector('[data-conversation-messages]')!;
        // ============================================================================
        // ACT
        // ============================================================================
        const before = box.textContent;
        controller.mount(root, 'a'); await flush();
        const repeated = box.querySelectorAll('.conversation-message').length;
        root.querySelector<HTMLButtonElement>('[data-conversation-clear]')!.click(); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toContain('Tell me what you’d like to change');
        expect(before).toContain('Request failed');
        expect(repeated).toBe(3);
        expect(box.textContent).not.toContain('Request failed');
        expect(box.textContent).toContain('Tell me what you’d like to change');
        controller.dispose(); dom.window.close();
    });
    it('sends on Enter and leaves Shift+Enter and composition to the input', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const storage = { loadStream: async () => ({ layouts: { a: { name: 'Alpha' } } }), loadLayoutConversation: async () => [], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        const send = mock(async () => {});
        const controller = new ConversationController({ storage: async () => storage as any, send, select: () => {}, openDefinition: async () => {} });
        controller.mount(root, 'a'); await flush();
        const input = root.querySelector('textarea')!;
        input.value = 'First line\nSecond line';
        const shiftEnter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
        const composingEnter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
        const enter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        // ============================================================================
        // ACT
        // ============================================================================
        input.dispatchEvent(shiftEnter);
        input.dispatchEvent(composingEnter);
        const callsBeforeEnter = send.mock.calls.length;
        input.dispatchEvent(enter); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(shiftEnter.defaultPrevented).toBe(false);
        expect(composingEnter.defaultPrevented).toBe(false);
        expect(callsBeforeEnter).toBe(0);
        expect(enter.defaultPrevented).toBe(true);
        expect(send).toHaveBeenCalledWith('layout-agent-message', { id: 'a', input: 'First line\nSecond line', timing: expect.objectContaining({ requestId: expect.any(String), submittedAt: expect.any(Number) }) });
        expect(input.value).toBe('');
        controller.dispose(); dom.window.close();
    });
    it('opens an independent normal overlay with the requested target', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const layout = conversationSystemLayout();
        // ============================================================================
        // ACT
        // ============================================================================
        const opened = conversationWindowData('hunt', 'request', 123, CONVERSATION_LAYOUT_ID);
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
    it('keeps an initialized target visible and reports readiness without a matching stream snapshot', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const results: string[] = [];
        const handshake = new ConversationOpenHandshake('a', error => results.push(error ?? 'ready'));
        const ready = mock((id: string, error?: string) => { if (error) handshake.fail(error); else handshake.ready(id); });
        const storage = { loadStream: async () => { await gate; return { layouts: { a: { name: 'Alpha' } } }; }, loadLayoutConversation: async () => [], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => {}, select: async () => {}, openDefinition: async () => {}, ready } as any);
        // ============================================================================
        // ACT
        // ============================================================================
        controller.setInitialTarget('a');
        controller.mount(root, '');
        expect(controller.confirmInitialTarget('a')).toBe(true);
        handshake.saved();
        await flush();
        const readyBeforeLoad = ready.mock.calls.length;
        const resultBeforeLoad = [...results];
        release(); await flush();
        controller.mount(root, ''); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readyBeforeLoad).toBe(0);
        expect(resultBeforeLoad).toEqual([]);
        expect(results).toEqual(['ready']);
        expect(ready).toHaveBeenCalledWith('a', undefined);
        expect(root.querySelector<HTMLSelectElement>('select')!.value).toBe('a');
        expect(root.querySelector<HTMLElement>('[data-conversation-form]')!.hidden).toBe(false);
        controller.dispose(); dom.window.close();
    });
    it('does not report a conversation ready after its view has disappeared', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const ready = mock(() => {});
        const storage = { loadStream: async () => { await gate; return { layouts: { a: { name: 'Alpha' } } }; }, loadLayoutConversation: async () => [], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => {}, select: async () => {}, openDefinition: async () => {}, ready } as any);
        controller.setInitialTarget('a'); controller.mount(root, '');
        // ============================================================================
        // ACT
        // ============================================================================
        root.remove(); release(); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ready).not.toHaveBeenCalled();
        controller.dispose(); dom.window.close();
    });
    it('reports a missing initial target without claiming the conversation is ready', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const ready = mock(() => {});
        const storage = { loadStream: async () => ({ layouts: {} }) };
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => {}, select: async () => {}, openDefinition: async () => {}, ready } as any);
        // ============================================================================
        // ACT
        // ============================================================================
        controller.setInitialTarget('missing'); controller.mount(root, ''); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ready).toHaveBeenCalledWith('missing', 'This layout is no longer available.');
        expect(root.querySelector<HTMLElement>('[data-conversation-form]')!.hidden).toBe(true);
        controller.dispose(); dom.window.close();
    });
    it('reproduces a stale overlay refresh arriving after a local selection', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const storage = { loadStream: async () => ({ layouts: { a: { name: 'Alpha' } } }), loadLayoutConversation: async () => [], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        let confirm!: () => void;
        const pending = new Promise<void>(resolve => { confirm = resolve; });
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => {}, select: () => pending, openDefinition: async () => {} });
        controller.mount(root, ''); await flush();
        const picker = root.querySelector<HTMLSelectElement>('select')!;
        // ============================================================================
        // ACT
        // ============================================================================
        picker.value = 'a'; picker.dispatchEvent(new dom.window.Event('change')); await flush();
        controller.mount(root, ''); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(picker.value).toBe('a');
        expect(root.querySelector<HTMLElement>('[data-conversation-form]')!.hidden).toBe(false);
        confirm(); await flush(); controller.mount(root, ''); await flush();
        expect(picker.value).toBe('a');
        controller.mount(root, 'a'); await flush();
        expect(picker.value).toBe('a');
        controller.dispose(); dom.window.close();
    });
    it('keeps the latest selection across delayed confirmations and reports save failures', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const dom = new JSDOM(conversationSystemLayout().htmlTemplate);
        const root = dom.window.document.querySelector('[data-layout-conversation]') as HTMLElement;
        const storage = { loadStream: async () => ({ layouts: { a: { name: 'Alpha' }, b: { name: 'Beta' } } }), loadLayoutConversation: async () => [], loadLayoutAgentStatus: async () => ({ state: 'ready' }) };
        let complete!: () => void;
        let attempts = 0;
        const select = mock((id: string) => id === 'a' ? new Promise<void>(resolve => { complete = resolve; }) : ++attempts === 1 ? Promise.reject(new Error('Disk full')) : Promise.resolve());
        const controller = new ConversationController({ storage: async () => storage as any, send: async () => {}, select, openDefinition: async () => {} });
        controller.mount(root, ''); await flush();
        const picker = root.querySelector<HTMLSelectElement>('select')!;
        // ============================================================================
        // ACT
        // ============================================================================
        picker.value = 'a'; picker.dispatchEvent(new dom.window.Event('change')); await flush();
        picker.value = 'b'; picker.dispatchEvent(new dom.window.Event('change')); await flush();
        controller.mount(root, '');
        complete(); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(select.mock.calls.map(call => call[0])).toEqual(['a', 'b']);
        expect(root.querySelector('[data-conversation-messages]')!.textContent).toContain('Disk full');
        expect(picker.value).toBe('');
        expect(root.querySelector<HTMLElement>('[data-conversation-form]')!.hidden).toBe(false);
        picker.value = 'b'; picker.dispatchEvent(new dom.window.Event('change')); await flush();
        expect(picker.value).toBe('b');
        expect(root.querySelector('[data-conversation-messages]')!.textContent).not.toContain('Disk full');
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
        controller.mount(root, 'c'); controller.mount(root, 'b'); await flush();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(send).toHaveBeenCalledWith('layout-agent-message', { id: 'a', input: 'Make it blue', timing: expect.objectContaining({ requestId: expect.any(String), submittedAt: expect.any(Number) }) });
        expect(select).toHaveBeenCalledWith('c');
        expect(stop).toHaveBeenCalled();
        expect(root.querySelector<HTMLElement>('[data-conversation-form]')!.hidden).toBe(true);
        expect(root.querySelector('[data-conversation-messages]')!.textContent).toContain('<safe>');
        expect(root.querySelector('[data-conversation-messages]')!.querySelector('safe')).toBeNull();
        controller.dispose(); dom.window.close();
    });
});
