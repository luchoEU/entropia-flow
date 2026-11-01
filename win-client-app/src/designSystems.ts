import { initMacMenu } from './macMenu';
import { setupLiveVoice } from './liveVoiceControl';
import { applyDocumentTheme, buildClientTheme, designSystemSpecification, watchClientDesignTheme } from './clientDesignTheme';
import { designSystemChatUrl, designSystemHistoryButtons, setEditorReadonly, setupLayoutWindowChrome } from './layoutWindowChrome';
import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { OverlayDesignSystems, DEFAULT_SYSTEM_ID, type DesignState } from './overlayDesignSystems';
import { sendMessageToMain } from './messages';
import { readClientSettings, withInspectorEnabled } from './clientSettings';

initMacMenu(false);
Neutralino.init();
const native = { getData: (key: string) => Neutralino.storage.getData(key), setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string), getKeys: () => Neutralino.storage.getKeys() };
const manager = new OverlayDesignSystems(new StandaloneStorage(native, 'design-systems'));
const stream = new StandaloneStreamStorage(new StandaloneStorage(native, 'stream'));
const app = document.getElementById('app')!;
let localError = '';
const params = new URLSearchParams(location.search);
const requestedId = params.get('id');
const chat = params.get('mode') === 'chat';
const focused = !!requestedId;
let activeId = requestedId || DEFAULT_SYSTEM_ID;
let pendingActiveId: string | undefined;
let voiceSystemId: string | undefined;
let lastList = '';
let lastMessages = '';
let lastPreview = '';
let stopVoice: (() => void) | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let stopThemeWatch: (() => void) | undefined;
function send(type: string, payload: unknown) { return sendMessageToMain(type, payload, 'chrome-extension'); }
function error(value: unknown) { localError = value instanceof Error ? value.message : String(value); document.getElementById('status')!.textContent = localError; }
function button(label: string, action: () => void | Promise<void>): HTMLButtonElement {
    const element = document.createElement('button'); element.classList.add('flow-button'); element.textContent = label;
    element.addEventListener('click', () => { localError = ''; void Promise.resolve(action()).catch(error); }); return element;
}
async function openChat() {
    const settings = await readClientSettings();
    const url = designSystemChatUrl(activeId);
    await Neutralino.window.create(url, withInspectorEnabled({
        title: 'Design system conversation', width: 480, height: 650, minWidth: 300, minHeight: 300,
        center: true, hidden: false, exitProcessOnClose: true,
    } as any, settings));
}
function editControl<T extends HTMLElement>(element: T): T { element.dataset.editorEdit = ''; element.hidden = true; return element; }
function setup() {
    if (chat) document.body.classList.add('design-chat');
    else if (focused) document.documentElement.classList.add('design-focused');
    if (!chat) setupLayoutWindowChrome(document, app, {
        close: () => Neutralino.app.exit(),
        setDragRegion: async id => { await Neutralino.window.setDraggableRegion(id); },
        getSize: async () => { const size = await Neutralino.window.getSize(); return { width: size.width ?? 850, height: size.height ?? 760 }; },
        setSize: size => Neutralino.window.setSize(size),
        onError: error,
    }, { title: 'Overlay design systems', label: 'design systems', minWidth: 400, minHeight: 350, className: 'design-overlay' });
    app.classList.add('flow-panel', 'flow-text');
    const title = document.createElement('h1'); title.classList.add('flow-heading'); title.id = 'title'; title.hidden = focused && !chat; title.textContent = 'Overlay design systems'; app.append(title);
    const status = document.createElement('div'); status.id = 'status'; app.append(status);
    const notice = document.createElement('p'); notice.dataset.editorReadonly = ''; notice.hidden = true; notice.textContent = 'Read-only. Clone this design system to edit it.'; app.append(notice);
    if (!focused && !chat) {
    const toolbar = document.createElement('div'); toolbar.className = 'toolbar'; app.append(toolbar);
    toolbar.append(button('Create', async () => { const id = crypto.randomUUID(); pendingActiveId = id; await send('create-design-system', { id, name: 'New design system' }); }));
    const file = document.createElement('input'); file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true; app.append(file);
    toolbar.append(button('Import', () => file.click()));
    file.addEventListener('change', () => { const selected = file.files?.[0]; if (!selected) return; void selected.text().then(content => { const id = crypto.randomUUID(); pendingActiveId = id; return send('import-design-system', { id, content }); }).catch(error); file.value = ''; });
    const list = document.createElement('div'); list.id = 'systems'; list.className = 'system-list'; app.append(list);
    const trashTitle = document.createElement('h2'); trashTitle.textContent = 'Trash'; app.append(trashTitle);
    const trash = document.createElement('div'); trash.id = 'trash'; trash.className = 'system-list'; app.append(trash);
    const palettesTitle = document.createElement('h2'); palettesTitle.textContent = 'Layout palettes'; app.append(palettesTitle);
    const palettes = document.createElement('div'); palettes.id = 'palettes'; app.append(palettes);
    const editTitle = document.createElement('h2'); editTitle.id = 'edit-title'; app.append(editTitle);
    }
    if (!chat) {
        const actions = editControl(document.createElement('div')); actions.className = 'toolbar'; app.append(actions);
        const open = button('Open chat', openChat); open.id = 'open-chat'; actions.append(open);
        actions.append(...designSystemHistoryButtons(document, command => { localError = ''; void send(command, { id: activeId }).catch(error); }));
        actions.append(button('Clear conversation', () => send('clear-design-conversation', { id: activeId })));
        const voice = document.createElement('button'); voice.classList.add('flow-button'); voice.id = 'voice'; voice.textContent = 'Start voice'; actions.append(voice);
        const voiceStatus = document.createElement('div'); voiceStatus.setAttribute('role', 'status'); voiceStatus.textContent = 'Voice sends microphone audio and this conversation to Google while active.'; app.append(editControl(voiceStatus));
        stopVoice = setupLiveVoice(voice, voiceStatus, 'design', () => activeId, () => manager.conversation(activeId));
        const preview = document.createElement('iframe'); preview.id = 'design-preview'; preview.title = 'Design system overview'; preview.setAttribute('sandbox', ''); app.append(preview);
    }
    if (chat || !focused) {
        const messages = document.createElement('div'); messages.id = 'design-messages'; app.append(messages);
        const form = editControl(document.createElement('form')); const input = document.createElement('textarea'); input.id = 'input'; input.placeholder = 'Describe a design change…'; input.setAttribute('aria-label', 'Design system message');
        const submit = document.createElement('button'); submit.classList.add('flow-button'); submit.id = 'send'; submit.textContent = 'Send'; submit.type = 'submit'; form.append(input, submit);
        form.addEventListener('submit', event => { event.preventDefault(); const text = input.value.trim(); if (text) { localError = ''; input.value = ''; void send('design-agent-message', { id: activeId, input: text }).catch(error); } }); app.append(form);
    }
}
function populate(state: DesignState, layouts: Record<string, { name: string }>) {
    const systems = document.getElementById('systems')!; systems.replaceChildren();
    for (const system of Object.values(state.systems)) {
        const row = document.createElement('div'); row.className = 'system-row flow-panel';
        const name = document.createElement('strong'); name.textContent = `${system.name}${state.selectedId === system.id ? ' (selected)' : ''}${system.readonly ? ' · built-in' : ''}`; row.append(name);
        row.append(button('View', () => { activeId = system.id; lastList = ''; }), button('Use', () => send('select-design-system', { id: system.id })), button('Clone', async () => { const id = crypto.randomUUID(); pendingActiveId = id; await send('clone-design-system', { sourceId: system.id, id, name: `${system.name} copy` }); }), button('Export', async () => {
            const blob = new Blob([await manager.export(system.id)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${system.name.replace(/[^a-z0-9_-]+/gi, '-')}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        }));
        if (!system.readonly) row.append(button('Delete', async () => {
            if (activeId === system.id) activeId = DEFAULT_SYSTEM_ID;
            await send('delete-design-system', { id: system.id });
        }));
        systems.append(row);
    }
    const trash = document.getElementById('trash')!; trash.replaceChildren();
    for (const system of Object.values(state.trash)) {
        const row = document.createElement('div'); row.className = 'system-row flow-panel'; const name = document.createElement('strong'); name.textContent = system.name; row.append(name);
        row.append(button('Restore', () => send('restore-design-system', { id: system.id })), button('Delete permanently', () => send('permanently-delete-design-system', { id: system.id }))); trash.append(row);
    }
    const paletteBox = document.getElementById('palettes')!; paletteBox.replaceChildren();
    const selected = state.systems[state.selectedId] ?? state.systems[DEFAULT_SYSTEM_ID];
    for (const [id, layout] of Object.entries(layouts)) {
        const row = document.createElement('label'); row.className = 'palette-row'; row.textContent = layout.name;
        const select = document.createElement('select'); select.setAttribute('aria-label', `Palette for ${layout.name}`);
        for (const palette of selected.palettes) { const option = document.createElement('option'); option.value = palette.id; option.textContent = palette.name; select.append(option); }
        select.value = state.layoutPalettes[id] ?? selected.defaultPaletteId;
        select.addEventListener('change', () => { void send('set-layout-palette', { layoutId: id, paletteId: select.value }).catch(error); }); row.append(select); paletteBox.append(row);
    }
}
async function refresh() {
    const state = await manager.load(); const streamState = await stream.loadStream();
    const status = await manager.notice(); document.getElementById('status')!.textContent = localError || (status === 'Ready' ? '' : status) || '';
    if (pendingActiveId && state.systems[pendingActiveId]) { activeId = pendingActiveId; pendingActiveId = undefined; }
    if (!state.systems[activeId]) {
        if (focused || chat) { error('This design system is no longer available.'); return; }
        activeId = state.selectedId in state.systems ? state.selectedId : DEFAULT_SYSTEM_ID;
    }
    const key = JSON.stringify([state.systems, state.trash, state.selectedId, state.layoutPalettes, streamState.layouts, activeId]);
    if (!focused && !chat && key !== lastList) { lastList = key; populate(state, streamState.layouts); }
    const system = state.systems[activeId];
    setEditorReadonly(app, !!system.readonly);
    if (voiceSystemId !== activeId || system.readonly) { stopVoice?.(); voiceSystemId = activeId; }
    document.title = chat ? `${system.name} conversation` : system.name;
    document.getElementById('title')!.textContent = chat ? `${system.name} conversation` : system.name;
    const drag = document.getElementById('spec-drag-region'); if (drag) drag.textContent = system.name;
    const editTitle = document.getElementById('edit-title'); if (editTitle) editTitle.textContent = `${system.name} overview`;
    for (const id of ['input', 'send', 'undo', 'redo']) {
        const control = document.getElementById(id) as HTMLInputElement | HTMLButtonElement | null;
        if (control) control.disabled = !!system.readonly;
    }
    const voice = document.getElementById('voice') as HTMLButtonElement | null;
    if (voice) voice.disabled = !!system.readonly;
    const palette = system.palettes.find(item => item.id === system.defaultPaletteId)!;
    const customCss = Object.values(system.customComponents ?? {}).map(component => component.css).join('\n');
    const preview = designSystemSpecification('', system.name, { variables: palette.colors, css: `${system.css}\n${customCss}` }, undefined, system);
    const frame = document.getElementById('design-preview') as HTMLIFrameElement | null;
    if (frame && preview !== lastPreview) { lastPreview = preview; frame.srcdoc = preview; }
    const conversation = await manager.conversation(activeId); const messagesKey = JSON.stringify([activeId, conversation]);
    if (document.getElementById('design-messages') && messagesKey !== lastMessages) {
        lastMessages = messagesKey; const box = document.getElementById('design-messages')!; box.replaceChildren();
        for (const message of conversation) { const row = document.createElement('div'); row.className = `message ${message.role}`; const role = document.createElement('strong'); role.textContent = message.role === 'user' ? 'You' : message.role === 'assistant' ? 'Agent' : 'Note'; const text = document.createElement('span'); text.textContent = message.text; row.append(role, text); box.append(row); }
        box.scrollTop = box.scrollHeight;
    }
}
Neutralino.events.on('ready', () => { setup(); stopThemeWatch = watchClientDesignTheme(state => applyDocumentTheme(document, buildClientTheme(state)), error); void refresh().catch(error); timer = setInterval(() => { void refresh().catch(error); }, 500); });
window.addEventListener('beforeunload', () => { if (timer) clearInterval(timer); stopThemeWatch?.(); stopVoice?.(); });
