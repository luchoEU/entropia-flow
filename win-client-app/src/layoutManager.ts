import { initMacMenu } from './macMenu';
import { applyDocumentTheme, buildClientTheme, watchClientDesignTheme } from './clientDesignTheme';
import { StandaloneStorage } from './standaloneStorage';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { sendMessageToMain } from './messages';
import { requestEditorOpen } from './editorOpen';
import { CloneOutcomeUnknown, OverviewClone } from './overviewClone';

initMacMenu(false);
Neutralino.init();
const native = { getData: (key: string) => Neutralino.storage.getData(key), setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string), getKeys: () => Neutralino.storage.getKeys() };
const storage = new StandaloneStreamStorage(new StandaloneStorage(native, 'stream'));
const app = document.getElementById('app')!;
let localError = '';
let cloning = false;
let last = ''; let timer: ReturnType<typeof setInterval> | undefined;
let stopThemeWatch: (() => void) | undefined;
function send(type: string, payload: unknown, destination = 'chrome-extension') { return sendMessageToMain(type, payload, destination); }
function error(value: unknown) { localError = value instanceof Error ? value.message : String(value); document.getElementById('status')!.textContent = localError; }
function button(label: string, action: () => void | Promise<void>): HTMLButtonElement {
    const element = document.createElement('button'); element.classList.add('flow-button'); element.textContent = label;
    element.addEventListener('click', () => { localError = ''; void Promise.resolve(action()).catch(error); }); return element;
}
async function cloneLayout(sourceId: string): Promise<void> {
    if (cloning) return;
    const copyId = crypto.randomUUID();
    const api = {
        read: (key: string) => Neutralino.storage.getData(key),
        remove: (key: string) => Neutralino.storage.setData(key, null!),
        sleep: (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
    };
    const controller = new OverviewClone(async () => {
        const unknown = 'The copy could not be confirmed. Check layout management before retrying.';
        try {
            await requestEditorOpen(copyId, crypto.randomUUID(), { ...api,
                send: (id, requestId) => send('clone-layout-from-overview', { sourceId, id, requestId }, 'entropia-flow-client'),
            }, 15000, unknown);
        } catch (cause) {
            if (cause instanceof Error && cause.message === unknown) throw new CloneOutcomeUnknown(unknown);
            throw cause;
        }
        return copyId;
    }, id => requestEditorOpen(id, crypto.randomUUID(), { ...api,
        send: (next, requestId) => send('edit-layout', { id: next, requestId }, 'entropia-flow-client'),
    }), message => error(new Error(message)), busy => { cloning = busy; });
    await controller.run();
}
function setup() {
    app.classList.add('flow-panel', 'flow-text');
    const heading = document.createElement('h1'); heading.classList.add('flow-heading'); heading.textContent = 'Layouts'; app.append(heading);
    const status = document.createElement('div'); status.id = 'status'; app.append(status);
    const toolbar = document.createElement('div'); toolbar.className = 'toolbar'; app.append(toolbar);
    toolbar.append(button('New layout', () => send('create-layout-editor', {}, 'entropia-flow-client')));
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.json,application/json'; input.hidden = true; app.append(input);
    toolbar.append(button('Import', () => input.click()));
    input.addEventListener('change', () => { const selected = input.files?.[0]; if (!selected) return; void selected.text().then(content => send('import-layout', { id: crypto.randomUUID(), content })).catch(error); input.value = ''; });
    const list = document.createElement('div'); list.id = 'layouts'; list.className = 'system-list'; app.append(list);
    const title = document.createElement('h2'); title.textContent = 'Trash'; app.append(title);
    const trash = document.createElement('div'); trash.id = 'trash'; trash.className = 'system-list'; app.append(trash);
}
async function refresh() {
    const state = await storage.loadStream();
    const notice = await storage.loadLayoutManagerNotice(); document.getElementById('status')!.textContent = localError || notice;
    const key = JSON.stringify([state.layouts, state.trashLayouts]); if (key === last) return; last = key;
    const list = document.getElementById('layouts')!; list.replaceChildren();
    for (const [id, layout] of Object.entries(state.layouts)) {
        const row = document.createElement('div'); row.className = 'system-row flow-panel'; const name = document.createElement('strong'); name.textContent = `${layout.name}${layout.readonly ? ' · built-in' : ''}`; row.append(name);
        row.append(button('Open overlay', () => send('open-layout-overlay', { id }, 'entropia-flow-client')));
        row.append(button(layout.readonly ? 'View Definition' : 'Edit', () => send('edit-layout', { id }, 'entropia-flow-client')));
        row.append(button('Clone', () => cloneLayout(id)), button('Export', async () => {
            const blob = new Blob([await storage.exportLayout(id)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${layout.name.replace(/[^a-z0-9_-]+/gi, '-')}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        }));
        if (!layout.readonly) row.append(button('Delete', () => send('delete-layout', { id })));
        list.append(row);
    }
    const trash = document.getElementById('trash')!; trash.replaceChildren();
    for (const [id, layout] of Object.entries(state.trashLayouts ?? {})) {
        const row = document.createElement('div'); row.className = 'system-row flow-panel'; const name = document.createElement('strong'); name.textContent = layout.name; row.append(name);
        row.append(button('Restore', () => send('restore-layout', { id })), button('Delete permanently', () => send('permanently-delete-layout', { id }))); trash.append(row);
    }
}
Neutralino.events.on('ready', () => { setup(); stopThemeWatch = watchClientDesignTheme(state => applyDocumentTheme(document, buildClientTheme(state)), error); void refresh().catch(error); timer = setInterval(() => { void refresh().catch(error); }, 500); });
window.addEventListener('beforeunload', () => { if (timer) clearInterval(timer); stopThemeWatch?.(); });
