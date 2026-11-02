import Mustache from 'mustache';
import Prism from 'prismjs';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-css';
import type { StreamSavedLayout } from './data';

export type OverviewVariable = { source: string; name: string; value: unknown; description?: string; formula?: string };
export type OverviewRow = { source: string; name: string; value: string; description: string; formula?: string; copyValue?: string };

function format(value: unknown, bounded = true): string {
    if (value === undefined) return 'Unavailable';
    try {
        const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
        return bounded && text.length > 256 ? `${text.slice(0, 256)}…` : text;
    } catch { return '[Unable to display value]'; }
}

/** Combine source metadata with the template's nested and missing references. */
export function overviewRows(layout: StreamSavedLayout, data?: Record<string, any>, variables: OverviewVariable[] = []): OverviewRow[] {
    const rows: OverviewRow[] = variables.filter(v => v.source !== 'image').map(v => ({ source: v.source, name: v.name, value: format(v.value), description: v.description ?? '', formula: v.formula, copyValue: format(v.value, false) }));
    type Frame = { context: any; source: string; parent?: Frame };
    const values = new Map<string, Map<string, string[]>>();
    const hasPath = (view: any, name: string): boolean => {
        if (name === '.') return true;
        const parts = name.split('.'); let current = view;
        for (let i = 0; i < parts.length; i++) {
            if (current == null) return false;
            if (i === parts.length - 1 && !(parts[i] in Object(current))) return false;
            current = current[parts[i]];
        }
        return parts.length > 1 || (view !== null && typeof view === 'object');
    };
    const sourceFor = (frame: Frame, name: string, value: unknown): string => {
        if (value === undefined) return '';
        let owner: Frame | undefined = frame;
        while (owner && !hasPath(owner.context.view, name)) owner = owner.parent;
        if (!owner) return '';
        if (owner.parent || name === '.') return owner.source;
        const candidates = variables.filter(v => name === v.name || name.startsWith(`${v.name}.`));
        if (!candidates.length) return '';
        const longest = Math.max(...candidates.map(v => v.name.length));
        const sources = new Set(candidates.filter(v => v.name.length === longest).map(v => v.source));
        return sources.size === 1 ? [...sources][0] : '';
    };
    const visit = (tokens: any[], frames: Frame[]) => {
        for (const [type, name, , , children] of tokens) {
            if (!['name', '&', '{', '#', '^'].includes(type)) continue;
            const groups = values.get(name) ?? new Map<string, string[]>();
            const results = frames.map(frame => frame.context.lookup(name));
            for (let i = 0; i < frames.length; i++) {
                const source = sourceFor(frames[i], name, results[i]);
                const found = groups.get(source) ?? []; const text = format(results[i]);
                if (!found.includes(text) && found.length < 5) found.push(text);
                groups.set(source, found);
            }
            values.set(name, groups);
            if (Array.isArray(children)) {
                const nested: Frame[] = [];
                for (let i = 0; i < frames.length && nested.length < 50; i++) {
                    const frame = frames[i]; const value = results[i]; const source = sourceFor(frame, name, value);
                    if (type === '^') { if (!value || (Array.isArray(value) && !value.length)) nested.push(frame); }
                    else if (Array.isArray(value)) { for (const item of value.slice(0, 50 - nested.length)) nested.push({ context: frame.context.push(item), source, parent: frame }); }
                    else if (value && typeof value === 'object') nested.push({ context: frame.context.push(value), source, parent: frame });
                    else if (value) nested.push(frame);
                }
                visit(children, nested);
            }
        }
    };
    for (const template of [layout.htmlTemplate, layout.cssTemplate]) {
        if (!template) continue;
        try { visit(Mustache.parse(template), data === undefined ? [] : [{ context: new (Mustache as any).Context(data), source: '' }]); } catch { /* Incomplete templates remain editable. */ }
    }
    for (const [name, groups] of values) {
        if (!groups.size) groups.set('', []);
        for (const [resolvedSource, found] of groups) {
            const image = variables.find(v => v.source === 'image' && v.name === name && (!found.length || found.some(value => value !== 'Unavailable')));
            const source = resolvedSource || (image ? 'image' : '');
            if (rows.some(row => row.name === name && row.source === source)) continue;
            rows.push({ source, name, value: found.length ? found.join(', ') : image ? format(image.value) : 'Unavailable', description: image?.description ?? '' });
        }
    }
    return rows;
}

export type OverviewContent = { information?: { name?: string; editable?: boolean; description: string; author: string; lastModified: string; roles: string; dependencies: string; resizeMode?: string }; images: { name: string; value: string; description?: string }[] };
export type OverviewCode = { javascript: string; css: string; html: string };
export function highlightOverviewCode(layout: StreamSavedLayout): OverviewCode {
    const highlight = (source: string | undefined, language: string) => source ? Prism.highlight(source, Prism.languages[language], language) : '';
    return { javascript: highlight(layout.formulaJavaScript, 'javascript'), css: highlight(layout.cssTemplate, 'css'), html: highlight(layout.htmlTemplate, 'markup') };
}

export function createOverviewTable(container: HTMLElement, copy: (value: string) => Promise<void>, rename?: (name: string) => Promise<void>) {
    const informationSection = document.createElement('details');
    const informationTitle = document.createElement('summary'); informationTitle.textContent = 'Information';
    const informationContent = document.createElement('dl'); informationSection.append(informationTitle, informationContent); container.append(informationSection);
    let editing = false; let saving = false; let savedName = ''; let editable = false;
    const nameTerm = document.createElement('dt'); nameTerm.textContent = 'Name';
    const nameDetail = document.createElement('dd'); nameDetail.style.cssText = 'display:flex;align-items:center;gap:.4em';
    const drawName = () => {
        nameDetail.replaceChildren();
        if (editing && editable) {
            const input = document.createElement('input'); input.value = savedName; input.style.cssText = 'flex:1;min-width:0;font-family:inherit;font-size:1em;font-weight:inherit;line-height:inherit;color:inherit;background:transparent;border:0;padding:0'; input.setAttribute('aria-label', 'Layout name');
            const confirm = document.createElement('button'); confirm.type = 'button'; confirm.textContent = '✓'; confirm.style.cssText = 'background:transparent;border:0;color:inherit;padding:0;flex:none'; confirm.setAttribute('aria-label', 'Confirm layout name');
            const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = '✕'; cancel.style.cssText = 'background:transparent;border:0;color:inherit;padding:0;flex:none'; cancel.setAttribute('aria-label', 'Cancel layout name');
            const error = document.createElement('span'); error.setAttribute('role', 'alert');
            const finish = async () => {
                if (saving || !rename) return;
                saving = true; input.disabled = confirm.disabled = cancel.disabled = true; error.textContent = '';
                try { await rename(input.value); savedName = input.value; editing = false; drawName(); nameDetail.querySelector('button')?.focus(); }
                catch (failure) { error.textContent = failure instanceof Error ? failure.message : String(failure); input.disabled = confirm.disabled = cancel.disabled = false; input.focus(); }
                finally { saving = false; }
            };
            const discard = () => { if (!saving) { editing = false; drawName(); nameDetail.querySelector('button')?.focus(); } };
            confirm.addEventListener('click', () => { void finish(); }); cancel.addEventListener('click', discard);
            input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void finish(); } else if (event.key === 'Escape') { event.preventDefault(); discard(); } });
            nameDetail.append(input, confirm, cancel, error); input.focus();
        } else {
            const text = document.createElement('span'); text.textContent = savedName; text.style.minWidth = '0'; nameDetail.append(text);
            if (editable && rename) { const button = document.createElement('button'); button.type = 'button'; button.textContent = '✎'; button.style.cssText = 'background:transparent;border:0;color:inherit;padding:0;flex:none'; button.setAttribute('aria-label', 'Edit layout name'); button.addEventListener('click', () => { editing = true; drawName(); }); nameDetail.append(button); }
        }
    };
    const variablesSection = document.createElement('details');
    const title = document.createElement('summary'); title.textContent = 'Variables'; variablesSection.append(title);
    const search = document.createElement('input'); search.type = 'search'; search.placeholder = 'Filter variables'; search.setAttribute('aria-label', 'Filter variables');
    const status = document.createElement('p'); status.setAttribute('role', 'status');
    const table = document.createElement('table'); const head = document.createElement('thead'); const header = document.createElement('tr');
    const body = document.createElement('tbody');
    let rows: OverviewRow[] = []; let sort: keyof OverviewRow = 'name'; let ascending = true; let contentKey = '';
    const columns: (keyof OverviewRow)[] = ['source', 'name', 'value', 'description'];
    const draw = () => {
        const filter = search.value.toLocaleLowerCase();
        const shown = rows.filter(row => columns.some(key => (row[key] ?? '').toLocaleLowerCase().includes(filter)))
            .sort((a, b) => (a[sort] ?? '').localeCompare(b[sort] ?? '') * (ascending ? 1 : -1));
        body.replaceChildren();
        for (const row of shown) {
            const tr = document.createElement('tr');
            for (const key of columns) {
                const td = document.createElement('td');
                if (key === 'value') {
                    const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Copy'; button.setAttribute('aria-label', `Copy value of ${row.name}`);
                    button.addEventListener('click', () => { void copy(row.copyValue ?? row.value).catch(() => { status.textContent = 'Could not copy the value.'; }); }); td.append(button);
                }
                const text = document.createElement('span'); text.textContent = row[key] ?? ''; if (key === 'value' && row.formula) text.title = row.formula; td.append(text); tr.append(td);
            }
            body.append(tr);
        }
        status.textContent = !rows.length ? 'No variables are available or referenced.' : !shown.length ? 'No variables match the filter.' : '';
    };
    for (const key of columns) { const th = document.createElement('th'); const button = document.createElement('button'); button.type = 'button'; button.textContent = key[0].toUpperCase() + key.slice(1); button.addEventListener('click', () => { ascending = sort === key ? !ascending : true; sort = key; draw(); }); th.append(button); header.append(th); }
    head.append(header); table.append(head, body); search.addEventListener('input', draw); variablesSection.append(search, status, table); container.append(variablesSection);
    const imageSection = document.createElement('details'); const imageSummary = document.createElement('summary'); imageSummary.textContent = 'Images';
    const imageContent = document.createElement('div'); imageSection.append(imageSummary, imageContent); container.append(imageSection);
    const codeBlocks = {} as Record<'javascript' | 'css' | 'html', HTMLElement>;
    for (const [key, label] of [['javascript', 'JavaScript'], ['css', 'CSS'], ['html', 'HTML']] as const) {
        const section = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = label;
        const pre = document.createElement('pre'); const code = document.createElement('code'); pre.append(code); section.append(summary, pre); container.append(section); codeBlocks[key] = code;
    }
    return (next: OverviewRow[], code?: OverviewCode, content?: OverviewContent) => {
        rows = next; draw();
        if (content && JSON.stringify(content) !== contentKey) {
            contentKey = JSON.stringify(content);
            for (const child of Array.from(informationContent.children)) if (child !== nameTerm && child !== nameDetail) child.remove();
            if (content.information?.name !== undefined) {
                savedName = content.information.name; editable = !!content.information.editable;
                if (!editable) editing = false;
                if (nameTerm.parentNode !== informationContent) informationContent.prepend(nameTerm, nameDetail);
                if (!editing) drawName();
            }
            if (content.information) for (const [label, value] of Object.entries(content.information)) {
                if (label === 'name' || label === 'editable') continue;
                const term = document.createElement('dt'); term.textContent = ({ description: 'Description', author: 'Author', lastModified: 'Last modified', roles: 'Roles', dependencies: 'Dependencies', resizeMode: 'Resize mode' } as Record<string, string>)[label] ?? label;
                const detail = document.createElement('dd'); detail.textContent = String(value); informationContent.append(term, detail);
            }
            imageContent.replaceChildren();
            if (!content.images.length) imageContent.textContent = 'No images.';
            for (const item of content.images) {
                const entry = document.createElement('div'); const name = document.createElement('strong'); name.textContent = item.name; entry.append(name);
                const status = document.createElement('span'); status.textContent = 'Unavailable';
                if (/^(?:data:image\/(?:png|jpeg|gif|webp|svg\+xml);|https?:\/\/)/i.test(item.value)) {
                    const img = document.createElement('img'); img.alt = item.name; img.style.cssText = 'display:block;max-width:160px;max-height:100px;object-fit:contain';
                    img.addEventListener('error', () => { img.remove(); status.hidden = false; }); status.hidden = true; img.src = item.value; entry.append(img);
                }
                entry.append(status); if (item.description) { const description = document.createElement('p'); description.textContent = item.description; entry.append(description); }
                imageContent.append(entry);
            }

        }
        if (code) for (const key of ['javascript', 'css', 'html'] as const) {
            if (code[key]) codeBlocks[key].innerHTML = code[key]; else codeBlocks[key].textContent = 'No source.';
        }
    };
}
