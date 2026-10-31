/// Menu Layout — extracted from render.ts so menuTest.ts can share templates + logic

const PREFIX_LAYOUT_ID = 'entropiaflow.client.';
const OCR_LAYOUT_ID = PREFIX_LAYOUT_ID + 'ocr';

export const MENU_LAYOUT_ID = PREFIX_LAYOUT_ID + 'menu';

export function replaceRemoteLayouts<T>(current: Record<string, T>, incoming: Record<string, T>): Record<string, T> {
    return { ...Object.fromEntries(Object.entries(current).filter(([id]) => id.startsWith(PREFIX_LAYOUT_ID))), ...incoming };
}

export function canRefreshMenu(id: string, layoutData: unknown): boolean {
    return id === MENU_LAYOUT_ID && layoutData != null;
}

export function resolveAvailableLayout(id: string, layouts: Record<string, unknown>): string {
    return layouts[id] ? id : MENU_LAYOUT_ID;
}

export const MENU_HTML_TEMPLATE = `
<div class="menu-container">
  <div class="menu-header">
    {{#standalone}}{{^managing}}<button class="menu-item-action" data-manage-layouts>Manage layouts</button><button class="menu-item-action" data-design-systems>Design systems</button>{{/managing}}{{/standalone}}
    {{#managing}}<div class="manage-toolbar"><button data-back-layouts>← Back</button><button data-create-layout>New layout</button><button data-import-layout>Import</button></div>{{/managing}}
    <input class="menu-search" type="text" aria-label="Filter layouts" placeholder="Filter layouts..." value="{{searchQuery}}">
  </div>
  {{^managing}}
  <div class="menu-roles">
    {{#roles}}<button class="role-tab{{#isActive}} active{{/isActive}}" data-role="{{id}}">{{label}}</button>{{/roles}}
  </div>
  <div class="menu-body"><div class="menu-grid">
    {{#layouts}}<div class="menu-item" data-layout="{{id}}" data-description="{{description}}"><div class="menu-item-info">
      <span class="menu-item-name">{{name}}</span>
      {{#showFav}}<button class="menu-item-fav{{#isFav}} is-fav{{/isFav}}" data-fav="{{id}}">{{#isFav}}&#9733;{{/isFav}}{{^isFav}}&#9734;{{/isFav}}</button>{{/showFav}}
    </div></div>{{/layouts}}
  </div></div>
  {{/managing}}
  {{#managing}}
  <div class="menu-body manage-body">
    <div class="manage-status" role="status" aria-live="polite">{{notice}}</div>
    <div class="manage-list">
    {{#layouts}}<div class="manage-row" data-manage-row="{{id}}"><span class="manage-name">{{name}}{{#readonly}} · built-in{{/readonly}}</span><span class="manage-actions">
      <button data-open="{{id}}" aria-label="Open {{name}} overlay" title="Open {{name}} overlay">&#9654;</button>
      {{#readonly}}<button data-view="{{id}}" aria-label="View {{name}} specification" title="View {{name}} specification">&#128065;</button>{{/readonly}}
      {{^readonly}}<button data-edit="{{id}}" aria-label="Edit {{name}}" title="Edit {{name}}">&#9998;</button>{{/readonly}}
      <button data-clone="{{id}}" aria-label="Clone {{name}}" title="Clone {{name}}">&#10697;</button>
      <button data-export="{{id}}" aria-label="Export {{name}}" title="Export {{name}}">&#8681;</button>
      {{^readonly}}<button data-delete="{{id}}" aria-label="Move {{name}} to trash" title="Move {{name}} to trash">&#128465;</button>{{/readonly}}
    </span></div>{{/layouts}}
    </div>
    <div class="trash-heading">Trash</div><div class="manage-list">
    {{#trash}}<div class="manage-row" data-trash-row="{{id}}"><span class="manage-name">{{name}}</span><span class="manage-actions">
      <button data-restore="{{id}}" aria-label="Restore {{name}}" title="Restore {{name}}">&#8630;</button>
      <button data-purge="{{id}}" aria-label="Permanently delete {{name}}" title="Permanently delete {{name}}">&#10005;</button>
    </span></div>{{/trash}}
    {{^trash}}<div class="manage-empty">Trash is empty</div>{{/trash}}
    </div>
  </div>
  {{/managing}}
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
        width: 450px;
        min-height: 250px;
        max-height: 500px;
        background-color: rgba(20, 25, 35, 0.95);
        color: #e0e0e0;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        font-size: 13px;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        border-radius: 6px;
    }
    .menu-header { padding: 10px 12px 6px; }
    .manage-toolbar { display: flex; gap: 6px; margin-bottom: 8px; }
    .manage-toolbar button, .manage-actions button { background: transparent; border: 0; color: #b7c8e2; cursor: pointer; }
    .manage-toolbar button:focus-visible, .manage-actions button:focus-visible { outline: 2px solid #9fc5ff; outline-offset: 2px; }
    .manage-list { display: flex; flex-direction: column; gap: 4px; }
    .manage-row { display: flex; align-items: center; gap: 6px; padding: 5px 6px; background: rgba(255,255,255,.04); border-radius: 4px; }
    .manage-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .manage-actions { display: flex; flex: none; gap: 2px; }
    .manage-actions button { font-size: 15px; min-width: 25px; min-height: 25px; }
    .manage-actions button:hover { color: white; background: rgba(255,255,255,.1); }
    .manage-status { color: #ffcf8c; white-space: pre-wrap; }
    .trash-heading { margin: 12px 0 6px; font-weight: 600; }
    .manage-empty { opacity: .65; padding: 5px; }
    .menu-search {
        width: 100%;
        box-sizing: border-box;
        padding: 6px 10px;
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 4px;
        color: #e0e0e0;
        font-size: 13px;
        outline: none;
    }
    .menu-search:focus {
        border-color: rgba(100, 160, 255, 0.5);
    }
    .menu-search::placeholder {
        color: rgba(255, 255, 255, 0.35);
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
        color: #aaa;
        font-size: 13px;
        cursor: pointer;
    }
    .role-tab:hover {
        background: rgba(255, 255, 255, 0.12);
        color: #ddd;
    }
    .role-tab.active {
        background: rgba(100, 160, 255, 0.2);
        border-color: rgba(100, 160, 255, 0.4);
        color: #fff;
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
        align-items: center;
        padding: 4px 6px;
        gap: 4px;
    }
    .menu-item-name {
        flex: 1;
        white-space: nowrap;
        font-size: 13px;
    }
    .menu-item-action { background: none; border: 0; color: #b7c8e2; cursor: pointer; font-size: 11px; }
    .menu-item-fav {
        background: none;
        border: none;
        color: rgba(255, 255, 255, 0.3);
        cursor: pointer;
        font-size: 14px;
        padding: 0 2px;
        line-height: 1;
    }
    .menu-item-fav:hover {
        color: rgba(255, 200, 50, 0.7);
    }
    .menu-item-fav.is-fav {
        color: rgba(255, 200, 50, 0.9);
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
        color: rgba(255, 255, 255, 0.45);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        display: block;
    }
`;

export interface MenuState {
    activeRole: string;
    searchQuery: string;
    managing?: boolean;
    manageSearch?: string;
}

export interface MenuDataInput {
    layouts: Record<string, { name: string; description?: string; roles?: string[]; readonly?: boolean }>;
    roles?: string[];
    favorites?: Record<string, string[]>;
    trashLayouts?: Record<string, { name: string }>;
    notice?: string;
}

export function buildMenuData(menuState: MenuState, data: MenuDataInput, standalone = false) {
    const { activeRole } = menuState;
    const managing = standalone && menuState.managing === true;
    const searchQuery = managing ? menuState.manageSearch ?? '' : menuState.searchQuery;
    const favList = data.favorites?.[activeRole] || [];
    const showFav = true;

    const layouts = Object.entries(data.layouts)
        .filter(([k,]) => !k.startsWith(PREFIX_LAYOUT_ID) || k === OCR_LAYOUT_ID)
        .filter(([, l]) => managing || activeRole === 'all' || !l.roles?.length || l.roles.includes(activeRole))
        .filter(([id]) => !managing || !id.startsWith(PREFIX_LAYOUT_ID))
        .map(([id, l]) => ({ id, name: l.name, description: l.description || '', readonly: !!l.readonly }))
        .filter(l => !searchQuery || l.name.toLowerCase().includes(searchQuery))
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
        .filter(layout => !searchQuery || layout.name.toLowerCase().includes(searchQuery))
        .sort((a, b) => a.name.localeCompare(b.name));
    return { layouts, roles, searchQuery, standalone, managing, trash, notice: data.notice ?? '' };
}

export function resolveManagementAction(
    data: DOMStringMap | Record<string, string>,
    layouts: Record<string, { name: string }>,
    newId: () => string = () => crypto.randomUUID(),
    now: () => number = () => Date.now(),
): { type: string; payload: Record<string, unknown>; destination?: string } | undefined {
    const { open, view, edit, clone, export: exportId, delete: deleteId, restore, purge } = data;
    if (open) return { type: 'open-layout-overlay', payload: { id: open }, destination: 'entropia-flow-client' };
    if (view || edit) return { type: 'edit-layout', payload: { id: view || edit }, destination: 'entropia-flow-client' };
    if (clone) return { type: 'clone-layout', payload: { sourceId: clone, id: newId(), name: `${layouts[clone]?.name || 'Layout'} copy`, lastModified: now() } };
    if (exportId) return { type: 'export', payload: { id: exportId } };
    if (deleteId) return { type: 'delete-layout', payload: { id: deleteId } };
    if (restore) return { type: 'restore-layout', payload: { id: restore } };
    if (purge) return { type: 'permanently-delete-layout', payload: { id: purge } };
    return undefined;
}
