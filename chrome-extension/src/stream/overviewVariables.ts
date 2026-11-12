import Mustache from 'mustache';
import { overviewJavaScriptUsage } from './layoutJavaScriptUsage';
export { overviewJavaScriptUsage } from './layoutJavaScriptUsage';
import Prism from 'prismjs';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-css';
import type { StreamSavedLayout } from './data';

export type OverviewVariable = { source: string; name: string; value: unknown; description?: string; formula?: string };
export type OverviewRow = { source: string; name: string; value: string; description: string; formula?: string; copyValue?: string };

// Guidance is shown only for a missing reference; an existing user value always wins.
export const legacyModuleReferences: Record<string, string> = {
    crafterSourceError: 'Add the crafterStatus dependency and use crafterStatus.sourceError.',
    raw: 'Add the gameLogEvents dependency and use gameLogEvents.recentLines.',
    variableRows: 'Add the variablesCatalog dependency and use variablesCatalog.rows.',
    streamVariables: 'Add the variablesCatalog dependency and use variablesCatalog.values.',
    streamVariableMetadata: 'Add the variablesCatalog dependency and use variablesCatalog.metadata.',
    hunterItemsOutput: 'Add the hunterItems dependency and use hunterItems.selectedOutput.',
    hunterItemsError: 'Add the hunterItems dependency and use hunterItems.selectedError.',
    inventorySourceError: 'Add the inventoryChanges dependency and use inventoryChanges.inventorySourceError.',
    traderSourceError: 'Add the traderInventory dependency and use traderInventory.sourceError.',
    traderAuction: 'Add the traderInventory dependency and use traderInventory.legacyAuction.',
    traderAuctionError: 'Add the traderInventory dependency and use traderInventory.legacyAuctionError.',
    backDark: 'Add the overlayAppearance dependency and use overlayAppearance.backDark.',
    logoUrl: 'Add the overlayAppearance dependency and use overlayAppearance.logoUrl.',
    layoutNavigation: 'Restore or enable the layoutNavigation module to access layout navigation.',
    deltaItems: 'Add the inventoryChanges dependency and use inventoryChanges.deltaItems.filter(item => !item.excluded).',
    loot: 'Add the gameLogSummary dependency and use gameLogSummary.lootTotals.',
    kills: 'Add the gameLogSummary dependency and use gameLogSummary.killGroups.',
    team: 'Add the gameLogSummary dependency and use gameLogSummary.teamSummary.',
    tier: 'Add the gameLogSummary dependency and use gameLogSummary.tierLevels.',
    skill: 'Add the gameLogSummary dependency and use gameLogSummary.skillGains.',
    global: 'Add the gameLogEvents dependency and use gameLogEvents.globalEvents.',
    trade: 'Add the gameLogEvents dependency and use gameLogEvents.tradeEvents.',
    event: 'Add the gameLogEvents dependency and use gameLogEvents.systemEvents.',
    enhancerBroken: 'Add the gameLogEvents dependency and use gameLogEvents.brokenEnhancers.',
    inventoryTime: 'Add the currentInventory dependency and use currentInventory.snapshotTime.',
    inventoryAvatarName: 'Add the currentInventory dependency and use currentInventory.snapshotAvatar.',
    items: 'Add the currentInventory dependency and use currentInventory.itemRows.',
    inventoryMarkups: 'Add the inventorySettings dependency and use inventorySettings.markupSettings.',
    message: 'Add the accountStatus dependency and use accountStatus.statusMessage.',
    avatar: 'Add the accountStatus dependency and use accountStatus.accountAvatar.',
};
for (const name of ['delta', 'deltaBackColor', 'deltaWord']) legacyModuleReferences[name] = `Add the inventoryChanges dependency and use inventoryChanges.${name}.`;
for (const name of ['deltaNoMarkup', 'deltaWithMarkup']) legacyModuleReferences[name] = `Add the inventoryChanges dependency and use Number(inventoryChanges.${name}).toFixed(2) to retain the former formatting.`;
for (const name of ['attackMissesYou', 'criticalInflicted', 'criticalTaken', 'damageDeflected', 'damageInflicted', 'damageTaken', 'energyMatterResource', 'killsStats', 'lootStats', 'mineralResource', 'pickUp', 'playerWasKilled', 'reducedCritical', 'reducedPiercingDamage', 'selfHeal', 'targetDodgedAttack', 'targetEvadedAttack', 'targetJammedAttack', 'targetOutOfRange', 'universalAmmo', 'vehicleDamage', 'vehicleRepaired', 'youDodgedAttack', 'youEvadedAttack', 'youHealed', 'youMissed', 'youRepaired', 'youRevived', 'youWereHealed', 'youWereKilled']) legacyModuleReferences[name] = `Add the gameLogStats dependency and use gameLogStats.statistics.${name}.`;


function format(value: unknown, bounded = true): string {
    if (value === undefined) return 'Unavailable';
    try {
        const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
        return bounded && text.length > 256 ? `${text.slice(0, 256)}…` : text;
    } catch { return '[Unable to display value]'; }
}

/** Show used root variables, not properties of structured values. */
export function overviewRows(layout: StreamSavedLayout, data?: Record<string, any>, variables: OverviewVariable[] = [], overlayState?: Record<string, unknown>): OverviewRow[] {
    const usage = overviewJavaScriptUsage(layout.formulaJavaScript);
    const clickState = new Set<string>();
    if (layout.htmlTemplate && typeof document !== 'undefined') {
        const template = document.createElement('template'); template.innerHTML = layout.htmlTemplate;
        for (const element of Array.from(template.content.querySelectorAll('input[data-state-input], textarea[data-state-input]'))) {
            const key = element.getAttribute('data-state-input')?.trim() ?? '';
            if (/^[A-Za-z_$][\w$]*$/.test(key)) clickState.add(key);
        }
        for (const element of Array.from(template.content.querySelectorAll('[data-state-key], [data-state-clear]'))) {
            const names = [element.getAttribute('data-state-key') ?? '', ...(element.getAttribute('data-state-clear') ?? '').split(',')];
            for (const name of names) {
                const key = name.trim();
                if (/^[A-Za-z_$][\w$]*$/.test(key)) clickState.add(key);
            }
        }
        for (const element of Array.from(template.content.querySelectorAll('[data-click]'))) {
            const action = element.getAttribute('data-click')?.trim() ?? '';
            if (!action.startsWith('set:')) continue;
            for (const part of action.slice(4).split(/[;&]/)) {
                const assignment = part.trim().replace(/^set:/, ''); const index = assignment.indexOf('=');
                if (index < 0) continue;
                const key = assignment.slice(0, index).trim();
                if (/^[A-Za-z_$][\w$]*$/.test(key)) clickState.add(key);
            }
        }
    }
    const referenced = new Set<string>();
    const roots = variables.filter(variable => !variable.name.includes('.') && variable.source !== 'image');
    const builtins = new Set(['undefined', 'NaN', 'Infinity', 'Math', 'Date', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'RegExp', 'Error', 'TypeError', 'Map', 'Set', 'Promise', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'console', 'globalThis', 'window', 'self', 'eval', 'Function']);
    for (const name of usage.names) {
        const root = name.split('.')[0];
        if (root && !builtins.has(root)) referenced.add(root);
    }
    type Frame = { context: any; parent?: Frame };
    const has = (view: any, name: string) => {
        const parts = name.split('.'); let value = view;
        for (let i = 0; i < parts.length; i++) {
            if (value == null || !(parts[i] in Object(value))) return false;
            value = value[parts[i]];
        }
        return true;
    };
    const visit = (tokens: any[], frames: Frame[], atRoot: boolean) => {
        for (const [type, name, , , children] of tokens) {
            if (!['name', '&', '{', '#', '^'].includes(type)) continue;
            const root = name.split('.')[0];
            if (name !== '.' && root) {
                if (atRoot) referenced.add(root);
                for (const frame of frames) {
                    let owner: Frame | undefined = frame;
                    while (owner && !has(owner.context.view, name)) owner = owner.parent;
                    if (owner && !owner.parent) referenced.add(root);
                }
            }
            if (!Array.isArray(children)) continue;
            const nested: Frame[] = [];
            for (const frame of frames) {
                if (nested.length >= 50) break;
                const value = frame.context.lookup(name);
                if (type === '^') { if (!value || (Array.isArray(value) && !value.length)) nested.push(frame); }
                else if (Array.isArray(value)) for (const item of value.slice(0, 50 - nested.length)) nested.push({ context: frame.context.push(item), parent: frame });
                else if (value && typeof value === 'object') nested.push({ context: frame.context.push(value), parent: frame });
                else if (value) nested.push(frame);
            }
            visit(children, nested, false);
        }
    };
    for (const template of [layout.htmlTemplate, layout.cssTemplate]) {
        if (!template) continue;
        try { visit(Mustache.parse(template), data === undefined ? [] : [{ context: new (Mustache as any).Context(data) }], true); } catch { /* Incomplete templates remain editable. */ }
    }
    const rows: OverviewRow[] = [];
    for (const v of roots) {
        const source = v.source || 'unknown';
        if ((source !== 'local' && !referenced.has(v.name)) || rows.some(row => row.name === v.name && row.source === source)) continue;
        rows.push({ source, name: v.name, value: format(v.value), description: v.description ?? '', formula: v.formula, copyValue: format(v.value, false) });
    }
    for (const name of Object.keys(overlayState ?? {})) if (referenced.has(name)) clickState.add(name);
    for (const name of clickState) {
        const value = overlayState && Object.prototype.hasOwnProperty.call(overlayState, name) ? overlayState[name] : undefined;
        const existing = rows.find(row => row.name === name && row.source === 'local');
        if (existing) { existing.value = format(value); existing.copyValue = format(value, false); }
        else rows.push({ source: 'local', name, value: format(value), description: '', copyValue: format(value, false) });
    }
    for (const name of referenced) {
        if (rows.some(row => row.name === name)) continue;
        const image = (name === 'image' || name === 'img') && variables.some(v => v.source === 'image' && v.name.startsWith(`${name}.`));
        const value = data?.[name];
        const builtin = (name === 'layoutCatalog' || name === 'layoutSnapshots') ? 'stream:layouts'
            : layout.builtinDataSources?.includes('commonVariables') && (name === 'streamVariables' || name === 'streamVariableMetadata' || name === 'variableRows') ? 'builtin:commonVariables' : undefined;
        rows.push({ source: image && value !== undefined ? 'image' : builtin ?? 'unknown', name, value: format(value), description: value === undefined && !Object.prototype.hasOwnProperty.call(data ?? {}, name) ? legacyModuleReferences[name] ?? '' : '', copyValue: format(value, false) });
    }
    return rows;
}

export type OverviewContent = { information?: { name?: string; editable?: boolean; description: string; author: string; lastModified: string; roles: string; dependencies: string; resizeMode?: string }; usageUncertain?: boolean; overlayContext?: string; images: { name: string; value: string; description?: string }[] };
export type OverviewCode = { javascript: string; css: string; html: string };
export function highlightOverviewCode(layout: StreamSavedLayout): OverviewCode {
    const highlight = (source: string | undefined, language: string) => source ? Prism.highlight(source, Prism.languages[language], language) : '';
    return { javascript: highlight(layout.formulaJavaScript, 'javascript'), css: highlight(layout.cssTemplate, 'css'), html: highlight(layout.htmlTemplate, 'markup') };
}

export function createOverviewTable(container: HTMLElement, copy: (value: string) => Promise<void>, rename?: (name: string) => Promise<void>, assignAuthor?: () => Promise<void>) {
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
    const overlayNotice = document.createElement('p'); variablesSection.append(overlayNotice);
    const usageNotice = document.createElement('p'); usageNotice.setAttribute('role', 'status'); usageNotice.hidden = true; variablesSection.append(usageNotice);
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
        rows = next; overlayNotice.textContent = content?.overlayContext ?? ''; usageNotice.hidden = !content?.usageUncertain; usageNotice.textContent = content?.usageUncertain ? 'Some variable usage could not be determined from the layout code.' : ''; draw();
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
                const detail = document.createElement('dd'); detail.textContent = String(value);
                if (label === 'author' && content.information.editable && assignAuthor) {
                    const button = document.createElement('button'); button.type = 'button'; button.textContent = '👤'; button.title = 'Set author to my avatar'; button.style.cssText = 'background:transparent;border:0;color:inherit;padding:0'; button.setAttribute('aria-label', 'Set author to my avatar');
                    const error = document.createElement('span'); error.setAttribute('role', 'alert');
                    button.addEventListener('click', () => { button.disabled = true; error.textContent = ''; void assignAuthor().catch(failure => { error.textContent = failure instanceof Error ? failure.message : String(failure); }).finally(() => { button.disabled = false; }); });
                    detail.append(' ', button, error);
                }
                informationContent.append(term, detail);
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
