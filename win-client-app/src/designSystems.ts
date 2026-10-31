import { applyDocumentTheme, buildClientTheme, watchClientDesignTheme } from './clientDesignTheme';
import { setupLayoutWindowChrome } from './layoutWindowChrome';
import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { OverlayDesignSystems, DEFAULT_SYSTEM_ID, type DesignState } from './overlayDesignSystems';
import { sendMessageToMain } from './messages';

Neutralino.init();
const native = { getData: (key: string) => Neutralino.storage.getData(key), setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string), getKeys: () => Neutralino.storage.getKeys() };
const manager = new OverlayDesignSystems(new StandaloneStorage(native, 'design-systems'));
const stream = new StandaloneStreamStorage(new StandaloneStorage(native, 'stream'));
const app = document.getElementById('app')!;
let localError = '';
const requestedId = new URLSearchParams(location.search).get('id');
let activeId = requestedId || DEFAULT_SYSTEM_ID;
let scrollToRequested = !!requestedId;
let pendingActiveId: string | undefined;
let lastList = '';
let lastMessages = '';
let lastPreview = '';
let recognition: any;
let timer: ReturnType<typeof setInterval> | undefined;
let stopThemeWatch: (() => void) | undefined;
function send(type: string, payload: unknown) { return sendMessageToMain(type, payload, 'chrome-extension'); }
function error(value: unknown) { localError = value instanceof Error ? value.message : String(value); document.getElementById('status')!.textContent = localError; }
function button(label: string, action: () => void | Promise<void>): HTMLButtonElement {
    const element = document.createElement('button'); element.classList.add('flow-button'); element.textContent = label;
    element.addEventListener('click', () => { localError = ''; void Promise.resolve(action()).catch(error); }); return element;
}
function setupVoice(voice: HTMLButtonElement) {
    const Speech = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Speech) { voice.disabled = true; voice.title = 'Voice input is unavailable in this browser'; return; }
    recognition = new Speech();
    recognition.onresult = (event: any) => {
        const input = Array.from(event.results as ArrayLike<any>).map((result: any) => result[0].transcript).join(' ').trim();
        if (input) void send('design-agent-message', { id: activeId, input }).catch(error);
    };
    recognition.onerror = (event: any) => error(event.error || 'Voice input failed');
    recognition.onend = () => { voice.textContent = 'Start voice'; voice.dataset.listening = ''; };
    voice.addEventListener('click', () => { if (voice.dataset.listening) recognition.stop(); else { recognition.start(); voice.dataset.listening = 'yes'; voice.textContent = 'Stop voice'; } });
}
function setup() {
    setupLayoutWindowChrome(document, app, {
        close: () => Neutralino.app.exit(),
        setDragRegion: async id => { await Neutralino.window.setDraggableRegion(id); },
        getSize: async () => { const size = await Neutralino.window.getSize(); return { width: size.width ?? 850, height: size.height ?? 760 }; },
        setSize: size => Neutralino.window.setSize(size),
        onError: error,
    }, { title: 'Overlay design systems', label: 'design systems', minWidth: 400, minHeight: 350, className: 'design-overlay' });
    app.classList.add('flow-panel', 'flow-text');
    const title = document.createElement('h1'); title.classList.add('flow-heading'); title.textContent = 'Overlay design systems'; app.append(title);
    const status = document.createElement('div'); status.id = 'status'; app.append(status);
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
    const actions = document.createElement('div'); actions.className = 'toolbar'; app.append(actions);
    actions.append(button('Undo', () => send('undo-design-system', { id: activeId })), button('Redo', () => send('redo-design-system', { id: activeId })), button('Clear conversation', () => send('clear-design-conversation', { id: activeId })));
    const voice = document.createElement('button'); voice.classList.add('flow-button'); voice.id = 'voice'; voice.textContent = 'Start voice'; actions.append(voice); setupVoice(voice);
    const preview = document.createElement('iframe'); preview.id = 'design-preview'; preview.title = 'Design system specification'; preview.setAttribute('sandbox', ''); app.append(preview);
    const messages = document.createElement('div'); messages.id = 'design-messages'; app.append(messages);
    const form = document.createElement('form'); const input = document.createElement('textarea'); input.id = 'input'; input.placeholder = 'Describe a design change…'; input.setAttribute('aria-label', 'Design system message');
    const submit = document.createElement('button'); submit.classList.add('flow-button'); submit.id = 'send'; submit.textContent = 'Send'; submit.type = 'submit'; form.append(input, submit);
    form.addEventListener('submit', event => { event.preventDefault(); const text = input.value.trim(); if (text) { localError = ''; input.value = ''; void send('design-agent-message', { id: activeId, input: text }).catch(error); } }); app.append(form);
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
    const status = await manager.notice(); document.getElementById('status')!.textContent = localError || status || 'Ready';
    if (pendingActiveId && state.systems[pendingActiveId]) { activeId = pendingActiveId; pendingActiveId = undefined; }
    if (!state.systems[activeId]) activeId = state.selectedId in state.systems ? state.selectedId : DEFAULT_SYSTEM_ID;
    const key = JSON.stringify([state.systems, state.trash, state.selectedId, state.layoutPalettes, streamState.layouts, activeId]);
    if (key !== lastList) { lastList = key; populate(state, streamState.layouts); }
    const system = state.systems[activeId]; document.getElementById('edit-title')!.textContent = `${system.name} specification and conversation`;
    if (scrollToRequested) { scrollToRequested = false; document.getElementById('edit-title')!.scrollIntoView({ block: 'start' }); }
    (document.getElementById('input') as HTMLTextAreaElement).disabled = !!system.readonly;
    (document.getElementById('send') as HTMLButtonElement).disabled = !!system.readonly;
    (document.getElementById('voice') as HTMLButtonElement).disabled = !!system.readonly || !recognition;
    const palette = system.palettes.find(item => item.id === system.defaultPaletteId)!;
    const style = Object.entries(palette.colors).map(([name, value]) => `${name}:${value};`).join('');
    const customCss = Object.values(system.customComponents ?? {}).map(component => component.css).join('\n');
    const preview = `<style>:root{${style}}${system.css}\n${customCss}</style>${system.specification}`;
    if (preview !== lastPreview) { lastPreview = preview; (document.getElementById('design-preview') as HTMLIFrameElement).srcdoc = preview; }
    const conversation = await manager.conversation(activeId); const messagesKey = JSON.stringify([activeId, conversation]);
    if (messagesKey !== lastMessages) {
        lastMessages = messagesKey; const box = document.getElementById('design-messages')!; box.replaceChildren();
        for (const message of conversation) { const row = document.createElement('div'); row.className = `message ${message.role}`; const role = document.createElement('strong'); role.textContent = message.role === 'user' ? 'You' : message.role === 'assistant' ? 'Agent' : 'Note'; const text = document.createElement('span'); text.textContent = message.text; row.append(role, text); box.append(row); }
        box.scrollTop = box.scrollHeight;
    }
}
Neutralino.events.on('ready', () => { setup(); stopThemeWatch = watchClientDesignTheme(state => applyDocumentTheme(document, buildClientTheme(state)), error); void refresh().catch(error); timer = setInterval(() => { void refresh().catch(error); }, 500); });
window.addEventListener('beforeunload', () => { if (timer) clearInterval(timer); stopThemeWatch?.(); recognition?.stop(); });
