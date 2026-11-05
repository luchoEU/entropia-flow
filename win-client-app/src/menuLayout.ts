/// Menu Layout — extracted from render.ts so menuTest.ts can share templates + logic

const PREFIX_LAYOUT_ID = 'entropiaflow.client.';
const OCR_LAYOUT_ID = PREFIX_LAYOUT_ID + 'ocr';
const BUILTIN_LAYOUT_IDS = new Set([OCR_LAYOUT_ID, ...['default', 'hunt', 'loot', 'globals', 'skills', 'inventory', 'variables', 'refined', 'history', 'design-systems', 'backgrounds'].map(id => `entropiaflow.${id}`)]);

export const MENU_LAYOUT_ID = PREFIX_LAYOUT_ID + 'menu';
export const DESIGN_LAYOUT_ID = 'entropiaflow.design-systems';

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

export const MENU_HTML_TEMPLATE = `
<div class="menu-container flow-panel flow-text" {{#hasMenuSize}}style="width: {{menuWidth}}px; height: {{menuHeight}}px; min-height: 0; max-height: none;"{{/hasMenuSize}}>
  <div class="menu-header">
    {{#standalone}}{{#choosing}}<button class="menu-item-action" data-manage-layouts>Manage layouts</button>{{/choosing}}{{/standalone}}
    {{#managing}}<div class="manage-toolbar"><button data-back-layouts>← Back</button><button data-create-layout>New layout</button><button data-import-layout>Import</button><button data-trash-layouts>Trash</button></div>{{/managing}}
    {{#trashing}}<div class="manage-toolbar"><button data-back-trash>← Back</button><strong>Trash</strong></div>{{/trashing}}
    {{#designing}}<div class="manage-toolbar"><button data-design-create>New design system</button><button data-design-import>Import</button></div>{{/designing}}
    <input class="menu-search flow-text" type="text" aria-label="{{#designing}}Filter design systems{{/designing}}{{^designing}}Filter layouts{{/designing}}" placeholder="{{#designing}}Filter design systems...{{/designing}}{{^designing}}Filter layouts...{{/designing}}" value="{{searchQuery}}">
  </div>
  {{#choosing}}
  <div class="menu-roles">
    {{#roles}}<button class="flow-button role-tab{{#isActive}} active{{/isActive}}" data-role="{{id}}">{{label}}</button>{{/roles}}
  </div>
  <div class="menu-body"><div class="menu-grid">
    {{#layouts}}<div class="menu-item" data-layout="{{id}}" data-description="{{description}}"><div class="menu-item-info">
      <div class="menu-item-label"><span class="menu-item-name">{{name}}</span>{{#author}}<span class="menu-item-author">{{author}}</span>{{/author}}</div>
      {{#showFav}}<button class="menu-item-fav{{#isFav}} is-fav{{/isFav}}" data-fav="{{id}}">{{#isFav}}&#9733;{{/isFav}}{{^isFav}}&#9734;{{/isFav}}</button>{{/showFav}}
    </div></div>{{/layouts}}
  </div></div>
  {{/choosing}}
  {{#managing}}
  <div class="menu-body manage-body">
    <div class="manage-status" role="status" aria-live="polite">{{notice}}</div>
    <div class="manage-list">{{#layouts}}<div class="manage-row" data-manage-row="{{id}}"><span class="manage-name">{{name}}{{#author}} <span class="menu-item-author">{{author}}</span>{{/author}}</span><span class="manage-actions"><button class="menu-item-fav menu-icon-action" data-agent="{{id}}" aria-label="{{#readonly}}Open Definition for{{/readonly}}{{^readonly}}Open chat for{{/readonly}} {{name}}" title="{{#readonly}}Open Definition for{{/readonly}}{{^readonly}}Open chat for{{/readonly}} {{name}}"><img src="/img/agent.svg" alt="" width="16" height="16"></button>{{^readonly}}<button class="menu-item-fav menu-icon-action" data-delete="{{id}}" aria-label="Move {{name}} to trash" title="Move {{name}} to trash"><span aria-hidden="true">&#128465;&#65038;</span></button>{{/readonly}}</span></div>{{/layouts}}</div>
  </div>
  {{/managing}}
  {{#trashing}}
  <div class="menu-body manage-body"><div class="manage-status" role="status" aria-live="polite">{{notice}}</div>
    {{#hasTrash}}<div class="trash-heading">Trash</div><div class="manage-list">
    {{#trash}}<div class="manage-row" data-trash-row="{{id}}"><span class="manage-name">{{name}}</span><span class="manage-actions">
      <button class="menu-item-fav menu-icon-action" data-restore="{{id}}" aria-label="Restore {{name}}" title="Restore {{name}}"><span aria-hidden="true">&#8630;</span></button>
      <button class="menu-item-fav menu-icon-action" data-purge="{{id}}" aria-label="Permanently delete {{name}}" title="Permanently delete {{name}}"><span aria-hidden="true">&#10005;&#65038;</span></button>
    </span></div>{{/trash}}
    {{^trash}}<div class="manage-empty">No matching trashed layouts</div>{{/trash}}
    </div>{{/hasTrash}}
    {{^hasTrash}}<div class="manage-empty">Trash is empty</div>{{/hasTrash}}
  </div>
  {{/trashing}}
  {{#designing}}
  <div class="menu-body manage-body design-body">
    <div class="manage-status" role="status" aria-live="polite">{{designNotice}}</div>
    <div class="manage-list">
    {{#designs}}<div class="manage-row" data-design-row="{{id}}"><span class="manage-name">{{name}}{{#selected}} · selected{{/selected}}{{#readonly}} · built-in{{/readonly}}</span><span class="manage-actions">
      <button class="menu-item-fav menu-icon-action" data-design-use="{{id}}" aria-label="Use {{name}}" title="Use {{name}}"><span aria-hidden="true">&#10003;</span></button>
      <button class="menu-item-fav menu-icon-action" data-design-view="{{id}}" aria-label="View {{name}} overview" title="View {{name}} overview"><span class="icon-document" aria-hidden="true"></span></button>
      {{^readonly}}<button class="menu-item-fav menu-icon-action" data-design-edit="{{id}}" aria-label="Edit {{name}}" title="Edit {{name}}"><span aria-hidden="true">&#9998;&#65038;</span></button>{{/readonly}}
      <button class="menu-item-fav menu-icon-action" data-design-clone="{{id}}" aria-label="Clone {{name}}" title="Clone {{name}}"><span aria-hidden="true">&#10697;</span></button>
      <button class="menu-item-fav menu-icon-action" data-design-export="{{id}}" aria-label="Export {{name}}" title="Export {{name}}"><span aria-hidden="true">&#8681;</span></button>
      {{^readonly}}<button class="menu-item-fav menu-icon-action" data-design-delete="{{id}}" aria-label="Move {{name}} to trash{{#selected}}; switches to the default system{{/selected}}" title="Move {{name}} to trash{{#selected}}; switches to the default system{{/selected}}"><span aria-hidden="true">&#128465;&#65038;</span></button>{{/readonly}}
    </span></div>{{/designs}}
    </div>{{#hasDesignTrash}}<div class="trash-heading">Trash</div><div class="manage-list">
    {{#designTrash}}<div class="manage-row" data-design-trash="{{id}}"><span class="manage-name">{{name}}</span><span class="manage-actions">
      <button class="menu-item-fav menu-icon-action" data-design-restore="{{id}}" aria-label="Restore {{name}}" title="Restore {{name}}"><span aria-hidden="true">&#8630;</span></button>
      <button class="menu-item-fav menu-icon-action" data-design-purge="{{id}}" aria-label="Permanently delete {{name}}" title="Permanently delete {{name}}"><span aria-hidden="true">&#10005;&#65038;</span></button>
    </span></div>{{/designTrash}}
    {{^designTrash}}<div class="manage-empty">No matching trashed design systems</div>{{/designTrash}}
    </div>{{/hasDesignTrash}}
  </div>
  {{/designing}}
  <div class="menu-footer"><span class="menu-description"></span></div>
</div>
`;

export const MENU_CSS_TEMPLATE = `
    #entropia-flow-client-minimize,
    #entropia-flow-client-layout,
    #entropia-flow-client-menu,
    #entropia-flow-client-next,
    #entropia-flow-client-background {
        display: none !important;
    }
    .layout-root {
    }
    .menu-container {
        box-sizing: border-box;
        width: 450px;
        min-height: 250px;
        max-height: 500px;
        background-color: var(--color-surface, rgba(20, 25, 35, 0.95));
        color: var(--color-text, #e0e0e0);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        font-size: 13px;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        border-radius: 6px;
    }
    .menu-header { padding: 10px 12px 6px; }
    .manage-toolbar { display: flex; gap: 6px; margin-bottom: 8px; }
    .manage-toolbar button { background: transparent; border: 0; color: var(--color-text, #b7c8e2); cursor: pointer; }
    .manage-toolbar button:focus-visible, .manage-actions button:focus-visible { outline: 2px solid var(--color-accent, #9fc5ff); outline-offset: 2px; }
    .manage-list { display: flex; flex-direction: column; gap: 4px; }
    .manage-row { display: flex; align-items: center; gap: 6px; padding: 5px 6px; background: rgba(255,255,255,.04); border-radius: 4px; }
    .manage-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .manage-actions { display: flex; flex: none; gap: 2px; }
    .manage-actions .menu-icon-action { display: inline-flex; align-items: center; justify-content: center; min-width: 25px; min-height: 25px; font-family: 'Segoe UI Symbol', 'Segoe UI', sans-serif; font-size: 14px; }
    .manage-actions [data-agent] img { filter: invert(70%); }
    .icon-document { position: relative; display: inline-block; width: 10px; height: 13px; border: 1px solid currentColor; border-radius: 1px; }
    .icon-document::before { content: ''; position: absolute; left: 2px; right: 2px; top: 3px; height: 1px; background: currentColor; box-shadow: 0 3px currentColor, 0 6px currentColor; }
    .manage-status { color: var(--color-warning, #ffcf8c); white-space: pre-wrap; }
    .trash-heading { margin: 12px 0 6px; font-weight: 600; }
    .manage-empty { opacity: .65; padding: 5px; }
    .menu-search {
        width: 100%;
        box-sizing: border-box;
        padding: 6px 10px;
        background: var(--color-background, rgba(255, 255, 255, 0.08));
        border: 1px solid var(--color-border, rgba(255, 255, 255, 0.15));
        border-radius: 4px;
        color: var(--color-text, #e0e0e0);
        font-size: 13px;
        outline: none;
    }
    .menu-search:focus {
        border-color: var(--color-accent, rgba(100, 160, 255, 0.5));
    }
    .menu-search::placeholder {
        color: var(--color-text-muted, rgba(255, 255, 255, 0.35));
    }
    .menu-roles {
        display: flex;
        gap: 4px;
        padding: 4px 12px 8px;
        flex-wrap: wrap;
    }
    .role-tab {
        padding: 3px 10px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 12px;
        color: var(--color-text-muted, #aaa);
        font-size: 13px;
        cursor: pointer;
    }
    .role-tab:hover {
        background: rgba(255, 255, 255, 0.12);
        color: var(--color-text, #ddd);
    }
    .role-tab.active {
        background: var(--color-accent, rgba(100, 160, 255, 0.2));
        border-color: var(--color-accent, rgba(100, 160, 255, 0.4));
        color: var(--color-on-accent, #fff);
    }
    .menu-body {
        flex: 1;
        overflow-y: auto;
        padding: 0 12px 10px;
    }
    .menu-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
    }
    .menu-item {
        flex: 1 0 max-content;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 4px;
        cursor: pointer;
        transition: border-color 0.15s;
    }
    .menu-item:hover {
        border-color: rgba(100, 160, 255, 0.4);
    }
    .menu-item-info {
        display: flex;
        align-items: flex-start;
        padding: 4px 6px;
        gap: 4px;
    }
    .menu-item-label { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .menu-item-author { font-size: 11px; color: var(--color-text-muted, #aaa); white-space: nowrap; }
    .menu-item-name {
        white-space: nowrap;
        font-size: 13px;
    }
    .menu-item-action { background: none; border: 0; color: var(--color-text, #b7c8e2); cursor: pointer; font-size: 11px; }
    .menu-item-fav {
        background: none;
        border: none;
        color: var(--color-text-muted, rgba(255, 255, 255, 0.3));
        cursor: pointer;
        font-size: 14px;
        padding: 0 2px;
        line-height: 1;
    }
    .menu-item-fav:hover {
        color: var(--color-accent, rgba(255, 200, 50, 0.7));
    }
    .menu-item-fav.is-fav {
        color: var(--color-accent, rgba(255, 200, 50, 0.9));
    }
    .menu-body::-webkit-scrollbar {
        width: 6px;
    }
    .menu-body::-webkit-scrollbar-track {
        background: transparent;
    }
    .menu-body::-webkit-scrollbar-thumb {
        background: rgba(255, 255, 255, 0.15);
        border-radius: 3px;
    }
    .menu-footer {
        padding: 4px 12px;
        min-height: 22px;
        border-top: 1px solid rgba(255, 255, 255, 0.06);
    }
    .menu-description {
        font-size: 11px;
        color: var(--color-text-muted, rgba(255, 255, 255, 0.45));
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        display: block;
    }
`;

/** The standalone manager is a stored, read-only layout with normal overlay controls. */
export function designSystemLayout() {
    return {
        name: 'Design systems', author: 'Entropia Flow', lastModified: 0,
        description: 'Manage overlay design systems.', readonly: true, stared: false,
        resizeMode: 'reflow' as const, htmlTemplate: MENU_HTML_TEMPLATE.replace('class="menu-container ', 'data-design-manager-layout class="menu-container '),
        cssTemplate: MENU_CSS_TEMPLATE.replace(/\s*#entropia-flow-client-minimize,[\s\S]*?display: none !important;\s*}/, ''),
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
        .filter(([k,]) => !k.startsWith(PREFIX_LAYOUT_ID) || k === OCR_LAYOUT_ID)
        .filter(([, l]) => managing || activeRole === 'all' || !l.roles?.length || l.roles.includes(activeRole))
        .filter(([id]) => !managing || !id.startsWith(PREFIX_LAYOUT_ID))
        .map(([id, l]) => ({ id, name: BUILTIN_LAYOUT_IDS.has(id) ? l.name.replace(/^Entropia Flow\s+/, '') : l.name, author: BUILTIN_LAYOUT_IDS.has(id) ? 'Entropia Flow' : l.author || '', description: l.description || '', readonly: !!l.readonly }))
        .filter(l => !normalizedQuery || l.name.toLowerCase().includes(normalizedQuery))
        .sort((a, b) => {
            const aFav = favList.includes(a.id), bFav = favList.includes(b.id);
            if (!managing && aFav !== bFav) return aFav ? -1 : 1;
            return a.name.localeCompare(b.name);
        })
        .map(l => ({ ...l, isFav: favList.includes(l.id), showFav }));

    const roles = [
        { id: 'all', label: 'All', isActive: activeRole === 'all' },
        ...(data.roles ?? []).map(r => ({
            id: r, label: r.charAt(0).toUpperCase() + r.slice(1), isActive: r === activeRole
        }))
    ];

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
