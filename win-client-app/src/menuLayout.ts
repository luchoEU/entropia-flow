import { MAP_LAYOUT_ID } from './miningMap';
import { MINING_LAYOUT_ID } from './miningReader';
import { MINING_RESOURCES_ID } from './miningResources';
import { MENU_HTML_TEMPLATE, MENU_CSS_TEMPLATE } from '../../chrome-extension/src/stream/chooserTemplate';
import huntingLayout from '../../chrome-extension/src/view/application/helpers/layout/hunt.entropiaflow.layout.json';
import globalsLayout from '../../chrome-extension/src/view/application/helpers/layout/globals.entropiaflow.layout.json';
import skillsLayout from '../../chrome-extension/src/view/application/helpers/layout/skills.entropiaflow.layout.json';
import lootLayout from '../../chrome-extension/src/view/application/helpers/layout/loot.entropiaflow.layout.json';
import hunterItemsLayout from '../../chrome-extension/src/view/application/helpers/layout/hunter-items.entropiaflow.layout.json';
export { MENU_HTML_TEMPLATE, MENU_CSS_TEMPLATE };
const roleIndependentBuiltins = [huntingLayout, globalsLayout, skillsLayout, lootLayout, hunterItemsLayout];
/** Customized and unknown layouts retain role state synchronization. */
export function isRoleIndependentBuiltin(layout: { formulaJavaScript?: string; htmlTemplate?: string; cssTemplate?: string; state?: Record<string, unknown> }, instance?: Record<string, unknown>): boolean {
    if (!instance || Object.prototype.hasOwnProperty.call(instance, 'activeOverlayRole')) return false;
    if (layout.state && Object.prototype.hasOwnProperty.call(layout.state, 'activeOverlayRole')) return false;
    if ([layout.formulaJavaScript, layout.htmlTemplate, layout.cssTemplate].some(value => typeof value === 'string' && value.includes('activeOverlayRole'))) return false;
    return roleIndependentBuiltins.some(builtin => layout.formulaJavaScript === builtin.formulaJavaScript && layout.htmlTemplate === builtin.htmlTemplate && layout.cssTemplate === builtin.cssTemplate);
}
/// Menu Layout — extracted from render.ts so menuTest.ts can share templates + logic

const PREFIX_LAYOUT_ID = 'entropiaflow.client.';
const OCR_LAYOUT_ID = PREFIX_LAYOUT_ID + 'ocr';
export const SKILL_SCANNER_LAYOUT_ID = PREFIX_LAYOUT_ID + 'skill-scanner';
const BUILTIN_LAYOUT_IDS = new Set([OCR_LAYOUT_ID, SKILL_SCANNER_LAYOUT_ID, MINING_LAYOUT_ID, MINING_RESOURCES_ID, MAP_LAYOUT_ID, ...['chooser', 'default', 'hunt', 'mining', 'angler', 'fish-catalog', 'clock', 'loot', 'globals', 'skills', 'received-damage', 'inventory', 'variables', 'refined', 'history', 'design-systems', 'backgrounds', 'modules'].map(id => `entropiaflow.${id}`)]);

export const UNAVAILABLE_LAYOUT_ID = PREFIX_LAYOUT_ID + 'unavailable';
export const WAITING_LAYOUT_ID = PREFIX_LAYOUT_ID + 'waiting';
/** The loading view is transient and must not replace the window's real target. */
export class LayoutTargetTracker {
    private requested?: string;
    constructor(private held = false) {}
    reset(): void { this.requested = undefined; }
    release(): void { this.held = false; }
    hasAnnounced(layoutId: string): boolean { return this.requested === layoutId; }
    shouldAnnounce(layoutId: string): boolean {
        if (this.held || layoutId === WAITING_LAYOUT_ID || layoutId === this.requested) return false;
        this.requested = layoutId; return true;
    }
}
export const MENU_LAYOUT_ID = UNAVAILABLE_LAYOUT_ID;
export const DESIGN_LAYOUT_ID = 'entropiaflow.design-systems';
export const MODULES_LAYOUT_ID = 'entropiaflow.modules';

/** Serialize settings writes while discarding choices superseded before saving. */
export class LayoutSelectionWriter<T extends object> {
    private tail: Promise<void> = Promise.resolve();
    private revisions = new Map<keyof T, number>();
    constructor(private readonly read: () => Promise<T>, private readonly write: (settings: T) => Promise<void>) {}
    cancel(field: keyof T): void { this.revisions.set(field, (this.revisions.get(field) ?? 0) + 1); }
    save<K extends keyof T>(field: K, value: T[K]): Promise<void> {
        const revision = (this.revisions.get(field) ?? 0) + 1;
        this.revisions.set(field, revision);
        const current = () => this.revisions.get(field) === revision;
        const operation = this.tail.then(async () => {
            if (!current()) return;
            const settings = await this.read();
            if (!current()) return;
            await this.write({ ...settings, [field]: value });
        });
        this.tail = operation.catch(() => {});
        return operation;
    }
}

/** Resolve any selected purpose without silently replacing an unavailable selection. */
export function resolvePurposeLayout(layouts: Record<string, { name?: string; author?: string; purpose?: string }>, selected: string, purpose: string) {
    const options = Object.entries(layouts).filter(([, layout]) => layout.purpose === purpose)
        .map(([id, layout]) => ({ id, label: `${layout.name || id} - ${layout.author?.trim() || 'Unknown author'}` }));
    const found = !!selected && options.some(option => option.id === selected);
    return { options, selected: found ? selected : (options[0]?.id ?? ''), unavailable: !!selected && !found };
}
export function isChooserDefinition(layout?: { purpose?: string }): boolean {
    return layout?.purpose === 'chooser';
}
export function resolveChooserLayout(id: string | undefined, layouts: Record<string, { purpose?: string }>): { id: string; unavailable: boolean } {
    const result = resolvePurposeLayout(layouts, id ?? '', 'chooser');
    return { id: result.selected || UNAVAILABLE_LAYOUT_ID, unavailable: result.unavailable || !result.selected };
}

export function chooserSettingsChoices(layouts: Record<string, { name?: string; author?: string; purpose?: string }>, selected: string) {
    const result = resolvePurposeLayout(layouts, selected, 'chooser');
    if (!result.selected) result.options.unshift({ id: '', label: 'Select a chooser layout' });
    return result;
}

/** A layout retains its role when cloned or transferred with its template. */
export function customizationLayoutChoices(layouts: Record<string, { name?: string; author?: string; purpose?: string }>, selected: string, kind: 'chat' | 'definition') {
    const purpose = kind === 'chat' ? 'customization-chat' : 'layout-definition';
    return resolvePurposeLayout(layouts, selected, purpose);
}

export function replaceRemoteLayouts<T>(current: Record<string, T>, incoming: Record<string, T>): Record<string, T> {
    return { ...Object.fromEntries(Object.entries(current).filter(([id]) => id.startsWith(PREFIX_LAYOUT_ID))), ...incoming };
}

export function canRefreshMenu(id: string, layoutData: unknown): boolean {
    return id === MENU_LAYOUT_ID && layoutData != null;
}

export function resolveAvailableLayout(id: string, layouts: Record<string, unknown>): string {
    return layouts[id] ? id : MENU_LAYOUT_ID;
}

export function resizeMenuViewport(doc: Document, size: { width: number; height: number }): void {
    if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) return;
    const stream = doc.getElementById('stream');
    const root = stream?.querySelector<HTMLElement>('.layout-root');
    const menu = root?.querySelector<HTMLElement>('.menu-container');
    if (!stream || !root || !menu) return;
    for (const element of [stream, root, menu]) {
        element.style.width = `${size.width}px`;
        element.style.height = `${size.height}px`;
    }
    menu.style.minHeight = '0';
    menu.style.maxHeight = 'none';
}

/** Remove the obsolete built-in rule from existing chooser copies. */
export function normalizeChooserControls(css: string): string {
    return css.replace(/#entropia-flow-client-minimize,\s*#entropia-flow-client-layout,\s*#entropia-flow-client-menu,\s*#entropia-flow-client-next,\s*#entropia-flow-client-background\s*\{\s*display:\s*none\s*!important;\s*\}/, '');
}

/** Design-system management expressed as an editable layout and generic actions. */
export function designSystemLayout() {
    return {
        name: 'Design systems', author: 'Entropia Flow', lastModified: 0,
        description: 'Manage overlay design systems.', readonly: false, stared: false, purpose: 'normal' as const,
        resizeMode: 'reflow' as const,
        formulaJavaScript: `
var data = typeof designSystemData === 'object' && designSystemData ? designSystemData : {};
var query = typeof designSearch === 'string' ? designSearch.toLowerCase() : '';
var systems = (Array.isArray(data.systems) ? data.systems : []).filter(function(item) { return !query || String(item.name).toLowerCase().indexOf(query) >= 0; }).map(function(item) { return { id:item.id, name:item.name, readonly:item.readonly, selected:item.id === data.selectedId }; });
var trash = (Array.isArray(data.trash) ? data.trash : []).filter(function(item) { return !query || String(item.name).toLowerCase().indexOf(query) >= 0; });
return { designView:{ systems:systems, trash:trash, notice:data.notice || '', search:typeof designSearch === 'string' ? designSearch : '' } };
`,
        htmlTemplate: `<section class="menu-container flow-panel flow-text"><div class="menu-header"><input class="menu-search flow-text" aria-label="Filter design systems" placeholder="Filter design systems…" data-state-input="designSearch" value="{{designView.search}}"><button class="flow-button" data-stream-action="design-create">New design system</button><button class="flow-button" data-stream-action="design-import">Import</button></div><div class="menu-body"><div role="status">{{designView.notice}}</div><div class="manage-list">{{#designView.systems}}<div class="manage-row"><span class="manage-name">{{name}}{{#selected}} · selected{{/selected}}</span><button class="flow-button" data-stream-action="design-select" data-action-name="{{id}}">Use</button><button class="flow-button" data-stream-action="design-view" data-action-name="{{id}}">View</button>{{^readonly}}<button class="flow-button" data-stream-action="design-edit" data-action-name="{{id}}">Edit</button>{{/readonly}}<button class="flow-button" data-stream-action="design-clone" data-action-name="{{id}}">Clone</button><button class="flow-button" data-stream-action="design-export" data-action-name="{{id}}">Export</button>{{^readonly}}<button class="flow-button" data-stream-action="design-delete" data-action-name="{{id}}">Trash</button>{{/readonly}}</div>{{/designView.systems}}{{#designView.trash}}<div class="manage-row"><span class="manage-name">{{name}}</span><button class="flow-button" data-stream-action="design-restore" data-action-name="{{id}}">Restore</button><button class="flow-button" data-stream-action="design-purge" data-action-name="{{id}}">Delete permanently</button></div>{{/designView.trash}}</div></div></section>`,
        cssTemplate: MENU_CSS_TEMPLATE + '\n.menu-container { width: 100%; height: 100%; min-height: 0; max-height: none; }',
    };
}

/** Standalone shared formula module management. */
export function modulesLayout() {
    return {
        name: 'Modules', author: 'Entropia Flow', lastModified: 0,
        description: 'Manage shared formula modules.', roles: ['design'], readonly: true, stared: false, purpose: 'normal' as const, resizeMode: 'reflow' as const,
        formulaJavaScript: `
var modules = typeof moduleSources !== 'undefined' && Array.isArray(moduleSources) ? moduleSources : [];
var query = typeof moduleSearch === 'string' ? moduleSearch.toLowerCase() : '';
var selected = typeof moduleSelection === 'string' ? moduleSelection : '';
var found = modules.filter(function(m) { return m.id === selected; })[0];
var item = selected === '@new' ? {id:'',name:'',description:'',author:'',source:'',help:'',dependencies:[]} : found;
if (item) { var copy = {}; for (var key in item) copy[key] = item[key]; item = copy; ['name','id','description','author','source','help'].forEach(function(k) { var drafts = {name:typeof moduleDraftName === 'string' ? moduleDraftName : null,id:typeof moduleDraftId === 'string' ? moduleDraftId : null,description:typeof moduleDraftDescription === 'string' ? moduleDraftDescription : null,author:typeof moduleDraftAuthor === 'string' ? moduleDraftAuthor : null,source:typeof moduleDraftSource === 'string' ? moduleDraftSource : null,help:typeof moduleDraftHelp === 'string' ? moduleDraftHelp : null}; if (drafts[k] !== null) item[k] = drafts[k]; }); }
var modified = item && typeof item.lastModified === 'number' ? new Date(item.lastModified).toISOString() : 'Not recorded';
var info = typeof moduleManagerInfo === 'object' && moduleManagerInfo ? moduleManagerInfo : {};
var errors = info.errors || {};
return { moduleView: { search: typeof moduleSearch === 'string' ? moduleSearch : '', list: modules.filter(function(m) { return !query || (m.name+' '+m.id+' '+(m.description || '')).toLowerCase().indexOf(query) >= 0; }).map(function(m) { return { id:m.id, name:m.name, description:m.description, error:errors[m.id] }; }), editing: !!item, modified:modified, variables:info.variables || [], originalId:selected === '@new' ? '' : selected, item:item, isNew:selected === '@new', dependencies:typeof moduleDraftDependencies === 'string' ? moduleDraftDependencies : item && item.dependencies ? item.dependencies.join(', ') : '', error:item ? errors[item.id] : '' } };
`,
        htmlTemplate: `<section class="menu-container flow-panel flow-text"><div class="menu-header"><input class="menu-search flow-text" aria-label="Filter modules" placeholder="Filter modules…" data-state-input="moduleSearch" value="{{moduleView.search}}"><button class="flow-button" data-state-clear="moduleDraftName,moduleDraftId,moduleDraftDescription,moduleDraftAuthor,moduleDraftSource,moduleDraftHelp,moduleDraftDependencies" data-state-key="moduleSelection" data-state-value="@new">New module</button></div><div class="menu-body"><div role="alert">{{streamActionError}}</div>{{^moduleView.editing}}<div class="manage-list">{{#moduleView.list}}<div class="manage-row"><span class="manage-name">{{name}} <small>{{id}} {{description}}</small> <span role="status">{{error}}</span></span><button class="flow-button" data-state-clear="moduleDraftName,moduleDraftId,moduleDraftDescription,moduleDraftAuthor,moduleDraftSource,moduleDraftHelp,moduleDraftDependencies" data-state-key="moduleSelection" data-state-value="{{id}}" aria-label="Edit {{name}}">Edit</button><button class="flow-button" data-stream-action="module-delete" data-action-name="{{id}}" aria-label="Delete {{name}}">Delete</button></div>{{/moduleView.list}}</div>{{/moduleView.editing}}{{#moduleView.editing}}<div class="module-editor"><h2>{{#moduleView.isNew}}New module{{/moduleView.isNew}}{{^moduleView.isNew}}Edit {{moduleView.item.name}}{{/moduleView.isNew}}</h2><p role="status">{{moduleView.error}}</p><label>Name <input data-module-field="name" data-state-input="moduleDraftName" value="{{moduleView.item.name}}"></label><label>ID <input data-module-field="id" data-state-input="moduleDraftId" value="{{moduleView.item.id}}"></label><label>Description <input data-module-field="description" data-state-input="moduleDraftDescription" value="{{moduleView.item.description}}"></label><label>Author <input data-module-field="author" data-state-input="moduleDraftAuthor" value="{{moduleView.item.author}}"></label><p>Last modified: {{moduleView.modified}}</p><label>Dependencies <input data-module-field="dependencies" data-state-input="moduleDraftDependencies" value="{{moduleView.dependencies}}" placeholder="Comma-separated module IDs"></label><label>JavaScript source <textarea data-module-field="source" data-state-input="moduleDraftSource" rows="14">{{moduleView.item.source}}</textarea></label><details><summary>Available variables</summary><ul>{{#moduleView.variables}}<li><code>{{name}}</code> — {{source}} {{description}}</li>{{/moduleView.variables}}</ul></details><label>Help <textarea data-module-field="help" data-state-input="moduleDraftHelp" rows="5">{{moduleView.item.help}}</textarea></label><button class="flow-button" data-stream-action="module-save" data-action-name="{{moduleView.originalId}}">Save</button><button class="flow-button" data-state-clear="moduleDraftName,moduleDraftId,moduleDraftDescription,moduleDraftAuthor,moduleDraftSource,moduleDraftHelp,moduleDraftDependencies" data-state-key="moduleSelection" data-state-value="">Cancel</button></div>{{/moduleView.editing}}</div></section>`,
        cssTemplate: MENU_CSS_TEMPLATE + '\n.menu-container{width:100%;height:100%;min-height:0;max-height:none}.module-editor{display:grid;gap:8px}.module-editor label{display:grid;gap:3px}.module-editor input,.module-editor textarea{width:100%;box-sizing:border-box}.module-editor textarea{font-family:monospace}',
    };
}

export async function startManagementSession(clear: () => Promise<void>, refresh: () => void): Promise<void> {
    await clear();
    refresh();
}

export interface MenuState {
    activeRole: string;
    searchQuery: string;
    managing?: boolean;
    manageSearch?: string;
    trashing?: boolean;
    designing?: boolean;
    designSearch?: string;
}

export interface MenuDataInput {
    layouts: Record<string, { name: string; author?: string; description?: string; roles?: string[]; readonly?: boolean }>;
    roles?: string[];
    favorites?: Record<string, string[]>;
    trashLayouts?: Record<string, { name: string }>;
    notice?: string;
    menuSize?: { width: number; height: number };
    designSystems?: Record<string, { name: string; readonly?: boolean }>;
    designTrash?: Record<string, { name: string }>;
    selectedDesignId?: string;
    designNotice?: string;
}

export function buildMenuData(menuState: MenuState, data: MenuDataInput, standalone = false) {
    const { activeRole } = menuState;
    const designing = standalone && menuState.designing === true;
    const trashing = standalone && !designing && menuState.managing === true && menuState.trashing === true;
    const managing = standalone && !designing && menuState.managing === true && !trashing;
    const choosing = !managing && !trashing && !designing;
    const searchQuery = designing ? menuState.designSearch ?? '' : (managing || trashing) ? menuState.manageSearch ?? '' : menuState.searchQuery;
    const normalizedQuery = searchQuery.toLowerCase();
    const favList = data.favorites?.[activeRole] || [];
    const showFav = true;

    const layouts = Object.entries(data.layouts)
        .filter(([k,]) => !k.startsWith(PREFIX_LAYOUT_ID) || k === OCR_LAYOUT_ID || k === SKILL_SCANNER_LAYOUT_ID || k === MINING_LAYOUT_ID || k === MINING_RESOURCES_ID)
        .filter(([id, l]) => {
            if (managing || activeRole === 'all') return true;
            if (l.roles?.length) return l.roles.includes(activeRole);
            if (id === 'entropiaflow.default') return false;
            if (id === 'entropiaflow.inventory-change') return ['crafter', 'hunter', 'fishing', 'miner'].includes(activeRole);
            if (['entropiaflow.hunt', 'entropiaflow.loot', 'entropiaflow.globals'].includes(id)) return activeRole === 'hunter';
            if (id === 'entropiaflow.skills') return activeRole === 'hunter' || activeRole === 'pilot';
            if (id === 'entropiaflow.received-damage') return activeRole === 'pilot';
            if (id === MINING_LAYOUT_ID || id === MINING_RESOURCES_ID || id === MAP_LAYOUT_ID) return activeRole === 'miner';
            if (['entropiaflow.trader-owned-items', 'entropiaflow.trader-auction', 'entropiaflow.refined'].includes(id)) return activeRole === 'trader';
            if (['entropiaflow.inventory', 'entropiaflow.history'].includes(id)) return activeRole === 'collector';
            if (['entropiaflow.client.ocr', 'entropiaflow.client.skill-scanner'].includes(id)) return activeRole === 'tools';
            if (['entropiaflow.chooser', 'entropiaflow.variables', 'entropiaflow.layout-definition', 'entropiaflow.layout-conversation', 'entropiaflow.backgrounds', 'entropiaflow.design-systems', MODULES_LAYOUT_ID].includes(id)) return activeRole === 'design';
            return activeRole === 'tools';
        })
        .filter(([id]) => !managing || !id.startsWith(PREFIX_LAYOUT_ID))
        .map(([id, l]) => ({ id, name: BUILTIN_LAYOUT_IDS.has(id) ? l.name.replace(/^Entropia Flow\s+/, '') : l.name, author: BUILTIN_LAYOUT_IDS.has(id) ? 'Entropia Flow' : l.author || '', description: l.description || '', readonly: !!l.readonly }))
        .filter(l => !normalizedQuery || l.name.toLowerCase().includes(normalizedQuery))
        .sort((a, b) => {
            const aFav = favList.includes(a.id), bFav = favList.includes(b.id);
            if (!managing && aFav !== bFav) return aFav ? -1 : 1;
            return a.name.localeCompare(b.name);
        })
        .map(l => ({ ...l, isFav: favList.includes(l.id), showFav }));

    const roleIcons: Record<string, string> = { miner: '⛏️', hunter: '🎯', pilot: '🚀', fishing: '🎣', trader: '💰', collector: '📦', crafter: '⚒️', advanced: '⚙️', design: '🎨', tools: '🛠️' };
    const roleLabels: Record<string, string> = { fishing: 'Fisher', advanced: 'Legacy' };
    const roleIds = [...new Set([...(data.roles ?? []), 'pilot', 'collector', 'miner', 'design', 'tools'])];
    const roles = [
        { id: 'all', label: 'All', icon: '', isActive: activeRole === 'all' },
        ...roleIds.map(r => ({ id: r, label: roleLabels[r] ?? r.charAt(0).toUpperCase() + r.slice(1), icon: roleIcons[r] ?? '', isActive: r === activeRole }))
    ].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));

    const trash = Object.entries(data.trashLayouts ?? {}).map(([id, layout]) => ({ id, name: layout.name }))
        .filter(layout => !normalizedQuery || layout.name.toLowerCase().includes(normalizedQuery))
        .sort((a, b) => a.name.localeCompare(b.name));
    const designs = Object.entries(data.designSystems ?? {}).map(([id, system]) => ({ id, name: system.name, readonly: !!system.readonly, selected: id === data.selectedDesignId }))
        .filter(system => !normalizedQuery || system.name.toLowerCase().includes(normalizedQuery)).sort((a, b) => a.name.localeCompare(b.name));
    const designTrash = Object.entries(data.designTrash ?? {}).map(([id, system]) => ({ id, name: system.name }))
        .filter(system => !normalizedQuery || system.name.toLowerCase().includes(normalizedQuery)).sort((a, b) => a.name.localeCompare(b.name));
    const menuSize = data.menuSize;
    const hasMenuSize = !!menuSize && Number.isFinite(menuSize.width) && Number.isFinite(menuSize.height) && menuSize.width > 0 && menuSize.height > 0;
    return { layouts, roles, searchQuery, standalone, managing, trashing, designing, choosing, designs, designTrash, hasDesignTrash: Object.keys(data.designTrash ?? {}).length > 0, designNotice: data.designNotice ?? '', trash, hasTrash: Object.keys(data.trashLayouts ?? {}).length > 0, notice: data.notice ?? '', hasMenuSize,
        menuWidth: hasMenuSize ? Math.round(menuSize!.width) : undefined,
        menuHeight: hasMenuSize ? Math.round(menuSize!.height) : undefined };

}

/** Select from the same role and ordering as the chooser, independent of its search. */
export function nextLayoutCycle(data: MenuDataInput, role: string, current: string): { visible: boolean; next: string | undefined } {
    const layouts = buildMenuData({ activeRole: role, searchQuery: '' }, data).layouts;
    const favorites = layouts.filter(layout => layout.isFav);
    if (favorites.length === 1) return { visible: false, next: undefined };
    const cycle = favorites.length ? favorites : layouts;
    if (!cycle.length) return { visible: false, next: undefined };
    const index = cycle.findIndex(layout => layout.id === current);
    return { visible: true, next: cycle[(index + 1) % cycle.length].id };
}

export function resolveManagementAction(
    data: DOMStringMap | Record<string, string>,
    layouts: Record<string, { name: string }>,
    newId: () => string = () => crypto.randomUUID(),
    now: () => number = () => Date.now(),
): { type: string; payload: Record<string, unknown>; destination?: string } | undefined {
    const { open, view, edit, clone, export: exportId, delete: deleteId, restore, purge } = data;
    if (open) return { type: 'select-layout', payload: { id: open } };
    if (view || edit) return { type: 'edit-layout', payload: { id: view || edit }, destination: 'entropia-flow-client' };
    if (clone) return { type: 'clone-layout', payload: { sourceId: clone, id: newId(), name: `${layouts[clone]?.name || 'Layout'} copy`, lastModified: now() } };
    if (exportId) return { type: 'export', payload: { id: exportId } };
    if (deleteId) return { type: 'delete-layout', payload: { id: deleteId } };
    if (restore) return { type: 'restore-layout', payload: { id: restore } };
    if (purge) return { type: 'permanently-delete-layout', payload: { id: purge } };
    return undefined;
}

export function runManagementAction(
    action: { type: string; payload: Record<string, unknown>; destination?: string },
    handlers: { select(id: string): void; export(id: string): void; command(type: string, payload: Record<string, unknown>, destination?: string): void },
): void {
    if (action.type === 'select-layout') handlers.select(action.payload.id as string);
    else if (action.type === 'export') handlers.export(action.payload.id as string);
    else handlers.command(action.type, action.payload, action.destination);
}

export function resolveDesignAction(
    data: DOMStringMap | Record<string, string>, systems: Record<string, { name: string }>,
    newId: () => string = () => crypto.randomUUID(),
): { type: string; payload: Record<string, unknown>; destination?: string } | undefined {
    const { designUse, designView, designEdit, designClone, designExport, designDelete, designRestore, designPurge } = data;
    if (designUse) return { type: 'select-design-system', payload: { id: designUse } };
    if (designView || designEdit) return { type: 'open-design-system', payload: { id: designView || designEdit }, destination: 'entropia-flow-client' };
    if (designClone) return { type: 'clone-design-system', payload: { sourceId: designClone, id: newId(), name: `${systems[designClone]?.name || 'Design system'} copy` } };
    if (designExport) return { type: 'export-design-system', payload: { id: designExport } };
    if (designDelete) return { type: 'delete-design-system', payload: { id: designDelete } };
    if (designRestore) return { type: 'restore-design-system', payload: { id: designRestore } };
    if (designPurge) return { type: 'permanently-delete-design-system', payload: { id: designPurge } };
    return undefined;
}
