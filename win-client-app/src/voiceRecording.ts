import { pcm16 } from './liveVoiceProtocol';

/** Bounded microphone history. Transcript delivery can lag speech, so associations are approximate. */
class VoiceRecording {
    private context?: AudioContext;
    private source?: MediaStreamAudioSourceNode;
    private processor?: ScriptProcessorNode;
    private silent?: GainNode;
    private chunks: Uint8Array[] = [];
    private bytes = 0;
    private sampleRate = 0;
    private since = Date.now();
    private truncated = false;
    private writes: Promise<void> = Promise.resolve();
    constructor(private readonly save: (audio: ArrayBuffer, metadata: { text: string; start: number; end: number; sampleRate: number; truncated: boolean; association: string }) => Promise<void>, private readonly failure: () => void, private readonly sharedAudio?: AudioContext, private readonly closeSharedAudio = false) {}
    start(stream: MediaStream): void {
        try {
            this.context = this.sharedAudio ?? new AudioContext();
            this.sampleRate = this.context.sampleRate;
            this.source = this.context.createMediaStreamSource(stream);
            this.processor = this.context.createScriptProcessor(2048, 1, 1);
            this.silent = this.context.createGain(); this.silent.gain.value = 0;
            this.processor.onaudioprocess = event => {
                const bytes = pcm16(event.inputBuffer.getChannelData(0));
                this.chunks.push(bytes); this.bytes += bytes.length;
                while (this.bytes > this.sampleRate * 2 * 30 && this.chunks.length > 1) { this.bytes -= this.chunks.shift()!.length; this.truncated = true; }
            };
            this.source.connect(this.processor); this.processor.connect(this.silent); this.silent.connect(this.context.destination);
            void this.context.resume().catch(() => this.failure());
        } catch { this.failure(); }
    }
    flush(text: string): void {
        const end = Date.now(), start = this.since; this.since = end;
        const chunks = this.chunks; const length = this.bytes; const truncated = this.truncated;
        this.chunks = []; this.bytes = 0; this.truncated = false;
        if (!text.trim()) return;
        if (!length || !this.sampleRate) { this.failure(); return; }
        const buffer = new ArrayBuffer(44 + length), view = new DataView(buffer);
        const put = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
        put(0, 'RIFF'); view.setUint32(4, 36 + length, true); put(8, 'WAVE'); put(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, this.sampleRate, true); view.setUint32(28, this.sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); put(36, 'data'); view.setUint32(40, length, true);
        let offset = 44; for (const chunk of chunks) { new Uint8Array(buffer, offset, chunk.length).set(chunk); offset += chunk.length; }
        this.writes = this.writes.then(() => this.save(buffer, { text, start, end, sampleRate: this.sampleRate, truncated, association: 'Approximate: audio captured between transcript flushes, including possible silence or other speech.' })).catch(() => this.failure());
    }
    settled(): Promise<void> { return this.writes; }
    stop(): void { this.processor?.disconnect(); this.source?.disconnect(); this.silent?.disconnect(); if (this.context && (!this.sharedAudio || this.closeSharedAudio)) void this.context.close(); this.chunks = []; this.bytes = 0; }
}
export { VoiceRecording };
