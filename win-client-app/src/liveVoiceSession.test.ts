import { describe, expect, it } from 'bun:test';
import { LiveVoiceSession } from './liveVoiceSession';

describe('live voice session', () => {
    it('records speech before delegating edits and sends only the actual agent response', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = []; const sent: any[] = [];
        const session = new LiveVoiceSession({ kind: 'layout', apiKey: '', history: [], status: () => {}, cancelEdit: () => {},
            record: async message => { events.push(`${message.role}:${message.text}`); },
            edit: async input => { events.push(`edit:${input}`); return 'Applied successfully'; } });
        (session as any).socket = { readyState: WebSocket.OPEN, send: (data: string) => sent.push(JSON.parse(data)), close: () => {} };

        // ============================================================================
        // ACT
        // ============================================================================
        await (session as any).handle(JSON.stringify({ serverContent: { inputTranscription: { text: 'Make it blue' } }, toolCall: { functionCalls: [{ id: 'one', name: 'edit_entity', args: { instruction: 'Make it blue' } }] } }));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['user:Make it blue', 'edit:Make it blue']);
        expect(sent[0].toolResponse.functionResponses[0].response.result).toBe('Applied successfully');
        session.stop();
    });

    it('reports an editing failure instead of claiming the change succeeded', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const session = new LiveVoiceSession({ kind: 'layout', apiKey: '', history: [], status: () => {}, cancelEdit: () => {}, record: async () => {}, edit: async () => { throw new Error('private detail'); } });
        (session as any).socket = { readyState: WebSocket.OPEN, send: (data: string) => sent.push(JSON.parse(data)), close: () => {} };

        // ============================================================================
        // ACT
        // ============================================================================
        await (session as any).handle(JSON.stringify({ toolCall: { functionCalls: [{ id: 'one', name: 'edit_entity', args: { instruction: 'Change it' } }] } }));

        // ============================================================================
        // ASSERT
        // ============================================================================
        const response = sent[0].toolResponse.functionResponses[0].response;
        expect(response.error).toContain('did not complete');
        expect(response.result).toBeUndefined();
        expect(JSON.stringify(response)).not.toContain('private detail');
        session.stop();
    });

    it('routes a layout question only to the read-only question handler', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: string[] = []; const sent: any[] = [];
        const session = new LiveVoiceSession({ kind: 'layout', apiKey: '', history: [], status: () => {}, cancelEdit: () => {}, record: async () => {}, edit: async () => { calls.push('edit'); return 'edited'; }, question: async question => { calls.push(question); return 'Current details'; } });
        (session as any).socket = { readyState: WebSocket.OPEN, send: (data: string) => sent.push(JSON.parse(data)), close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        await (session as any).handle(JSON.stringify({ toolCall: { functionCalls: [{ id: 'one', name: 'ask_layout', args: { question: 'Change the layout' } }] } }));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toEqual(['Change the layout']);
        expect(sent[0].toolResponse.functionResponses[0].response.result).toBe('Current details');
        session.stop();
    });

    it('stops playback and cancels editing on interruption', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let stopped = false; let cancelled = false;
        const session = new LiveVoiceSession({ kind: 'design system', apiKey: '', history: [], status: () => {}, record: async () => {}, edit: async () => '', cancelEdit: () => { cancelled = true; } });
        (session as any).output = [{ stop: () => { stopped = true; } }];

        // ============================================================================
        // ACT
        // ============================================================================
        await (session as any).handle(JSON.stringify({ serverContent: { interrupted: true } }));

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stopped).toBe(true);
        expect(cancelled).toBe(true);
        session.stop();
    });
    it('accepts Live setup acknowledgments in binary WebSocket frames', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const session = new LiveVoiceSession({ kind: 'layout', apiKey: '', history: [], status: () => {}, record: async () => {}, edit: async () => '', cancelEdit: () => {} });
        let calls = 0;
        (session as any).beginAudio = () => { calls++; };
        const payload = JSON.stringify({ setupComplete: {} });
        // ============================================================================
        // ACT
        // ============================================================================
        await (session as any).handle(new Blob([payload]));
        await (session as any).handle(new TextEncoder().encode(payload).buffer);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(2);
        session.stop();
    });

    it('sends changed layout metadata to an active voice session without triggering a response', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: any[] = [];
        const session = new LiveVoiceSession({ kind: 'layout', apiKey: '', history: [], status: () => {}, record: async () => {}, edit: async () => '', cancelEdit: () => {} });
        (session as any).ready = true;
        (session as any).socket = { readyState: WebSocket.OPEN, send: (data: string) => sent.push(JSON.parse(data)), close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        session.updateLayout({ name: 'Updated', description: 'New details' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent[0].clientContent.turnComplete).toBe(false);
        expect(sent[0].clientContent.turns[0].parts[0].text).toContain('Updated');
        expect(sent[0].clientContent.turns[0].parts[0].text).toContain('New details');
        session.stop();
    });

    it('discards an unsent layout update if the layout returns to its initial value', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const initial = { name: 'Original', description: 'Original description' };
        const sent: string[] = [];
        const session = new LiveVoiceSession({ kind: 'layout', apiKey: '', layout: initial, history: [], status: () => {}, record: async () => {}, edit: async () => '', cancelEdit: () => {} });
        (session as any).socket = { readyState: WebSocket.OPEN, send: (data: string) => sent.push(data), close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        session.updateLayout({ name: 'Temporary', description: 'Changed' });
        session.updateLayout(initial);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((session as any).pendingLayout).toBeUndefined();
        expect(sent).toEqual([]);
        session.stop();
    });

    it('reports unavailable microphone APIs without exposing a JavaScript exception', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const originalFetch = globalThis.fetch;
        const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
        const statuses: string[] = [];
        globalThis.fetch = (async () => ({ ok: true, json: async () => ({ name: 'token' }) })) as any;
        Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
        const session = new LiveVoiceSession({ kind: 'layout', apiKey: 'key', history: [], status: value => statuses.push(value), record: async () => {}, edit: async () => '', cancelEdit: () => {} });
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await session.start();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(statuses.at(-1)).toContain('Microphone access is unavailable');
            expect(statuses.at(-1)).not.toContain('undefined');
        } finally {
            session.stop(); globalThis.fetch = originalFetch;
            if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator); else delete (globalThis as any).navigator;
        }
    });

    it('opens a token-authenticated microphone session and releases resources on stop', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const original = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket, AudioContext: globalThis.AudioContext, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
        const sent: any[] = []; const statuses: string[] = [];
        let socket: any; let trackStopped = false; let audioClosed = false;
        class FakeSocket {
            static OPEN = 1; readyState = 1; onopen: any; onmessage: any; onerror: any; onclose: any;
            constructor(public url: string) { socket = this; }
            send(data: string) { sent.push(JSON.parse(data)); }
            close() { this.readyState = 3; }
        }
        class FakeAudio {
            sampleRate = 48000; currentTime = 0; destination = {};
            async resume() {} async close() { audioClosed = true; }
            createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
            createScriptProcessor() { return { onaudioprocess: null, connect() {}, disconnect() {} }; }
            createGain() { return { gain: { value: 1 }, connect() {} }; }
        }
        globalThis.fetch = (async () => ({ ok: true, json: async () => ({ name: 'ephemeral-token' }) })) as any;
        globalThis.WebSocket = FakeSocket as any; globalThis.AudioContext = FakeAudio as any;
        Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => { trackStopped = true; } }] }) } } });
        const session = new LiveVoiceSession({ kind: 'layout', apiKey: 'secret', model: 'gemini-3.8-live-extended-thinking', history: [], status: value => statuses.push(value), record: async () => {}, edit: async () => '', cancelEdit: () => {} });

        // ============================================================================
        // ACT
        // ============================================================================
        try {
            await session.start(); socket.onopen();
            await (session as any).handle(JSON.stringify({ setupComplete: {} }));
            (session as any).processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array([0, 1]) } });
            session.stop(); await session.settled();

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(socket.url).toContain('access_token=ephemeral-token');
            expect(socket.url).not.toContain('secret');
            expect(sent[0].setup.model).toBe('models/gemini-3.8-live-extended-thinking');
            expect(sent[1].realtimeInput.audio.mimeType).toBe('audio/pcm;rate=48000');
            expect(statuses.some(value => value.includes('microphone audio'))).toBe(true);
            expect(trackStopped).toBe(true);
            expect(audioClosed).toBe(true);
        } finally {
            globalThis.fetch = original.fetch; globalThis.WebSocket = original.WebSocket; globalThis.AudioContext = original.AudioContext;
            if (original.navigator) Object.defineProperty(globalThis, 'navigator', original.navigator); else delete (globalThis as any).navigator;
        }
    });

});
