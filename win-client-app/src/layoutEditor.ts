import { setupLiveVoice } from './liveVoiceControl';
import { applyDocumentTheme, buildClientTheme, themedSpecification, watchClientDesignTheme, type ClientTheme } from './clientDesignTheme';
import { setEditorReadonly, setupLayoutWindowChrome } from './layoutWindowChrome';
import { getLayoutSpecification } from '../../chrome-extension/src/stream/defaultLayouts';
import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { sendMessageToMain } from './messages';
import { readClientSettings, withInspectorEnabled } from './clientSettings';

Neutralino.init();
const params = new URLSearchParams(location.search);
const id = params.get('id') ?? '';
const chat = params.get('mode') === 'chat';
const native = {
    getData: (key: string) => Neutralino.storage.getData(key),
    setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string),
    getKeys: () => Neutralino.storage.getKeys(),
};
const storage = new StandaloneStreamStorage(new StandaloneStorage(native, 'stream'));
const app = document.getElementById('app')!;
let lastSpec: string | undefined;
let currentTheme: ClientTheme | undefined;
let stopThemeWatch: (() => void) | undefined;
let localError = '';
let lastMessages = '';
let stopVoice: (() => void) | undefined;
let wasReadonly = false;
let poll: ReturnType<typeof setInterval> | undefined;

function send(type: string, payload: unknown) { return sendMessageToMain(type, payload, 'chrome-extension'); }
function button(label: string, action: () => void | Promise<void>): HTMLButtonElement {
    const element = document.createElement('button');
    element.textContent = label;
    element.classList.add('flow-button');
    element.addEventListener('click', () => { localError = ''; void Promise.resolve(action()).catch(showError); });
    return element;
}
function showError(error: unknown) {
    localError = error instanceof Error ? error.message : String(error);
    const status = document.getElementById('status');
    if (status) status.textContent = localError;
}
async function openChat() {
    const settings = await readClientSettings();
    await Neutralino.window.create(`/layoutEditor.html?mode=chat&id=${encodeURIComponent(id)}`, withInspectorEnabled({
        title: 'Layout conversation', width: 480, height: 650, minWidth: 300, minHeight: 300,
        center: true, hidden: false, exitProcessOnClose: true,
    } as any, settings));
}
function editControl<T extends HTMLElement>(element: T): T { element.dataset.editorEdit = ''; element.hidden = true; return element; }
function renderShell() {
    if (!chat) setupLayoutWindowChrome(document, app, {
        close: () => Neutralino.app.exit(),
        setDragRegion: async id => { await Neutralino.window.setDraggableRegion(id); },
        getSize: async () => { const size = await Neutralino.window.getSize(); return { width: size.width ?? 800, height: size.height ?? 650 }; },
        setSize: size => Neutralino.window.setSize(size),
        onError: showError,
    });
    app.classList.add('flow-panel', 'flow-text');
    const heading = document.createElement('h1'); heading.classList.add('flow-heading'); heading.id = 'title'; heading.textContent = chat ? 'Layout conversation' : 'Layout specification'; app.append(heading);
    const status = document.createElement('div'); status.id = 'status'; status.textContent = 'Loading…'; app.append(status);
    const notice = document.createElement('p'); notice.dataset.editorReadonly = ''; notice.hidden = true; notice.textContent = 'Read-only. Clone this layout to edit it.'; app.append(notice);
    const toolbar = document.createElement('div'); toolbar.className = 'toolbar'; app.append(toolbar);
    if (chat) {
        toolbar.append(editControl(button('Clear conversation', () => send('clear-layout-conversation', { id }))));
        const messages = document.createElement('div'); messages.id = 'messages'; app.append(messages);
        const form = editControl(document.createElement('form'));
        const input = document.createElement('textarea'); input.placeholder = 'Describe the layout or ask for a change…'; input.setAttribute('aria-label', 'Message');
        const submit = document.createElement('button'); submit.classList.add('flow-button'); submit.textContent = 'Send'; submit.type = 'submit';
        form.append(input, submit); form.addEventListener('submit', event => { event.preventDefault(); const text = input.value.trim(); if (text) { localError = ''; input.value = ''; void send('layout-agent-message', { id, input: text }).catch(showError); } }); app.append(form);
    } else {
        const chatButton = button('Open chat', openChat); chatButton.id = 'open-chat'; toolbar.append(editControl(chatButton));
        const voice = document.createElement('button'); voice.classList.add('flow-button'); voice.id = 'voice'; voice.textContent = 'Start voice'; toolbar.append(editControl(voice));
        const voiceStatus = document.createElement('div'); voiceStatus.setAttribute('role', 'status'); voiceStatus.textContent = 'Voice sends microphone audio and this conversation to Google while active.'; app.append(editControl(voiceStatus));
        stopVoice = setupLiveVoice(voice, voiceStatus, 'layout', () => id, () => storage.loadLayoutConversation(id));
        const undo = button('Undo', () => send('undo-layout', { id })); undo.id = 'undo';
        const redo = button('Redo', () => send('redo-layout', { id })); redo.id = 'redo';
        toolbar.append(editControl(undo), editControl(redo), button('Open overlay', () => sendMessageToMain('open-layout-overlay', { id })));
        const frame = document.createElement('iframe'); frame.id = 'spec'; frame.title = 'Layout specification'; frame.setAttribute('sandbox', ''); app.append(frame);
    }
}
async function refresh() {
    const stream = await storage.loadStream();
    const layout = stream.layouts[id];
    if (!layout) { showError('This layout is no longer available.'); return; }
    document.title = chat ? `${layout.name} conversation` : `${layout.name} specification`;
    document.getElementById('title')!.textContent = document.title;
    if (layout.readonly && !wasReadonly) stopVoice?.();
    wasReadonly = !!layout.readonly;
    setEditorReadonly(app, wasReadonly);
    const status = await storage.loadLayoutAgentStatus(id);
    document.getElementById('status')!.textContent = localError || (status.state === 'error' ? `Error: ${status.detail ?? 'Please retry.'}` : status.state === 'updating' ? 'Updating…' : 'Ready');
    if (chat) {
        const conversation = await storage.loadLayoutConversation(id);
        const key = JSON.stringify(conversation);
        if (key !== lastMessages) {
            lastMessages = key;
            const container = document.getElementById('messages')!; container.replaceChildren();
            for (const message of conversation) {
                const entry = document.createElement('div'); entry.className = `message ${message.role}`;
                const role = document.createElement('strong'); role.textContent = message.role === 'user' ? 'You' : message.role === 'assistant' ? 'Agent' : 'Note';
                const text = document.createElement('span'); text.textContent = message.text; entry.append(role, text); container.append(entry);
            }
            container.scrollTop = container.scrollHeight;
        }
    } else {
        const spec = getLayoutSpecification(id, layout) || (layout.readonly ? '<h1>Specification unavailable</h1><p>Clone this layout to describe and edit it.</p>' : '<h1>Describe your layout</h1><p>Open chat or start voice to describe its goal, the data to show, and its appearance.</p>');
        if (spec !== lastSpec) { lastSpec = spec; (document.getElementById('spec') as HTMLIFrameElement).srcdoc = currentTheme ? themedSpecification(spec, currentTheme) : spec; }
    }
}
Neutralino.events.on('ready', () => {
    renderShell();
    stopThemeWatch = watchClientDesignTheme(state => {
        currentTheme = buildClientTheme(state, id);
        applyDocumentTheme(document, currentTheme);
        lastSpec = undefined;
        void refresh().catch(showError);
    }, showError);
    void refresh().catch(showError);
    poll = setInterval(() => { void refresh().catch(showError); }, 500);
});
window.addEventListener('beforeunload', () => { if (poll) clearInterval(poll); stopThemeWatch?.(); stopVoice?.(); });
