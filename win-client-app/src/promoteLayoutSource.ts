import { showPopupError } from './popupDiagnostics';
import { developmentCheckout, developmentClient, developmentNode } from './buildMode';
import targets from './builtinSourceTargets.json';

type Layout = { name: string; readonly?: boolean; clonedFrom?: string };
type Api = { layouts: Record<string, Layout>; exportLayout(id: string): Promise<string>; };

function commandArgument(value: string, windows: boolean): string {
    if (windows) {
        if (/["%\r\n!]/.test(value)) throw new Error('The development checkout path contains unsupported characters.');
        return `"${value}"`;
    }
    return `'${value.replace(/'/g, "'\\''")}'`;
}
const sourcePath = (target: typeof targets[number]) => target.client
    ? `${developmentCheckout}/win-client-app/src/${target.file}`
    : target.extension ? `${developmentCheckout}/chrome-extension/src/stream/${target.file}`
    : `${developmentCheckout}/chrome-extension/src/view/application/helpers/layout/${target.file}`;

/** Mount a development-only source action on a rendered Definition view. */
export function mountPromoteLayoutSource(root: HTMLElement, api: Api): void {
    if (!developmentClient || !developmentCheckout || !developmentNode) return;
    const toolbar = root.querySelector<HTMLElement>('.definition-toolbar');
    const cloneButton = toolbar?.querySelector<HTMLElement>('[data-stream-action="layout-clone"]');
    const id = cloneButton?.dataset.actionName;
    const layout = id ? api.layouts[id] : undefined;
    root.querySelectorAll('[data-cloned-from]').forEach(element => element.remove());
    const information = root.querySelector<HTMLDListElement>('.definition-section dl');
    if (information && layout?.clonedFrom) {
        const label = root.ownerDocument.createElement('dt'); label.dataset.clonedFrom = ''; label.textContent = 'Cloned from';
        const value = root.ownerDocument.createElement('dd'); value.dataset.clonedFrom = '';
        const origin = api.layouts[layout.clonedFrom];
        value.textContent = origin ? `${origin.name} (${layout.clonedFrom})` : layout.clonedFrom;
        information.append(label, value);
    }
    const existing = toolbar?.querySelector<HTMLButtonElement>('[data-promote-source]');
    if (existing && (existing.dataset.layout !== id || !layout || layout.readonly)) existing.remove();
    else if (existing) return;
    if (!toolbar || !id || !layout || layout.readonly) return;
    const button = root.ownerDocument.createElement('button');
    button.type = 'button'; button.className = 'flow-button'; button.dataset.promoteSource = ''; button.dataset.layout = id; button.textContent = 'Replace built-in source';
    button.onclick = () => { button.disabled = true; void chooseAndPromote(root.ownerDocument, id, layout.name, api).catch(error => showPopupError('Could not replace built-in source', error instanceof Error ? error.message : 'Source replacement failed.', 'layout-definition')).finally(() => { button.disabled = false; }); };
    toolbar.append(button);
}

async function chooseAndPromote(doc: Document, id: string, name: string, api: Api): Promise<void> {
    if (!developmentClient || !developmentCheckout || !developmentNode) throw new Error('Source replacement is unavailable in a release client.');
    const available: typeof targets = [];
    for (const target of targets) {
        if (!api.layouts[target.id]) continue;
        try { await Neutralino.filesystem.getStats(sourcePath(target)); available.push(target); } catch { /* Missing targets cannot be selected. */ }
    }
    if (!available.length) throw new Error('No supported built-in source files are available in this checkout.');
    const rootTarget = api.layouts[id]?.clonedFrom;
    let chosen = rootTarget && available.some(target => target.id === rootTarget) ? rootTarget : '';
    if (!chosen) {
    const dialog = doc.createElement('dialog');
    const form = doc.createElement('form'); form.method = 'dialog';
    const label = doc.createElement('label'); label.textContent = 'Built-in layout to replace: ';
    const select = doc.createElement('select'); select.setAttribute('aria-label', 'Built-in layout to replace');
    for (const target of available) { const option = doc.createElement('option'); option.value = target.id; option.textContent = api.layouts[target.id].name; select.append(option); }
    label.append(select); const cancel = doc.createElement('button'); cancel.type = 'submit'; cancel.value = 'cancel'; cancel.textContent = 'Cancel';
    const next = doc.createElement('button'); next.type = 'submit'; next.value = 'next'; next.textContent = 'Review';
    const note = doc.createElement('p'); note.textContent = 'Only built-ins with a supported source format are listed. Editable built-ins such as the Layout Chooser cannot be replaced here.';
    form.append(label, note, cancel, next); dialog.append(form); doc.body.append(dialog);
    chosen = await new Promise<string>(resolve => { dialog.addEventListener('close', () => resolve(dialog.returnValue === 'next' ? select.value : ''), { once: true }); dialog.showModal(); });
    dialog.remove();
    }
    if (!chosen) return;
    const target = available.find(item => item.id === chosen)!;
    const source = sourcePath(target);
    const before = await Neutralino.filesystem.readFile(source);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(before));
    const expectedHash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    const clone = JSON.parse(await api.exportLayout(id));
    const answer = await Neutralino.os.showMessageBox('Replace built-in source', `Replace ${api.layouts[chosen].name} with ${name}?\n\nSource: ${source}\n\nThis changes the project source. Rebuild to use the new definition.`, 'YES_NO' as Neutralino.os.MessageBoxChoice);
    if (answer !== 'YES') return;
    const temp = (await Neutralino.os.getPath('temp')).replace(/[\\/]+$/, '');
    const requestPath = `${temp}/entropia-promote-${crypto.randomUUID()}.json`;
    try {
        await Neutralino.filesystem.writeFile(requestPath, JSON.stringify({ target: chosen, expectedHash, clone }));
        const windows = NL_OS === 'Windows';
        const command = [developmentNode, `${developmentCheckout}/win-client-app/script/promote-layout.js`, requestPath].map(value => commandArgument(value, windows)).join(' ');
        const result = await Neutralino.os.execCommand(command);
        if (result.exitCode !== 0) throw new Error(result.stdErr?.trim() || 'Source replacement failed.');
        await Neutralino.os.showMessageBox('Built-in source updated', `${source}\n\nRebuild the client to use the updated definition.`);
    } finally { await Neutralino.filesystem.remove(requestPath).catch(() => {}); }
}
