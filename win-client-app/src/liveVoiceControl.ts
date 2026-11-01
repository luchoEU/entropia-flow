import { readClientSettings } from './clientSettings';
import { LiveVoiceBridge } from './liveVoiceBridge';
import { LiveVoiceSession } from './liveVoiceSession';
import type { VoiceMessage } from './liveVoiceProtocol';

/** Bind one editor's explicit voice control to its own conversation and agent. */
function setupLiveVoice(button: HTMLButtonElement, status: HTMLElement, kind: 'layout' | 'design', id: () => string, history: () => Promise<VoiceMessage[]>): (() => void) & { settled(): Promise<void> } {
    let active: LiveVoiceSession | undefined;
    let bridge: LiveVoiceBridge | undefined;
    let generation = 0;
    let starting = false;
    let stopping: Promise<void> = Promise.resolve();
    const stop = () => {
        generation++; starting = false; const session = active; const oldBridge = bridge; active = undefined; bridge = undefined;
        session?.stop();
        if (session) {
            const finished = session.settled().finally(() => oldBridge?.close());
            stopping = Promise.all([stopping, finished]).then(() => {});
            void stopping.catch(() => {});
        } else oldBridge?.close();
        button.textContent = 'Start voice'; button.disabled = false; button.setAttribute('aria-pressed', 'false');
    };
    stop.settled = () => stopping;
    button.title = 'Voice sends microphone audio and this conversation to Google while active.';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
        if (starting) return;
        if (active) { stop(); status.textContent = 'Voice stopped. Starting voice sends microphone audio and this conversation to Google.'; return; }
        const current = ++generation;
        starting = true; button.disabled = true;
        void (async () => {
            const settings = await readClientSettings();
            if (!settings.geminiApiKey) throw new Error('Set a Gemini API key in Settings before starting voice.');
            const messages = await history();
            if (current !== generation) return;
            const localBridge = bridge = new LiveVoiceBridge(kind, id());
            const session = active = new LiveVoiceSession({
                kind: kind === 'layout' ? 'layout' : 'design system', apiKey: settings.geminiApiKey, model: settings.geminiVoiceModel, history: messages,
                record: message => localBridge.record(message), edit: instruction => localBridge.edit(instruction), cancelEdit: () => localBridge.cancel(),
                status: message => { if (current !== generation) return; status.textContent = message; if (!message.startsWith('Voice active') && !message.startsWith('Connecting')) stop(); },
            });
            button.textContent = 'Stop voice'; button.setAttribute('aria-pressed', 'true'); starting = false; button.disabled = false;
            await session.start();
        })().catch(error => { if (current === generation) { stop(); status.textContent = error instanceof Error ? error.message : 'Could not start voice.'; } }).finally(() => { if (current === generation) { starting = false; button.disabled = false; } });
    });
    return stop;
}
export { setupLiveVoice };
