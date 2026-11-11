import { describe, expect, it } from 'bun:test';
import { OpenAIVoiceSession } from './openaiVoiceSession';

describe('OpenAI GPT-Live voice', () => {
    it('delegates spoken edits and returns the confirmed result using the Live protocol', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = []; const sent: any[] = [];
        const session = new OpenAIVoiceSession({ kind: 'layout', apiKey: 'key', model: 'gpt-live-1', history: [], status: () => {}, cancelEdit: () => {}, record: async item => { messages.push(item.text); }, edit: async instruction => `Applied ${instruction}` });
        (session as any).channel = { readyState: 'open', send: (event: string) => sent.push(JSON.parse(event)), close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        await (session as any).handle(JSON.stringify({ type: 'session.input_transcript.delta', delta: 'Make it blue' }));
        await (session as any).handle(JSON.stringify({ type: 'session.delegation.created', delegation: { target: 'client', id: 'call' } }));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toEqual(['Make it blue']);
        expect(sent[0].type).toBe('session.thinking.append');
        expect(sent[1]).toMatchObject({ type: 'session.commentary.append', delegation_id: 'call', content: 'Applied Make it blue' });
        session.stop();
    });
    it('routes questions to read-only lookup and ignores duplicate delegations', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let edits = 0; let questions = 0; const sent: any[] = [];
        const session = new OpenAIVoiceSession({ kind: 'layout', apiKey: 'key', model: 'gpt-live-1', history: [], status: () => {}, cancelEdit: () => {}, record: async () => {}, edit: async () => { edits++; return 'edited'; }, question: async () => { questions++; return 'answer'; } });
        (session as any).channel = { readyState: 'open', send: (event: string) => sent.push(JSON.parse(event)), close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        await (session as any).handle(JSON.stringify({ type: 'session.input_transcript.delta', delta: 'How does it work?' }));
        const event = JSON.stringify({ type: 'session.delegation.created', delegation: { target: 'client', id: 'call' } });
        await (session as any).handle(event); await (session as any).handle(event);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(edits).toBe(0); expect(questions).toBe(1); expect(sent[1].content).toBe('answer');
        session.stop();
    });
    it('cancels an in-flight edit when the user resumes speaking', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let finish!: (value: string) => void; let started!: () => void; const ready = new Promise<void>(resolve => { started = resolve; }); let cancellations = 0; const sent: any[] = [];
        const session = new OpenAIVoiceSession({ kind: 'layout', apiKey: 'key', model: 'gpt-live-1', history: [], status: () => {}, cancelEdit: () => { cancellations++; }, record: async () => {}, edit: () => new Promise(resolve => { finish = resolve; started(); }) });
        (session as any).channel = { readyState: 'open', send: (event: string) => sent.push(JSON.parse(event)), close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        await (session as any).handle(JSON.stringify({ type: 'session.input_transcript.delta', delta: 'Make it blue' }));
        const work = (session as any).handle(JSON.stringify({ type: 'session.delegation.created', delegation: { target: 'client', id: 'call' } }));
        await ready;
        await (session as any).handle(JSON.stringify({ type: 'session.input_transcript.delta', delta: 'No, red' }));
        finish('Applied blue'); await work;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(cancellations).toBe(1);
        expect(sent.some(event => event.type === 'session.commentary.append')).toBe(false);
        session.stop();
    });
});
