import { VoiceRecording } from './voiceRecording';
import { saveVoiceRecording } from './layoutDebug';
import { OpenAIVoiceSession } from './openaiVoiceSession';
import { writeDebug, clearVoiceDebug } from './layoutDebug';
import { liveSetup } from './liveVoiceProtocol';
import { readClientSettings } from './clientSettings';
import { LiveVoiceBridge } from './liveVoiceBridge';
import { LiveVoiceSession } from './liveVoiceSession';
import type { VoiceMessage, VoiceLayoutContext } from './liveVoiceProtocol';

/** Bind one editor's explicit voice control to its own conversation and agent. */
function setupLiveVoice(button: HTMLButtonElement, status: HTMLElement, kind: 'layout' | 'design', id: () => string, history: () => Promise<VoiceMessage[]>, layout?: () => Promise<VoiceLayoutContext>): (() => void) & { settled(): Promise<void>; updateLayout(layout: VoiceLayoutContext): void } {
    let active: LiveVoiceSession | OpenAIVoiceSession | undefined;
    let bridge: LiveVoiceBridge | undefined;
    let pendingAudio: AudioContext | undefined;
    let reportStopped: (() => void) | undefined;
    let generation = 0;
    let starting = false;
    let stopping: Promise<void> = Promise.resolve();
    const stop = () => {
        generation++; starting = false; const session = active; const oldBridge = bridge; active = undefined; bridge = undefined;
        session?.stop();
        reportStopped?.(); reportStopped = undefined;
        if (pendingAudio) { void pendingAudio.close(); pendingAudio = undefined; }
        if (session) {
            const finished = session.settled().finally(() => oldBridge?.close());
            stopping = Promise.all([stopping, finished]).then(() => {});
            void stopping.catch(() => {});
        } else oldBridge?.close();
        button.textContent = 'Start voice'; button.disabled = false; button.setAttribute('aria-pressed', 'false');
    };
    stop.settled = () => stopping;
    stop.updateLayout = (layout: VoiceLayoutContext) => active?.updateLayout(layout);
    button.title = 'Voice sends microphone audio and conversation to the selected model provider.';
    const updateDisclosure = () => { void readClientSettings().then(settings => { button.title = `Voice sends microphone audio and conversation to ${settings.chatProvider === 'openai' ? 'OpenAI' : 'Google'}.${kind === 'layout' ? ' The last three user utterances and their transcripts are saved locally in diagnostics.' : ''}`; }); };
    updateDisclosure(); button.addEventListener('mouseenter', updateDisclosure); button.addEventListener('focus', updateDisclosure);
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
        if (starting) return;
        if (active) { stop(); status.textContent = 'Voice stopped. Starting voice sends microphone audio and this conversation to the selected model provider.'; return; }
        const current = ++generation;
        const startingId = id();
        let diagnosticSecret = '';
        let diagnosticModel = '';
        starting = true; button.disabled = true;
        // WebKit requires playback to be unlocked while the click is still active.
        let audioReady: Promise<void> | undefined;
        try {
            if (typeof AudioContext !== 'undefined') {
                pendingAudio = new AudioContext();
                audioReady = pendingAudio.resume();
                void audioReady.catch(() => {});
            }
        } catch { /* The session reports audio setup errors after checking settings. */ }
        void (async () => {
            const settings = await readClientSettings();
            const provider = settings.chatProvider ?? 'gemini';
            const secret = (provider === 'openai' ? settings.openaiApiKey : settings.geminiApiKey) ?? '';
            const voiceModel = provider === 'openai' ? settings.openaiVoiceModel ?? '' : settings.geminiVoiceModel ?? '';
            diagnosticSecret = secret; diagnosticModel = voiceModel;
            if (!secret) throw new Error(`Set ${provider === 'openai' ? 'an OpenAI' : 'a Gemini'} API key in Settings before starting voice.`);
            if (!voiceModel) throw new Error('Select a live voice model in Settings.');
            const messages = await history();
            const layoutContext = await layout?.();
            if (current !== generation) return;
            const localBridge = bridge = new LiveVoiceBridge(kind, id());
            const sessionId = crypto.randomUUID();
            const model = voiceModel;
            const audio = pendingAudio; pendingAudio = undefined;
            const recording = kind === 'layout' ? new VoiceRecording(
                (audio, metadata) => saveVoiceRecording(startingId, sessionId, provider, audio, metadata),
                () => { status.textContent = 'Voice active — could not save microphone diagnostics. Check access to the diagnostics folder.'; },
                audio, provider === 'openai',
            ) : undefined;
            const sessionSnapshot = { layoutId: id(), sessionId, model, provider, time: Date.now(), status: 'starting', setup: provider === 'gemini' ? liveSetup(kind === 'layout' ? 'layout' : 'design system', messages, model, layoutContext) : undefined };
            let debugQueue = Promise.resolve();
            let debugActive = true;
            const debug = (category: string, item: string, value: unknown) => {
                if (kind !== 'layout' || !debugActive) return;
                debugQueue = debugQueue.then(() => writeDebug(id(), category, item, value, secret)).catch(() => {});
            };
            debug('voice', sessionId, sessionSnapshot);
            reportStopped = () => { debugActive = false; if (kind === 'layout') debugQueue = debugQueue.then(() => clearVoiceDebug(id(), sessionId)).catch(() => {}); };
            if (provider === 'openai') {
                if (audio && !recording) void audio.close();
                const session = active = new OpenAIVoiceSession({ recording, kind: kind === 'layout' ? 'layout' : 'design system', apiKey: secret, model, history: messages, layout: layoutContext, sessionId, debug,
                    record: message => localBridge.record(message), edit: instruction => localBridge.edit(instruction), question: question => localBridge.question(question), cancelEdit: () => localBridge.cancel(),
                    status: message => { if (current !== generation) return; status.textContent = message; if (!message.startsWith('Voice active') && !message.startsWith('Connecting')) stop(); },
                });
                button.textContent = 'Stop voice'; button.setAttribute('aria-pressed', 'true'); starting = false; button.disabled = false;
                await session.start(); return;
            }
            const session = active = new LiveVoiceSession({
                audio, audioReady, recording, layout: layoutContext,
                debug: (category, item, value) => debug(category, item, value), sessionId,
                kind: kind === 'layout' ? 'layout' : 'design system', apiKey: secret, model, history: messages,
                record: message => localBridge.record(message), edit: instruction => localBridge.edit(instruction), question: question => localBridge.question(question), cancelEdit: () => localBridge.cancel(),
                status: message => {
                    if (current !== generation) return;
                    debug('voice', sessionId, { ...sessionSnapshot, status: message });
                    status.textContent = message;
                    if (!message.startsWith('Voice active') && !message.startsWith('Connecting')) {
                        if (kind === 'layout') debugQueue = debugQueue.then(() => writeDebug(id(), 'activity', `voice-failure-${sessionId}`, { time: Date.now(), source: 'voice', model, stage: 'voice session', status: 'failed', error: message }, secret)).catch(() => {});
                        stop();
                    }
                },
            });
            button.textContent = 'Stop voice'; button.setAttribute('aria-pressed', 'true'); starting = false; button.disabled = false;
            await session.start();
        })().catch(error => {
            if (current === generation) {
                const message = error instanceof Error ? error.message : 'Could not start voice.';
                if (kind === 'layout') void writeDebug(startingId, 'activity', crypto.randomUUID(), { time: Date.now(), source: 'voice', model: diagnosticModel, stage: 'voice setup', status: 'failed', error: message }, diagnosticSecret).catch(() => {});
                stop(); status.textContent = message;
            }
        }).finally(() => { if (current === generation) { starting = false; button.disabled = false; } });
    });
    return stop;
}
export { setupLiveVoice };
