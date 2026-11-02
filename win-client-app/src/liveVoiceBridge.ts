import { sendMessageToMain } from './messages';
import type { VoiceMessage } from './liveVoiceProtocol';

/** Request a result from the local editing runtime without putting credentials in shared storage. */
class LiveVoiceBridge {
    private closed = false;
    private readonly sessionId = crypto.randomUUID();
    private sequence = 0;
    constructor(private readonly kind: 'layout' | 'design', private readonly id: string) {}
    async request(action: 'edit' | 'record' | 'cancel' | 'question', input = '', role?: VoiceMessage['role']): Promise<string> {
        if (this.closed && action !== 'cancel') throw new Error('Voice session stopped.');
        const requestId = crypto.randomUUID(); const sequence = ++this.sequence; const key = `voice-result-${requestId}`;
        await sendMessageToMain('voice-request', { kind: this.kind, id: this.id, action, input, role, requestId, sessionId: this.sessionId, sequence });
        const deadline = Date.now() + 120000;
        try {
            while (Date.now() < deadline && (!this.closed || action === 'cancel')) {
                try {
                    const result = JSON.parse(await Neutralino.storage.getData(key)) as { result?: string; error?: string };
                    if (result.error) throw new Error(result.error);
                    return result.result ?? 'Completed.';
                } catch (error) {
                    if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') throw error;
                }
                await new Promise(resolve => setTimeout(resolve, 150));
            }
            throw new Error('The editing agent did not respond.');
        } finally { await Neutralino.storage.setData(key, null!).catch(() => {}); }
    }
    record(message: VoiceMessage): Promise<void> { return this.request('record', message.text, message.role).then(() => {}); }
    edit(input: string): Promise<string> { return this.request('edit', input); }
    question(input: string): Promise<string> { return this.request('question', input); }
    cancel(): void { void this.request('cancel').catch(() => {}); }
    close(): void { this.cancel(); this.closed = true; }
}
export { LiveVoiceBridge };
