import { describe, expect, it } from 'bun:test';
import { VoiceRecording } from './voiceRecording';

describe('voice diagnostic capture', () => {
    it('writes playable PCM audio with the recognized text and releases the capture', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const saved: { audio: ArrayBuffer; metadata: any }[] = [];
        let process!: (event: any) => void, disconnected = 0;
        const node = { connect: () => {}, disconnect: () => { disconnected++; } };
        const processor = { ...node, set onaudioprocess(value: any) { process = value; } };
        const context = { sampleRate: 8000, createMediaStreamSource: () => node, createScriptProcessor: () => processor, createGain: () => ({ ...node, gain: { value: 1 } }), destination: {}, resume: async () => {} } as unknown as AudioContext;
        const recorder = new VoiceRecording(async (audio, metadata) => { saved.push({ audio, metadata }); }, () => { throw new Error('capture failed'); }, context);
        // ============================================================================
        // ACT
        // ============================================================================
        recorder.start({} as MediaStream);
        process({ inputBuffer: { getChannelData: () => new Float32Array([0.5, -0.5]) } });
        recorder.flush('Are you there?'); await recorder.settled(); recorder.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved).toHaveLength(1);
        expect(saved[0].metadata).toMatchObject({ text: 'Are you there?', sampleRate: 8000, truncated: false });
        expect(new TextDecoder().decode(saved[0].audio.slice(0, 4))).toBe('RIFF');
        expect(new DataView(saved[0].audio).getUint32(40, true)).toBe(4);
        expect(disconnected).toBe(3);
    });
});

it('keeps only three paired recordings and clears them with the conversation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { saveVoiceRecording, clearConversationDebug } = await import('./layoutDebug');
    const host = globalThis as any, previous = host.Neutralino, previousOs = host.NL_OS;
    const files = new Map<string, string | ArrayBuffer>(), storage = new Map<string, string>();
    host.NL_OS = 'Darwin';
    host.Neutralino = { os: { getPath: async () => '/voice-test' }, storage: {
        getData: async (key: string) => storage.get(key), setData: async (key: string, value: string) => { storage.set(key, value); },
    }, filesystem: {
        createDirectory: async () => {}, getStats: async () => ({ isDirectory: true }),
        readDirectory: async (dir: string) => [...files.keys()].filter(path => path.slice(0, path.lastIndexOf('/')) === dir).map(path => ({ entry: path.split('/').pop(), type: 'FILE' })),
        writeBinaryFile: async (path: string, data: ArrayBuffer) => { files.set(path, data); }, writeFile: async (path: string, text: string) => { files.set(path, text); },
        readFile: async (path: string) => files.get(path), remove: async (path: string) => { files.delete(path); },
    } };
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        for (let i = 0; i < 4; i++) await saveVoiceRecording('target', 'session', i % 2 ? 'openai' : 'gemini', new ArrayBuffer(44), { text: `utterance ${i}`, start: i, end: 1000 + i, sampleRate: 8000, truncated: false, association: 'approximate' });
        const before = [...files.entries()];
        await clearConversationDebug('target');
        await saveVoiceRecording('target', 'session', 'openai', new ArrayBuffer(44), { text: 'late', start: 1, end: Date.now() + 1000, sampleRate: 8000, truncated: false, association: 'approximate' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before.filter(([name]) => name.endsWith('.wav'))).toHaveLength(3);
        const records = before.filter(([name]) => name.endsWith('.json')).map(([, value]) => JSON.parse(value as string));
        expect(records.map(record => record.text).sort()).toEqual(['utterance 1', 'utterance 2', 'utterance 3']);
        expect(records.map(record => record.provider)).toContain('gemini');
        expect(records.map(record => record.provider)).toContain('openai');
        expect(files.size).toBe(0);
    } finally { host.Neutralino = previous; host.NL_OS = previousOs; }
});

it('records user transcripts from both voice providers', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { OpenAIVoiceSession } = await import('./openaiVoiceSession');
    const { LiveVoiceSession } = await import('./liveVoiceSession');
    const flushed: string[] = [];
    const recording = { flush: (text: string) => flushed.push(text), stop: () => {}, settled: async () => {} } as unknown as VoiceRecording;
    const common = { kind: 'layout' as const, apiKey: '', history: [], record: async () => {}, edit: async () => '', cancelEdit: () => {}, status: () => {}, recording };
    const openai = new OpenAIVoiceSession({ ...common, model: 'gpt-live-1' });
    const google = new LiveVoiceSession(common);
    // ============================================================================
    // ACT
    // ============================================================================
    await (openai as any).handle(JSON.stringify({ type: 'session.input_transcript.delta', delta: 'Are you there?' }));
    openai.stop();
    await (google as any).handle(JSON.stringify({ serverContent: { inputTranscription: { text: 'Can you hear me?', finished: true } } }));
    google.stop();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(flushed).toEqual(['Are you there?', 'Can you hear me?']);
});

it('reports diagnostic write failures without throwing into the voice session', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let process!: (event: any) => void, failures = 0;
    const node = { connect: () => {}, disconnect: () => {} };
    const context = { sampleRate: 8000, createMediaStreamSource: () => node, createScriptProcessor: () => ({ ...node, set onaudioprocess(value: any) { process = value; } }), createGain: () => ({ ...node, gain: { value: 0 } }), destination: {}, resume: async () => {} } as unknown as AudioContext;
    const recorder = new VoiceRecording(async () => { throw new Error('disk full'); }, () => { failures++; }, context);
    // ============================================================================
    // ACT
    // ============================================================================
    recorder.start({} as MediaStream);
    process({ inputBuffer: { getChannelData: () => new Float32Array([0.5]) } });
    recorder.flush('Hello'); await recorder.settled();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(failures).toBe(1);
    recorder.stop();
});
