import { describe, expect, it } from 'bun:test';
import { OpenAIVoiceSession } from './openaiVoiceSession';

describe('OpenAI realtime voice', () => {
    it('records conversation and returns the real editing result to the voice model', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = []; const sent: any[] = [];
        const session = new OpenAIVoiceSession({ kind: 'layout', apiKey: 'key', model: 'gpt-realtime-2', history: [], status: () => {}, cancelEdit: () => {}, record: async item => { messages.push(item.text); }, edit: async instruction => `Applied ${instruction}` });
        (session as any).channel = { readyState: 'open', send: (event: string) => sent.push(JSON.parse(event)), close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        await (session as any).handle(JSON.stringify({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'Change it' }));
        await (session as any).handle(JSON.stringify({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', name: 'edit_entity', call_id: 'call', arguments: '{"instruction":"blue"}' }] } }));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toEqual(['Change it']);
        expect(JSON.parse(sent[0].item.output)).toEqual({ result: 'Applied blue' });
        expect(sent[1].type).toBe('response.create');
        session.stop();
    });
    it('suppresses tool results after interruption', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let finish!: (value: string) => void; const sent: any[] = [];
        const session = new OpenAIVoiceSession({ kind: 'layout', apiKey: 'key', model: 'gpt-realtime-2', history: [], status: () => {}, cancelEdit: () => {}, record: async () => {}, edit: () => new Promise(resolve => { finish = resolve; }) });
        (session as any).channel = { readyState: 'open', send: (event: string) => sent.push(event), close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = (session as any).handle(JSON.stringify({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', name: 'edit_entity', call_id: 'call', arguments: '{"instruction":"blue"}' }] } }));
        await Promise.resolve();
        await (session as any).handle(JSON.stringify({ type: 'input_audio_buffer.speech_started' }));
        finish('Applied'); await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent).toEqual([]);
        session.stop();
    });
});
