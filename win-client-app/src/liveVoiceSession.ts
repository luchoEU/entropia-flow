import { createLiveToken, liveSetup, liveUrl, pcm16, type VoiceMessage } from './liveVoiceProtocol';

type LiveVoiceOptions = {
    kind: 'layout' | 'design system';
    apiKey: string;
    model?: string;
    history: VoiceMessage[];
    record(message: VoiceMessage): Promise<void>;
    edit(instruction: string): Promise<string>;
    cancelEdit(): void;
    status(message: string): void;
};

/** One microphone session; it never logs audio, credentials or API responses. */
class LiveVoiceSession {
    private socket?: WebSocket;
    private media?: MediaStream;
    private audio?: AudioContext;
    private input?: MediaStreamAudioSourceNode;
    private processor?: ScriptProcessorNode;
    private output: AudioBufferSourceNode[] = [];
    private playAt = 0;
    private stopped = false;
    private ready = false;
    private userText = '';
    private assistantText = '';
    private toolEpoch = 0;
    private writes: Promise<void> = Promise.resolve();
    constructor(private readonly options: LiveVoiceOptions) {}

    async start(): Promise<void> {
        this.options.status('Connecting voice…');
        try {
            const token = await createLiveToken(this.options.apiKey);
            this.options.apiKey = '';
            if (this.stopped) return;
            this.media = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (this.stopped) { this.media.getTracks().forEach(track => track.stop()); return; }
            this.audio = new AudioContext();
            await this.audio.resume();
            if (this.stopped) return;
            const socket = this.socket = new WebSocket(liveUrl(token));
            socket.onopen = () => {
                try { if (!this.stopped) socket.send(JSON.stringify(liveSetup(this.options.kind, this.options.history, this.options.model))); }
                catch { this.fail('The selected voice model is not supported. Choose a voice model in Settings.'); }
            };
            socket.onmessage = event => { void this.handle(event.data).catch(() => this.fail('Voice session failed. Please retry.')); };
            socket.onerror = () => this.fail('Voice connection failed. Check your connection and try again.');
            socket.onclose = () => { if (!this.stopped) this.fail('Voice session ended. Check the model and quota in Settings, then try again.'); };
        } catch (error) {
            const message = error instanceof DOMException && error.name === 'NotAllowedError' ? 'Microphone permission was denied.' : error instanceof Error ? error.message : 'Could not start voice.';
            this.fail(message);
        }
    }

    private beginAudio(): void {
        if (!this.audio || !this.media || this.ready || this.stopped) return;
        this.ready = true;
        this.input = this.audio.createMediaStreamSource(this.media);
        this.processor = this.audio.createScriptProcessor(1024, 1, 1);
        this.processor.onaudioprocess = event => {
            if (this.stopped || this.socket?.readyState !== WebSocket.OPEN || !this.audio) return;
            const bytes = pcm16(event.inputBuffer.getChannelData(0));
            let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
            this.socket.send(JSON.stringify({ realtimeInput: { audio: { data: btoa(binary), mimeType: `audio/pcm;rate=${this.audio.sampleRate}` } } }));
        };
        const silent = this.audio.createGain(); silent.gain.value = 0;
        this.input.connect(this.processor); this.processor.connect(silent); silent.connect(this.audio.destination);
        this.options.status('Voice active — microphone audio is sent to Google.');
    }

    private play(data: string): void {
        if (!this.audio || this.stopped) return;
        const raw = atob(data); const buffer = this.audio.createBuffer(1, Math.floor(raw.length / 2), 24000);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < channel.length; i++) { const value = raw.charCodeAt(i * 2) | raw.charCodeAt(i * 2 + 1) << 8; channel[i] = (value >= 32768 ? value - 65536 : value) / 32768; }
        const source = this.audio.createBufferSource(); source.buffer = buffer; source.connect(this.audio.destination);
        source.onended = () => { this.output = this.output.filter(item => item !== source); };
        this.output.push(source); this.playAt = Math.max(this.playAt, this.audio.currentTime); source.start(this.playAt); this.playAt += buffer.duration;
    }

    private stopPlayback(): void {
        for (const source of this.output) { try { source.stop(); } catch {} }
        this.output = []; this.playAt = 0;
    }

    private flush(role: 'user' | 'assistant'): void {
        const text = (role === 'user' ? this.userText : this.assistantText).trim();
        if (role === 'user') this.userText = ''; else this.assistantText = '';
        if (!text) return;
        this.writes = this.writes.then(() => this.options.record({ role, text })).catch(() => { if (!this.stopped) this.fail('Could not save the voice conversation.'); });
    }

    private async handle(raw: unknown): Promise<void> {
        if (this.stopped || typeof raw !== 'string') return;
        const message = JSON.parse(raw);
        if (message.setupComplete) this.beginAudio();
        const content = message.serverContent;
        if (content?.interrupted) { this.toolEpoch++; this.stopPlayback(); this.options.cancelEdit(); this.flush('assistant'); }
        if (content?.inputTranscription?.text) this.userText += content.inputTranscription.text;
        if (content?.outputTranscription?.text) this.assistantText += content.outputTranscription.text;
        if (content?.inputTranscription?.finished) this.flush('user');
        if (content?.outputTranscription?.finished) this.flush('assistant');
        for (const part of content?.modelTurn?.parts ?? []) if (part.inlineData?.data) this.play(part.inlineData.data);
        if (content?.turnComplete) { this.flush('user'); this.flush('assistant'); }
        if (message.toolCall?.functionCalls) {
            const epoch = this.toolEpoch;
            this.flush('user'); await this.writes;
            const responses = await Promise.all(message.toolCall.functionCalls.map(async (call: any) => {
                try {
                    if (call.name !== 'edit_entity' || typeof call.args?.instruction !== 'string' || !call.args.instruction.trim()) throw new Error('Invalid edit request');
                    return { id: call.id, name: call.name, response: { result: await this.options.edit(call.args.instruction), scheduling: 'WHEN_IDLE' } };
                } catch { return { id: call.id, name: call.name, response: { error: 'Editing did not complete. Please try again.', scheduling: 'WHEN_IDLE' } }; }
            }));
            if (!this.stopped && epoch === this.toolEpoch && this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
        }
        if (message.toolCallCancellation) { this.toolEpoch++; this.options.cancelEdit(); }
    }

    settled(): Promise<void> { return this.writes; }

    private fail(message: string): void { if (this.stopped) return; this.stop(); this.options.status(message); }
    stop(): void {
        if (this.stopped) return;
        this.stopped = true; this.options.apiKey = ''; this.options.cancelEdit(); this.flush('user'); this.flush('assistant');
        this.stopPlayback(); this.processor?.disconnect(); this.input?.disconnect();
        this.media?.getTracks().forEach(track => track.stop()); this.socket?.close(); void this.audio?.close();
    }
}
export { LiveVoiceSession };
