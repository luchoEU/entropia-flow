import { describe, expect, it } from 'bun:test';
import { StandaloneLayoutAgent } from './standaloneLayoutAgent';

describe('standalone layout agent', () => {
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
            applyLayoutResult: async (_id: string, changes: any) => { calls.push(changes.specification); },
            undoLayout: async () => { calls.push('undo'); },
            redoLayout: async () => { calls.push('redo'); },
        };
        const generate = async (_layout: any, _messages: any[], input: string) => input === 'Undo that please'
            ? { explanation: 'Undone', action: 'undo' as const }
            : { explanation: 'Done', changes: { specification: 'Updated' } };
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
            applyLayoutResult: async (_id: string, changes: any) => { applied.push(changes.specification); },
            undoLayout: async () => {}, redoLayout: async () => {},
        };
        const generate = async (_layout: any, _messages: any[], input: string) => input === 'First'
            ? new Promise<any>(resolve => { finishFirst = resolve; started(); })
            : { explanation: 'Second done', changes: { specification: 'Second' } };
        const agent = new StandaloneLayoutAgent('one', storage as any, generate, () => {});

        // ============================================================================
        // ACT
        // ============================================================================
        const first = agent.send('First');
        await firstStarted;
        await agent.send('Second');
        finishFirst({ explanation: 'First done', changes: { specification: 'First' } });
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
        const agent = new StandaloneLayoutAgent('one', storage as any, async () => ({ explanation: 'Done', changes: { formulaJavaScript: 'bad' } }),
            state => { states.push(state); }, async () => {}, async () => { throw new Error('Formula failed'); });

        // ============================================================================
        // ACT
        // ============================================================================
        await agent.send('Change it');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(applied).toBe(false);
        expect(states).toEqual(['updating', 'error']);
    });

});
