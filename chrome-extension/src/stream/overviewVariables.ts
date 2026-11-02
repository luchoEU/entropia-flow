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
    const rows: OverviewRow[] = variables.map(v => ({ source: v.source, name: v.name, value: format(v.value), description: v.description ?? '', formula: v.formula, copyValue: format(v.value, false) }));
    const values = new Map<string, string[]>();
    const visit = (tokens: any[], contexts: any[]) => {
        for (const [type, name, , , children] of tokens) {
            if (!['name', '&', '{', '#', '^'].includes(type)) continue;
            const found = values.get(name) ?? [];
            const results = contexts.map(context => context.lookup(name));
            for (const value of results) { const text = format(value); if (!found.includes(text) && found.length < 5) found.push(text); }
            values.set(name, found);
            if (Array.isArray(children)) {
                const nested: any[] = [];
                for (let i = 0; i < contexts.length && nested.length < 50; i++) {
                    const value = results[i];
                    if (type === '^') { if (!value || (Array.isArray(value) && !value.length)) nested.push(contexts[i]); }
                    else if (Array.isArray(value)) { for (const item of value.slice(0, 50 - nested.length)) nested.push(contexts[i].push(item)); }
                    else if (value && typeof value === 'object') nested.push(contexts[i].push(value));
                    else if (value) nested.push(contexts[i]);
                }
                visit(children, nested);
            }
        }
    };
    for (const template of [layout.htmlTemplate, layout.cssTemplate]) {
        if (!template) continue;
        try { visit(Mustache.parse(template), data === undefined ? [] : [new (Mustache as any).Context(data)]); } catch { /* Incomplete templates remain editable. */ }
    }
    for (const [name, found] of values) if (!rows.some(row => row.name === name)) rows.push({ source: '', name, value: found.length ? found.join(', ') : 'Unavailable', description: '' });
    return rows;
}

export type OverviewContent = { images: { name: string; value: string; description?: string }[]; parameters: { name: string; value: string; description?: string }[] };
export type OverviewCode = { javascript: string; css: string; html: string };
export function highlightOverviewCode(layout: StreamSavedLayout): OverviewCode {
    const highlight = (source: string | undefined, language: string) => source ? Prism.highlight(source, Prism.languages[language], language) : '';
    return { javascript: highlight(layout.formulaJavaScript, 'javascript'), css: highlight(layout.cssTemplate, 'css'), html: highlight(layout.htmlTemplate, 'markup') };
}

export function createOverviewTable(container: HTMLElement, copy: (value: string) => Promise<void>) {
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
    const parameterSection = document.createElement('details'); const parameterSummary = document.createElement('summary'); parameterSummary.textContent = 'Parameters';
    const parameterContent = document.createElement('div'); parameterSection.append(parameterSummary, parameterContent); container.append(parameterSection);
    const codeBlocks = {} as Record<'javascript' | 'css' | 'html', HTMLElement>;
    for (const [key, label] of [['javascript', 'JavaScript'], ['css', 'CSS'], ['html', 'HTML']] as const) {
        const section = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = label;
        const pre = document.createElement('pre'); const code = document.createElement('code'); pre.append(code); section.append(summary, pre); container.append(section); codeBlocks[key] = code;
    }
    return (next: OverviewRow[], code?: OverviewCode, content?: OverviewContent) => {
        rows = next; draw();
        if (content && JSON.stringify(content) !== contentKey) {
            contentKey = JSON.stringify(content);
            imageContent.replaceChildren(); parameterContent.replaceChildren();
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
            if (!content.parameters.length) parameterContent.textContent = 'No parameters.';
            for (const item of content.parameters) {
                const entry = document.createElement('div'); const name = document.createElement('strong'); name.textContent = item.name;
                const value = document.createElement('span'); value.textContent = `: ${item.value}`; entry.append(name, value);
                if (item.description) { const description = document.createElement('p'); description.textContent = item.description; entry.append(description); }
                parameterContent.append(entry);
            }
        }
        if (code) for (const key of ['javascript', 'css', 'html'] as const) {
            if (code[key]) codeBlocks[key].innerHTML = code[key]; else codeBlocks[key].textContent = 'No source.';
        }
    };
}
