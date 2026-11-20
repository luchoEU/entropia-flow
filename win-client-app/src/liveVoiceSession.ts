import type { VoiceRecording } from './voiceRecording';
import { createLiveToken, liveSetup, liveUrl, pcm16, type VoiceMessage, type VoiceLayoutContext } from './liveVoiceProtocol';

type LiveVoiceOptions = {
    recording?: VoiceRecording;
    kind: 'layout' | 'design system';
    apiKey: string;
    model?: string;
    layout?: VoiceLayoutContext;
    sessionId?: string;
    debug?(category: string, item: string, value: unknown): void;
    audio?: AudioContext;
    audioReady?: Promise<void>;
    history: VoiceMessage[];
    record(message: VoiceMessage): Promise<void>;
    edit(instruction: string): Promise<string>;
    question?(question: string): Promise<string>;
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
    private pendingLayout?: VoiceLayoutContext;
    private setupTimeout?: ReturnType<typeof setTimeout>;
    private userText = '';
    private assistantText = '';
    private toolEpoch = 0;
    private writes: Promise<void> = Promise.resolve();
    constructor(private readonly options: LiveVoiceOptions) { this.audio = options.audio; }

    async start(): Promise<void> {
        this.options.status('Connecting voice…');
        try {
            const token = await createLiveToken(this.options.apiKey);
            this.options.apiKey = '';
            if (this.stopped) return;
            if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is unavailable in this window. Restart the client and check microphone permissions.');
            this.options.status('Connecting voice… waiting for microphone permission.');
            this.media = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (this.stopped) { this.media.getTracks().forEach(track => track.stop()); return; }
            this.options.recording?.start(this.media);
            this.audio ??= new AudioContext();
            this.options.status('Connecting voice… starting audio.');
            await new Promise<void>((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('Could not start microphone audio. Stop voice and retry.')), 15000);
                (this.options.audioReady ?? this.audio!.resume()).then(() => { clearTimeout(timeout); resolve(); }, error => { clearTimeout(timeout); reject(error); });
            });
            if (this.stopped) return;
            this.options.status('Connecting voice… connecting to Google.');
            const socket = this.socket = new WebSocket(liveUrl(token));
            this.setupTimeout = setTimeout(() => this.fail('Voice connection timed out. Check your network and model in Settings, then retry.'), 20000);
            socket.binaryType = 'arraybuffer';
            socket.onopen = () => {
                this.options.status('Connecting voice… waiting for Google session setup.');
                try { if (!this.stopped) socket.send(JSON.stringify(liveSetup(this.options.kind, this.options.history, this.options.model, this.options.layout))); }
                catch { this.fail('The selected voice model is not supported. Choose a voice model in Settings.'); }
            };
            socket.onmessage = event => { void this.handle(event.data).catch(() => this.fail('Voice session failed. Please retry.')); };
            socket.onerror = () => this.fail('Voice connection failed. Check your connection and try again.');
            socket.onclose = () => { if (!this.stopped) this.fail('Voice session ended. Check the model and quota in Settings, then try again.'); };
        } catch (error) {
            const message = error instanceof DOMException && error.name === 'NotAllowedError' ? 'Microphone permission was denied. Allow microphone access in system settings and retry.' : error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'NotReadableError') ? 'Could not open a microphone. Check that one is connected and available, then retry.' : error instanceof Error ? error.message : 'Could not start voice.';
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
        if (this.pendingLayout) { const layout = this.pendingLayout; this.pendingLayout = undefined; this.updateLayout(layout); }
        this.options.status('Voice active — microphone audio is sent to Google.');
    }

    updateLayout(layout: VoiceLayoutContext): void {
        if (this.stopped) return;
        if (JSON.stringify(layout) === JSON.stringify(this.options.layout)) { this.pendingLayout = undefined; return; }
        if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) { this.pendingLayout = layout; return; }
        try {
            this.socket.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: `The current layout context has changed. Use this latest context: ${JSON.stringify(layout)}` }] }], turnComplete: false } }));
            this.options.layout = layout;
            this.options.debug?.('update', crypto.randomUUID(), { sessionId: this.options.sessionId, time: Date.now(), status: 'sent (not acknowledged)', layout });
        } catch { this.fail('Could not update voice layout context. Restart voice to retry.'); }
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
        if (role === 'user') this.options.recording?.flush(text);
        this.writes = this.writes.then(() => this.options.record({ role, text })).catch(() => { if (!this.stopped) this.fail('Could not save the voice conversation.'); });
    }

    private async handle(raw: unknown): Promise<void> {
        if (this.stopped) return;
        const text = typeof raw === 'string' ? raw : raw instanceof Blob ? await raw.text() : raw instanceof ArrayBuffer ? new TextDecoder().decode(raw) : '';
        if (this.stopped || !text) return;
        const message = JSON.parse(text);
        if (message.setupComplete) { clearTimeout(this.setupTimeout); this.setupTimeout = undefined; this.beginAudio(); }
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
                const activityId = crypto.randomUUID();
                const activity = { source: 'voice delegation', sessionId: this.options.sessionId, callId: call.id, time: Date.now(), request: call.args?.instruction, status: 'pending' };
                this.options.debug?.('activity', activityId, activity);
                try {
                    let result: string;
                    if (call.name === 'ask_layout' && this.options.kind === 'layout' && this.options.question && typeof call.args?.question === 'string' && call.args.question.trim()) result = await this.options.question(call.args.question);
                    else if (call.name === 'edit_entity' && typeof call.args?.instruction === 'string' && call.args.instruction.trim()) result = await this.options.edit(call.args.instruction);
                    else throw new Error('Invalid request');
                    this.options.debug?.('activity', activityId, { ...activity, status: 'completed; delivery pending', result });
                    return { id: call.id, name: call.name, response: { result, scheduling: 'WHEN_IDLE' }, activityId, activity };
                } catch { const error = call.name === 'ask_layout' ? 'Could not answer with current layout details. Please retry.' : 'Editing did not complete. Please try again.'; this.options.debug?.('activity', activityId, { ...activity, status: 'failed; delivery pending', error }); return { id: call.id, name: call.name, response: { error, scheduling: 'WHEN_IDLE' }, activityId, activity }; }
            }));
            if (!this.stopped && epoch === this.toolEpoch && this.socket?.readyState === WebSocket.OPEN) {
                this.socket.send(JSON.stringify({ toolResponse: { functionResponses: responses.map(({ id, name, response }) => ({ id, name, response })) } }));
                for (const response of responses) this.options.debug?.('activity', response.activityId, { ...response.activity, status: 'sent to voice (not acknowledged)', result: response.response.result, error: response.response.error });
            } else for (const response of responses) this.options.debug?.('activity', response.activityId, { ...response.activity, status: 'interrupted; not returned to voice' });
        }
        if (message.toolCallCancellation) { this.toolEpoch++; this.options.cancelEdit(); }
    }

    settled(): Promise<void> { return Promise.all([this.writes, this.options.recording?.settled()]).then(() => {}); }

    private fail(message: string): void { if (this.stopped) return; this.stop(); this.options.status(message); }
    stop(): void {
        if (this.stopped) return;
        this.stopped = true; clearTimeout(this.setupTimeout); this.setupTimeout = undefined; this.options.apiKey = ''; this.options.cancelEdit(); this.flush('user'); this.flush('assistant'); this.options.recording?.stop();
        this.stopPlayback(); this.processor?.disconnect(); this.input?.disconnect();
        this.media?.getTracks().forEach(track => track.stop()); this.socket?.close(); void this.audio?.close();
    }
}
export { LiveVoiceSession };
