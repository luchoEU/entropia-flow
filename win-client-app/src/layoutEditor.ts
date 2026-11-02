import { createOverviewTable, highlightOverviewCode, overviewRows, type OverviewCode, type OverviewContent, type OverviewVariable } from '../../chrome-extension/src/stream/overviewVariables';
import { readDebug } from './layoutDebug';
import { setupLiveVoice } from './liveVoiceControl';
import { applyDocumentTheme, buildClientTheme, themedSpecification, watchClientDesignTheme, type ClientTheme } from './clientDesignTheme';
import { appendLayoutEditorHeading, setEditorReadonly, setOverviewTitle, setupLayoutWindowChrome } from './layoutWindowChrome';
import { layoutOverview } from '../../chrome-extension/src/stream/layoutOverview';
import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { flushWindowMessages, receiveUpdates, sendMessageToMain } from './messages';
import { STORE_SETTINGS } from './const';
import { readClientSettings, withInspectorEnabled } from './clientSettings';
import { closeEditorWindow, openMacEditorWindow } from './clientPlatform';
import { editorOpenResultKey, requestEditorOpen } from './editorOpen';
import { CloneOutcomeUnknown, OverviewClone } from './overviewClone';
import { initMacMenu } from './macMenu';

Neutralino.init();
initMacMenu(false);
const params = new URLSearchParams(location.search);
const id = params.get('id') ?? '';
const chat = params.get('mode') === 'chat';
const openRequest = params.get('openRequest');
let openConfirmed = false;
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
let stopVoice: ReturnType<typeof setupLiveVoice> | undefined;
let wasReadonly = false;
let poll: ReturnType<typeof setInterval> | undefined;
let overviewData: Record<string, any> | undefined;
let overviewRequestPending = false;
let overviewVariables: OverviewVariable[] | undefined;
let updateOverviewTable: ((rows: ReturnType<typeof overviewRows>, code?: OverviewCode, content?: OverviewContent) => void) | undefined;
let lastRows = '';
let updateOverviewTheme: ((theme: ClientTheme | undefined) => void) | undefined;
let closingEditor = false;
let overviewCloseNotice: Promise<void> | undefined;

async function closeThisEditor(): Promise<void> {
    if (closingEditor) return;
    closingEditor = true;
    try {
        await closeEditorWindow(NL_OS, Number(NL_PID), async () => {
            const voice = stopVoice;
            cleanupEditor();
            await voice?.settled();
            await overviewCloseNotice;
            await flushWindowMessages();
        }, async command => { await Neutralino.os.execCommand(command); }, () => Neutralino.app.exit());
    } catch (error) { closingEditor = false; throw error; }
}

if (NL_OS === 'Darwin') {
    const shutdownPoll = receiveUpdates(STORE_SETTINGS, 200, payload => {
        if (payload?.kill) { clearInterval(shutdownPoll); void closeThisEditor().catch(showError); }
    });
}

function cleanupEditor(): void {
    closingEditor = true;
    if (poll) clearInterval(poll);
    poll = undefined;
    stopThemeWatch?.(); stopThemeWatch = undefined;
    stopVoice?.(); stopVoice = undefined;
    if (!chat) {
        overviewCloseNotice ??= sendMessageToMain('overview-closed', { pid: Number(NL_PID) }).catch(() => {});
        void Neutralino.storage.setData(`overview-${NL_PID}`, null as any).catch(() => {});
    }
}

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
    const url = `/layoutEditor.html?mode=chat&id=${encodeURIComponent(id)}`;
    const options = withInspectorEnabled({
        title: 'Layout conversation', width: 480, height: 650, minWidth: 300, minHeight: 300,
        center: true, hidden: false, exitProcessOnClose: true,
    } as any, settings);
    if (typeof NL_OS !== 'undefined' && NL_OS === 'Darwin') await openMacEditorWindow(url, options);
    else await Neutralino.window.create(url, options);
}
function editControl<T extends HTMLElement>(element: T): T { element.dataset.editorEdit = ''; element.hidden = true; return element; }
function renderShell() {
    if (!chat) setupLayoutWindowChrome(document, app, {
        close: closeThisEditor,
        setDragRegion: async id => { await Neutralino.window.setDraggableRegion(id); },
        getSize: async () => { const size = await Neutralino.window.getSize(); return { width: size.width ?? 800, height: size.height ?? 650 }; },
        setSize: size => Neutralino.window.setSize(size),
        onError: showError,
    });
    app.classList.add('flow-panel', 'flow-text');
    appendLayoutEditorHeading(document, app, chat);
    const status = document.createElement('div'); status.id = 'status'; status.textContent = 'Loading…'; app.append(status);
    const notice = document.createElement('p'); notice.dataset.editorReadonly = ''; notice.hidden = true; notice.textContent = 'Read-only. Clone this layout to edit it.'; app.append(notice);
    const toolbar = document.createElement('div'); toolbar.className = 'toolbar'; app.append(toolbar);
    if (chat) {
        toolbar.append(editControl(button('Clear conversation', () => send('clear-layout-conversation', { id }))));
        const context = document.createElement('details'); context.dataset.editorEdit = '';
        const contextTitle = document.createElement('summary'); contextTitle.textContent = 'Model context'; context.append(contextTitle);
        for (const [name, label] of [['editing', 'Chat and editing model'], ['voice', 'Live voice model']] as const) {
            const section = document.createElement('details'); const title = document.createElement('summary'); title.textContent = label;
            const content = document.createElement('pre'); content.id = `debug-${name}`; content.textContent = 'No context sent yet.'; content.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto';
            section.append(title, content); context.append(section);
        }
        app.append(context);
        const activity = document.createElement('details'); activity.dataset.editorEdit = '';
        const activityTitle = document.createElement('summary'); activityTitle.textContent = 'Editing activity';
        const activityContent = document.createElement('pre'); activityContent.id = 'debug-activity'; activityContent.textContent = 'No editing activity yet.'; activityContent.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto';
        activity.append(activityTitle, activityContent); app.append(activity);
        const messages = document.createElement('div'); messages.id = 'messages'; app.append(messages);
        const form = editControl(document.createElement('form'));
        const input = document.createElement('textarea'); input.placeholder = 'Describe the layout or ask for a change…'; input.setAttribute('aria-label', 'Message');
        const submit = document.createElement('button'); submit.classList.add('flow-button'); submit.textContent = 'Send'; submit.type = 'submit';
        form.append(input, submit); form.addEventListener('submit', event => { event.preventDefault(); const text = input.value.trim(); if (text) { localError = ''; input.value = ''; void send('layout-agent-message', { id, input: text }).catch(showError); } }); app.append(form);
    } else {
        const chatButton = button('Open chat', openChat); chatButton.id = 'open-chat'; toolbar.append(editControl(chatButton));
        const voice = document.createElement('button'); voice.classList.add('flow-button'); voice.id = 'voice'; voice.textContent = 'Start voice'; toolbar.append(editControl(voice));
        const voiceStatus = document.createElement('div'); voiceStatus.setAttribute('role', 'status'); voiceStatus.textContent = 'Voice sends microphone audio and this conversation to Google while active.'; app.append(editControl(voiceStatus));
        stopVoice = setupLiveVoice(voice, voiceStatus, 'layout', () => id, () => storage.loadLayoutConversation(id), async () => {
            const layout = (await storage.loadStream()).layouts[id];
            if (!layout) throw new Error('This layout is no longer available.');
            return { name: layout.name, description: layout.description ?? '' };
        });
        const cloneButton = button('Clone', () => clone.run());
        cloneButton.dataset.editorClone = '';
        cloneButton.hidden = true;
        const requestApi = {
            read: (key: string) => Neutralino.storage.getData(key),
            remove: (key: string) => Neutralino.storage.setData(key, null!),
            sleep: (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
        };
        const clone = new OverviewClone(async () => {
            const copyId = crypto.randomUUID();
            const unknown = 'The copy could not be confirmed. Check layout management before retrying.';
            try {
                await requestEditorOpen(copyId, crypto.randomUUID(), {
                    ...requestApi,
                    send: (copy, requestId) => sendMessageToMain('clone-layout-from-overview', { sourceId: id, id: copy, requestId }),
                }, 15000, unknown);
            } catch (error) {
                if (error instanceof Error && error.message === unknown) throw new CloneOutcomeUnknown(unknown);
                throw error;
            }
            return copyId;
        }, copyId => requestEditorOpen(copyId, crypto.randomUUID(), {
            ...requestApi,
            send: (copy, requestId) => sendMessageToMain('edit-layout', { id: copy, requestId }),
        }), showError, busy => { cloneButton.disabled = busy; });
        toolbar.append(button('Open overlay', () => sendMessageToMain('open-layout-overlay', { id })), cloneButton);
        const frame = document.createElement('iframe'); frame.id = 'spec'; frame.title = 'Layout overview'; frame.setAttribute('sandbox', ''); app.append(frame);
        app.classList.add('variables-overview');
        const variablesFrame = document.createElement('iframe'); variablesFrame.id = 'overview-variables'; variablesFrame.title = 'Variables';
        variablesFrame.setAttribute('sandbox', 'allow-scripts');
        const script = `const update = (${createOverviewTable.toString()})(document.getElementById('variables'), value => { parent.postMessage({type:'overview-copy', value}, '*'); return Promise.resolve(); });
            addEventListener('message', event => { if (event.source !== parent) return; if (event.data?.type === 'overview-rows' && Array.isArray(event.data.rows)) update(event.data.rows, event.data.code, event.data.content); if (event.data?.type === 'overview-theme' && event.data.variables) for (const [key, value] of Object.entries(event.data.variables)) if (/^--[a-z0-9-]+$/i.test(key) && typeof value === 'string') document.documentElement.style.setProperty(key, value); });
            parent.postMessage({type:'overview-ready'}, '*');`;
        variablesFrame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>body{font:14px system-ui;color:var(--color-text,#e8edf5);background:var(--color-surface,#202d40)}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{padding:4px;text-align:left;vertical-align:top;overflow-wrap:anywhere}button,summary{cursor:pointer}td button{margin-right:5px}details{margin:10px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere}.token.comment{color:#9aabae}.token.keyword,.token.tag,.token.selector{color:#e795d0}.token.string,.token.attr-value{color:#a9d78b}.token.function,.token.property{color:#8fc8ef}.token.number{color:#e5b67f}</style></head><body><section id="variables"></section><script>${script}<\/script></body></html>`;
        app.append(variablesFrame);
        let currentRows: ReturnType<typeof overviewRows> = [];
        let currentCode: OverviewCode | undefined;
        let currentContent: OverviewContent | undefined;
        updateOverviewTable = (rows, code, content) => { currentRows = rows; currentCode = code; currentContent = content; variablesFrame.contentWindow?.postMessage({ type: 'overview-rows', rows, code, content }, '*'); };
        updateOverviewTheme = theme => variablesFrame.contentWindow?.postMessage({ type: 'overview-theme', variables: theme?.variables ?? {} }, '*');
        window.addEventListener('message', event => {
            if (event.source !== variablesFrame.contentWindow) return;
            if (event.data?.type === 'overview-ready') { updateOverviewTable?.(currentRows, currentCode, currentContent); updateOverviewTheme?.(currentTheme); }
            if (event.data?.type === 'overview-copy' && typeof event.data.value === 'string') void Neutralino.clipboard.writeText(event.data.value).catch(showError);
        });
    }
}
async function refresh() {
    const stream = await storage.loadStream();
    const layout = stream.layouts[id];
    if (!layout) { showError('This layout is no longer available.'); return; }
    if (chat) {
        document.title = `${layout.name} conversation`;
        document.getElementById('title')!.textContent = document.title;
    } else setOverviewTitle(document, layout.name);
    if (!chat) stopVoice?.updateLayout({ name: layout.name, description: layout.description ?? '' });
    if (layout.readonly && !wasReadonly) stopVoice?.();
    wasReadonly = !!layout.readonly;
    setEditorReadonly(app, wasReadonly);
    const status = await storage.loadLayoutAgentStatus(id);
    document.getElementById('status')!.textContent = localError || (status.state === 'error' ? `Error: ${status.detail ?? 'Please retry.'}` : status.state === 'updating' ? 'Updating…' : 'Ready');
    if (chat) {
        try {
            const records = await readDebug(id);
            for (const category of ['editing', 'voice', 'activity'] as const) {
                const entries = records.filter(entry => entry.category === category || (category === 'voice' && entry.category === 'update')).sort((a, b) => (b.value.time ?? 0) - (a.value.time ?? 0));
                const target = document.getElementById(`debug-${category}`);
                if (target) {
                    const selected = category === 'editing' ? entries.slice(0, 1) : entries.slice(0, 50);
                    const text = selected.map(entry => JSON.stringify(entry.value, null, 2)).join('\n\n');
                    const truncated = text.length > 30000 || entries.length > selected.length && category !== 'editing';
                    target.textContent = entries.length ? text.slice(0, 30000) + (truncated ? '\n[Display truncated; additional content is hidden.]' : '') : category === 'activity' ? 'No editing activity yet.' : category === 'voice' ? 'Voice is inactive or no session has started.' : 'No context sent yet.';
                }
            }
        } catch {
            for (const category of ['editing', 'voice', 'activity']) { const target = document.getElementById(`debug-${category}`); if (target) target.textContent = 'Could not refresh context. Reopen this chat to retry.'; }
        }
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
        try {
            const response = JSON.parse(await Neutralino.storage.getData(`overview-${NL_PID}`));
            if (response.id === id) { overviewData = response.data; overviewVariables = response.variables; }
        } catch { /* Data is unavailable until the main process responds. */ }
        if (!closingEditor && !overviewRequestPending) {
            overviewRequestPending = true;
            void sendMessageToMain('overview-data', { id, pid: Number(NL_PID) }).finally(() => { overviewRequestPending = false; }).catch(() => {});
        }
        const spec = layoutOverview(layout, overviewData, false, true);
        const rows = overviewRows(layout, overviewData, overviewVariables);
        const content: OverviewContent = { images: layout.images ?? [], parameters: layout.parameters ?? [] };
        const rowsKey = JSON.stringify([rows, content, layout.formulaJavaScript, layout.cssTemplate, layout.htmlTemplate]);
        if (rowsKey !== lastRows) { lastRows = rowsKey; updateOverviewTable?.(rows, highlightOverviewCode(layout), content); }
        if (spec !== lastSpec) { lastSpec = spec; (document.getElementById('spec') as HTMLIFrameElement).srcdoc = currentTheme ? themedSpecification(spec, currentTheme) : spec; }
    }
    if (!openConfirmed && openRequest && /^[a-f0-9-]{36}$/.test(openRequest)) {
        await Neutralino.storage.setData(editorOpenResultKey(openRequest), JSON.stringify({ ok: true }));
        openConfirmed = true;
    }
}
Neutralino.events.on('ready', () => {
    renderShell();
    stopThemeWatch = watchClientDesignTheme(state => {
        currentTheme = buildClientTheme(state, id);
        applyDocumentTheme(document, currentTheme);
        updateOverviewTheme?.(currentTheme);
        lastSpec = undefined;
        void refresh().catch(showError);
    }, showError);
    void refresh().catch(showError);
    poll = setInterval(() => { void refresh().catch(showError); }, 500);
});
window.addEventListener('beforeunload', cleanupEditor);
