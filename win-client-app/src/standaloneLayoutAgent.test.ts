import { describe, expect, it } from 'bun:test';
import { StandaloneLayoutAgent } from './standaloneLayoutAgent';
import { buildStandaloneLayoutPrompt } from './standaloneLayoutPrompt';

describe('standalone layout agent', () => {
    it('asks the model to correct misplaced change fields and applies the corrected edit once', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let messages: any[] = []; const contexts: any[] = [], applied: any[] = [];
        const malformed = { explanation: 'Done', changes: { changeMessage: 'Update text', edits: [{ field: 'htmlTemplate', oldText: 'old', newText: 'new' }] } };
        const storage = { loadLayoutConversation: async () => messages, saveLayoutConversation: async (_id: string, value: any[]) => { messages = value; }, loadStream: async () => ({ layouts: { one: { name: 'One', htmlTemplate: 'old' } } }), applyLayoutResult: async (...args: any[]) => { applied.push(args); } };
        const agent = new StandaloneLayoutAgent('one', storage as any, async (_layout, context) => { contexts.push(context); return contexts.length === 1 ? malformed as any : { explanation: 'Done', changeMessage: 'Update text', edits: [{ field: 'htmlTemplate', oldText: 'old', newText: 'new' }] }; }, () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Update text');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(contexts).toHaveLength(2);
        expect(contexts[1].some((item: any) => item.text === JSON.stringify(malformed))).toBe(true);
        expect(contexts[1].at(-1).text).toContain('top level');
        expect(applied).toHaveLength(1);
        expect(applied[0][1]).toEqual({ htmlTemplate: 'new' });
        expect(messages.map(item => item.role)).toEqual(['user', 'assistant']);
    });
    it('stops after one unsuccessful format correction without applying a change', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let calls = 0, applied = 0; const states: string[] = [];
        const storage = { loadLayoutConversation: async () => [], saveLayoutConversation: async () => {}, loadStream: async () => ({ layouts: { one: { name: 'One' } } }), applyLayoutResult: async () => { applied++; } };
        const agent = new StandaloneLayoutAgent('one', storage as any, async () => { calls++; return { explanation: 'Done', changes: { description: 'Updated' } }; }, state => { states.push(state); });
        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Update it');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(2);
        expect(applied).toBe(0);
        expect(states.at(-1)).toBe('error');
    });
    it('retries an unfulfilled edit and applies ordered targeted replacements once', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let messages: any[] = [], calls = 0; const applied: any[] = [], contexts: any[] = [];
        const layout = { name: 'One', formulaJavaScript: 'return { old: 1 };', htmlTemplate: '{{old}}' };
        const storage = { loadLayoutConversation: async () => messages, saveLayoutConversation: async (_id: string, value: any[]) => { messages = value; }, loadStream: async () => ({ layouts: { one: layout } }), applyLayoutResult: async (...args: any[]) => { applied.push(args); } };
        const agent = new StandaloneLayoutAgent('one', storage as any, async (_layout, context) => { contexts.push(context); return ++calls === 1 ? { explanation: 'Could not edit.', unfulfilledEdit: true } : { explanation: 'Updated.', changeMessage: 'Rename value', edits: [{ field: 'formulaJavaScript', oldText: 'old', newText: 'value' }, { field: 'htmlTemplate', oldText: 'old', newText: 'value' }] }; }, () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Rename old to value');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(2);
        expect(contexts[1].map((item: any) => item.text)).toContain('Could not edit.');
        expect(applied).toHaveLength(1);
        expect(applied[0][1]).toEqual({ formulaJavaScript: 'return { value: 1 };', htmlTemplate: '{{value}}' });
        expect(applied[0][3]).toBe('Rename value');
        expect(messages.map(item => item.role)).toEqual(['user', 'assistant']);
    });
    it('rejects ambiguous targeted replacements without saving', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let applied = false; const states: string[] = [];
        const storage = { loadLayoutConversation: async () => [], saveLayoutConversation: async () => {}, loadStream: async () => ({ layouts: { one: { name: 'One', htmlTemplate: 'same same' } } }), applyLayoutResult: async () => { applied = true; } };
        const agent = new StandaloneLayoutAgent('one', storage as any, async () => ({ explanation: 'Done', changeMessage: 'Change text', edits: [{ field: 'htmlTemplate', oldText: 'same', newText: 'new' }] }), state => { states.push(state); });
        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Change text');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(applied).toBe(false);
        expect(states.at(-1)).toBe('error');
    });
    it('records correlated processing stages and action for an edit', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let messages: any[] = [];
        let modelRequestId = '';
        const timing = { requestId: 'request-1', submittedAt: 1, receivedAt: 2, retry: false, stages: {} as Record<string, number>, action: undefined as string | undefined, outcome: undefined as string | undefined };
        const storage = { loadLayoutConversation: async () => messages, saveLayoutConversation: async (_id: string, value: any[]) => { messages = value; }, loadStream: async () => ({ layouts: { one: { name: 'One' } } }), applyLayoutResult: async () => {} };
        const agent = new StandaloneLayoutAgent('one', storage as any, async (_layout, _history, _input, _signal, _id, requestId) => { modelRequestId = requestId ?? ''; return { explanation: 'Done', changeMessage: 'Updated layout', changes: { description: 'Updated' } }; }, () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Change it', false, timing);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(modelRequestId).toBe('request-1');
        expect(timing.action).toBe('change');
        expect(timing.outcome).toBe('completed');
        expect(Object.keys(timing.stages)).toEqual(['queue', 'conversation persistence', 'layout loading', 'request', 'layout validation', 'action queue', 'layout persistence', 'response persistence', 'layout refresh']);
        expect(Object.values(timing.stages).every(value => value >= 0)).toBe(true);
    });
    it('retries the saved user message without duplicating it or applying twice', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let conversation: any[] = [{ role: 'user', text: 'Change it' }];
        let applied = 0;
        const storage = { loadLayoutConversation: async () => conversation, saveLayoutConversation: async (_id: string, value: any[]) => { conversation = value; }, loadStream: async () => ({ layouts: { one: { name: 'One' } } }), applyLayoutResult: async () => { applied++; } };
        const agent = new StandaloneLayoutAgent('one', storage as any, async () => ({ explanation: 'Done', changeMessage: 'Updated layout', changes: { description: 'Updated' } }), () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Change it', true);
        await agent.send('Change it', true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(conversation.map(message => message.text)).toEqual(['Change it', 'Done']);
        expect(applied).toBe(1);
    });
    it('reports only the stages performed for a layout change', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let conversation: any[] = [];
        const events: string[] = [];
        const storage = { loadLayoutConversation: async () => conversation, saveLayoutConversation: async (_id: string, value: any[]) => { conversation = value; }, loadStream: async () => ({ layouts: { one: { name: 'One' } } }), applyLayoutResult: async () => {} };
        const agent = new StandaloneLayoutAgent('one', storage as any, async () => ({ explanation: 'Done', changeMessage: 'Updated layout', changes: { description: 'New' } }), (state, detail) => events.push(detail ?? state));
        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Change the layout');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['loading', 'request', 'validation', 'saving', 'ready']);
    });
    it('provides the editable information and default resize mode to the model', () => {
        // ARRANGE
        const layout = { name: 'Example', author: 'Author', lastModified: 1, description: 'Goal', roles: ['hunter'], dependencies: ['inventoryChanges'] };
        // ACT
        const prompt = buildStandaloneLayoutPrompt(layout, '');
        // ASSERT
        for (const field of ['description', 'author', 'roles', 'dependencies', 'resizeMode']) expect(prompt).toContain(field);
        expect(prompt).toContain('"resizeMode":"scale"');
        expect(prompt).toContain('"reflow"');
    });
    it('applies one completed result and routes conversational undo to history', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: string[] = [];
        let conversation: any[] = [];
        const storage = {
            loadLayoutConversation: async () => conversation,
            saveLayoutConversation: async (_id: string, messages: any[]) => { conversation = messages; },
            loadStream: async () => ({ layouts: { one: { name: 'One' } } }),
            applyLayoutResult: async (_id: string, changes: any) => { calls.push(changes.description); },
            undoLayout: async () => { calls.push('undo'); },
            redoLayout: async () => { calls.push('redo'); },
        };
        const generate = async (_layout: any, _messages: any[], input: string) => input === 'Undo that please'
            ? { explanation: 'Undone', action: 'undo' as const }
            : { explanation: 'Done', changeMessage: 'Updated layout', changes: { description: 'Updated' } };
        const agent = new StandaloneLayoutAgent('one', storage as any, generate, () => {});

        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Make a layout');
        await agent.send('Undo that please');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toEqual(['Updated', 'undo']);
        expect(conversation.map(message => message.text)).toEqual(['Make a layout', 'Done', 'Undo that please', 'Undone.']);
    });

    it('discards unfinished work when a new direction arrives', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let conversation: any[] = [];
        let finishFirst!: (value: any) => void;
        let started!: () => void;
        const firstStarted = new Promise<void>(resolve => { started = resolve; });
        const applied: string[] = [];
        const storage = {
            loadLayoutConversation: async () => conversation,
            saveLayoutConversation: async (_id: string, messages: any[]) => { conversation = structuredClone(messages); },
            loadStream: async () => ({ layouts: { one: { name: 'One' } } }),
            applyLayoutResult: async (_id: string, changes: any) => { applied.push(changes.description); },
            undoLayout: async () => {}, redoLayout: async () => {},
        };
        const generate = async (_layout: any, _messages: any[], input: string) => input === 'First'
            ? new Promise<any>(resolve => { finishFirst = resolve; started(); })
            : { explanation: 'Second done', changeMessage: 'Updated layout', changes: { description: 'Second' } };
        const agent = new StandaloneLayoutAgent('one', storage as any, generate, () => {});

        // ============================================================================
        // ACT
        // ============================================================================
        const first = agent.send('First');
        await firstStarted;
        await agent.send('Second');
        finishFirst({ explanation: 'First done', changes: { description: 'First' } });
        await first;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(applied).toEqual(['Second']);
        expect(conversation.map(message => message.text)).toContain('Previous work stopped.');
        expect(conversation.map(message => message.text)).not.toContain('First done');
    });

    it('reports failed validation and retains the previous result', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let applied = false;
        const states: string[] = [];
        const storage = { loadLayoutConversation: async () => [], saveLayoutConversation: async () => {},
            loadStream: async () => ({ layouts: { one: { name: 'One' } } }),
            applyLayoutResult: async () => { applied = true; }, undoLayout: async () => {}, redoLayout: async () => {} };
        const agent = new StandaloneLayoutAgent('one', storage as any, async () => ({ explanation: 'Done', changeMessage: 'Updated layout', changes: { formulaJavaScript: 'bad' } }),
            state => { states.push(state); }, async () => {}, async () => { throw new Error('Formula failed'); });

        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Change it');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(applied).toBe(false);
        expect(states).toEqual(['updating', 'updating', 'updating', 'error']);
    });

});

it('applies a specification-only request to an existing custom layout', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const layout = { name: 'Imported layout', htmlTemplate: '<p>{{total}}</p>', cssTemplate: 'p { color: red }', formulaJavaScript: 'return { total: 2 };' };
    const applied: any[] = [], conversation: any[] = [];
    const storage = { loadLayoutConversation: async () => conversation, saveLayoutConversation: async () => {}, loadStream: async () => ({ layouts: { custom: layout } }), applyLayoutResult: async (...args: any[]) => { applied.push(args); } };
    const agent = new StandaloneLayoutAgent('custom', storage as any, async current => ({ explanation: current.name, changeMessage: 'Document layout', changes: { layoutSpecification: '## Purpose\nShow the total.' } }), () => {});
    // ============================================================================
    // ACT
    // ============================================================================
    await agent.send('Write a specification for this imported layout');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(applied).toHaveLength(1);
    expect(applied[0][1]).toEqual({ layoutSpecification: '## Purpose\nShow the total.' });
    expect(applied[0][4]).toBe(layout);
    expect(layout.htmlTemplate).toBe('<p>{{total}}</p>');
    expect(layout.cssTemplate).toBe('p { color: red }');
    expect(layout.formulaJavaScript).toBe('return { total: 2 };');
});
