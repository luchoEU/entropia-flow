/** Editable layout definition; all interactions use generic layout actions and state. */
export const PREVIOUS_CHOOSER_FORMULA = `
var nav = typeof layoutNavigation === 'object' && layoutNavigation ? layoutNavigation : {};
var role = typeof activeOverlayRole === 'string' && activeOverlayRole ? activeOverlayRole : 'all';
var query = typeof chooserSearch === 'string' ? chooserSearch.toLowerCase() : '';
var view = typeof chooserView === 'string' ? chooserView : '';
if (!nav.canManage) view = '';
var source = Array.isArray(nav.layouts) ? nav.layouts : [];
var favoriteIds = nav.favorites && Array.isArray(nav.favorites[role]) ? nav.favorites[role] : [];
var rows = [];
for (var i = 0; i < source.length; i++) {
  var item = source[i];
  var assigned = item.roles || [];
  if (!assigned.length) {
    if (['entropiaflow.hunt','entropiaflow.hunter-items','entropiaflow.loot','entropiaflow.globals'].indexOf(item.id) >= 0) assigned = ['hunter'];
    else if (item.id === 'entropiaflow.skills') assigned = ['hunter','pilot'];
    else if (item.id === 'entropiaflow.received-damage') assigned = ['pilot'];
    else if (['entropiaflow.trader-owned-items','entropiaflow.trader-auction','entropiaflow.refined'].indexOf(item.id) >= 0) assigned = ['trader'];
    else if (['entropiaflow.inventory','entropiaflow.history'].indexOf(item.id) >= 0) assigned = ['collector'];
    else if (['entropiaflow.variables','entropiaflow.layout-definition','entropiaflow.layout-conversation','entropiaflow.backgrounds','entropiaflow.design-systems'].indexOf(item.id) >= 0) assigned = ['design'];
    else if (item.id !== 'entropiaflow.default') assigned = ['tools'];
  }
  if (view !== 'manage' && role !== 'all' && assigned.indexOf(role) < 0) continue;
  if (query && String(item.name || '').toLowerCase().indexOf(query) < 0) continue;
  rows.push({ id:item.id, name:item.name, author:item.author, description:item.description, readonly:item.readonly, favorite:favoriteIds.indexOf(item.id) >= 0, role:role });
}
rows.sort(function(a,b) { if (a.favorite !== b.favorite) return a.favorite ? -1 : 1; return String(a.name).localeCompare(String(b.name)); });
var roles = [{ id:'all', label:'All', active:role === 'all' }];
var sourceRoles = Array.isArray(nav.roles) ? nav.roles : [];
var roleLabels = { miner:'⛏️ Miner', hunter:'🎯 Hunter', pilot:'🚀 Pilot', fishing:'🎣 Fisher', trader:'💰 Trader', collector:'📦 Collector', crafter:'⚒️ Crafter', advanced:'⚙️ Legacy', design:'🎨 Design', tools:'🛠️ Tools' };
for (var j = 0; j < sourceRoles.length; j++) roles.push({ id:sourceRoles[j], label:roleLabels[sourceRoles[j]] || sourceRoles[j], active:role === sourceRoles[j] });
var trash = [];
var sourceTrash = Array.isArray(nav.trash) ? nav.trash : [];
for (var k = 0; k < sourceTrash.length; k++) if (!query || String(sourceTrash[k].name || '').toLowerCase().indexOf(query) >= 0) trash.push(sourceTrash[k]);
return { chooserData:{ rows:rows, roles:roles, trash:trash, canManage:!!nav.canManage, search:typeof chooserSearch === 'string' ? chooserSearch : '', choosing:view !== 'manage' && view !== 'trash', managing:view === 'manage' && !!nav.canManage, trashing:view === 'trash' && !!nav.canManage } };
`;

export const PRE_SIGN_IN_CHOOSER_FORMULA = PREVIOUS_CHOOSER_FORMULA.replace(
  "var trash = [];",
  "roles.sort(function(a,b) { var name = function(item) { return roleLabels[item.id] ? roleLabels[item.id].slice(roleLabels[item.id].indexOf(\" \") + 1) : item.label; }; return name(a).localeCompare(name(b), undefined, { sensitivity: \"base\" }); });\nvar trash = [];"
);

// The account source exists only in the standalone client; availability matches the tray.
export const STANDARD_CHOOSER_FORMULA = PRE_SIGN_IN_CHOOSER_FORMULA.replace(
  "return { chooserData:{ ",
  "var account = typeof accountStatusSource === 'object' && accountStatusSource ? accountStatusSource : null;\nvar canSignIn = !!account && account.status !== 'sign-out-failed' && (account.status === 'sign-in-required' || account.status === 'signed-out' || (!account.avatar && ['connected','refreshing','waiting','paused','signing-in'].indexOf(account.status) < 0));\nreturn { chooserData:{ canSignIn:canSignIn, "
);

export const LEGACY_STANDARD_CHOOSER_HTML = `
<section class="menu-container flow-panel flow-text">
 <div class="menu-header"><input class="menu-search flow-text" aria-label="Filter layouts" placeholder="Filter layouts…" data-state-input="chooserSearch" value="{{chooserData.search}}">
 {{#chooserData.choosing}}{{#chooserData.canManage}}<button class="flow-button" data-state-key="chooserView" data-state-value="manage">Manage layouts</button>{{/chooserData.canManage}}{{/chooserData.choosing}}
 {{#chooserData.managing}}<button class="flow-button" data-state-key="chooserView" data-state-value="">Back</button><button class="flow-button" data-stream-action="layout-create">New layout</button><button class="flow-button" data-stream-action="layout-import">Import</button><button class="flow-button" data-state-key="chooserView" data-state-value="trash">Trash</button>{{/chooserData.managing}}
 {{#chooserData.trashing}}<button class="flow-button" data-state-key="chooserView" data-state-value="manage">Back</button>{{/chooserData.trashing}}</div>
 {{#chooserData.choosing}}<div class="menu-roles">{{#chooserData.roles}}<button class="flow-button role-tab{{#active}} active{{/active}}" data-stream-action="layout-role" data-action-name="{{id}}" data-action-unit="activeOverlayRole">{{label}}</button>{{/chooserData.roles}}</div>{{/chooserData.choosing}}
 <div class="menu-body"><div class="manage-list">
 {{#chooserData.choosing}}{{#chooserData.rows}}<div class="manage-row"><button class="flow-button manage-name" data-stream-action="layout-select" data-action-name="{{id}}">{{name}} {{#author}}— {{author}}{{/author}}</button><button class="menu-item-fav" data-stream-action="layout-favorite" data-action-name="{{id}}" data-action-value="{{role}}" aria-label="Toggle favorite for {{name}}">{{#favorite}}★{{/favorite}}{{^favorite}}☆{{/favorite}}</button></div>{{/chooserData.rows}}{{/chooserData.choosing}}
 {{#chooserData.managing}}{{#chooserData.rows}}<div class="manage-row"><span class="manage-name">{{name}} {{#author}}— {{author}}{{/author}}</span><button class="flow-button" data-stream-action="layout-definition" data-action-name="{{id}}">Definition</button>{{^readonly}}<button class="flow-button" data-stream-action="layout-delete" data-action-name="{{id}}">Trash</button>{{/readonly}}</div>{{/chooserData.rows}}{{/chooserData.managing}}
 {{#chooserData.trashing}}{{#chooserData.trash}}<div class="manage-row"><span class="manage-name">{{name}}</span><button class="flow-button" data-stream-action="layout-restore" data-action-name="{{id}}">Restore</button><button class="flow-button" data-stream-action="layout-purge" data-action-name="{{id}}">Delete permanently</button></div>{{/chooserData.trash}}{{/chooserData.trashing}}
 </div></div>
</section>`;


export const PREVIOUS_STANDARD_CHOOSER_HTML = LEGACY_STANDARD_CHOOSER_HTML
  .replace('<section class="menu-container flow-panel flow-text">', '<section class="menu-container flow-panel flow-text chooser-cards">')
  .replace('<div class="menu-body"><div class="manage-list">\n {{#chooserData.choosing}}{{#chooserData.rows}}<div class="manage-row"><button class="flow-button manage-name" data-stream-action="layout-select" data-action-name="{{id}}">{{name}} {{#author}}— {{author}}{{/author}}</button><button class="menu-item-fav" data-stream-action="layout-favorite" data-action-name="{{id}}" data-action-value="{{role}}" aria-label="Toggle favorite for {{name}}">{{#favorite}}★{{/favorite}}{{^favorite}}☆{{/favorite}}</button></div>{{/chooserData.rows}}{{/chooserData.choosing}}', '<div class="menu-body"><div class="chooser-list">\n {{#chooserData.choosing}}<div class="menu-grid">{{#chooserData.rows}}<div class="menu-item"><div class="menu-item-info"><button class="chooser-card-select" data-stream-action="layout-select" data-action-name="{{id}}"><span class="menu-item-label"><span class="menu-item-name">{{name}}</span>{{#author}}<span class="menu-item-author">{{author}}</span>{{/author}}</span></button><button class="menu-item-fav{{#favorite}} is-fav{{/favorite}}" data-stream-action="layout-favorite" data-action-name="{{id}}" data-action-value="{{role}}" aria-label="Toggle favorite for {{name}}">{{#favorite}}★{{/favorite}}{{^favorite}}☆{{/favorite}}</button><span class="chooser-card-description">{{description}}</span></div></div>{{/chooserData.rows}}</div>{{/chooserData.choosing}}')
  .replace('</div></div>\n</section>', '</div></div>\n {{#chooserData.choosing}}<div class="menu-footer" aria-hidden="true"></div>{{/chooserData.choosing}}\n</section>');

export const PRIOR_STANDARD_CHOOSER_HTML = PREVIOUS_STANDARD_CHOOSER_HTML.replace('data-action-unit="activeOverlayRole">{{label}}', 'data-action-unit="activeOverlayRole" aria-pressed="{{active}}">{{label}}');
export const PREVIOUS_ERROR_CHOOSER_HTML = PRIOR_STANDARD_CHOOSER_HTML.replace('<section class="menu-container flow-panel flow-text chooser-cards">', '<section class="menu-container flow-panel flow-text chooser-cards">{{#__layoutError}}<div role="alert">{{__layoutError}}</div>{{/__layoutError}}');

export const PRE_SIGN_IN_CHOOSER_HTML = PREVIOUS_ERROR_CHOOSER_HTML.replace('{{/__layoutError}}', '{{/__layoutError}}{{#streamActionError}}<div role="alert">{{streamActionError}}</div>{{/streamActionError}}');
export const STANDARD_CHOOSER_HTML = PRE_SIGN_IN_CHOOSER_HTML.replace('Manage layouts</button>{{/chooserData.canManage}}', 'Manage layouts</button>{{/chooserData.canManage}}{{#chooserData.canSignIn}}<button class="flow-button" data-stream-action="account-sign-in" data-action-name="sign-in">Sign In</button>{{/chooserData.canSignIn}}');

export const PREVIOUS_CHOOSER_CARD_CSS = `
.chooser-cards { position: relative; }
.chooser-list { display: flex; flex-direction: column; gap: 4px; }
.chooser-card-select { flex: 1; min-width: 0; text-align: left; padding: 0; border: 0; background: transparent; color: inherit; cursor: pointer; }
.chooser-card-select:focus-visible, .chooser-cards .menu-item-fav:focus-visible { outline: 2px solid var(--color-accent, #9fc5ff); outline-offset: 2px; }
.chooser-card-description { display: none; position: absolute; left: 12px; right: 12px; bottom: 4px; font-size: 11px; color: var(--color-text-muted, rgba(255,255,255,.45)); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; pointer-events: none; }
.menu-item:hover .chooser-card-description, .menu-item:focus-within .chooser-card-description { display: block; }
`;

export const STANDARD_CHOOSER_CARD_CSS = PREVIOUS_CHOOSER_CARD_CSS + `
.chooser-cards .role-tab { background: rgba(255, 255, 255, 0.12); color: var(--color-text, #ddd); }
.chooser-cards .role-tab.active { background: var(--color-accent, rgba(100, 160, 255, 0.2)); border-color: var(--color-accent, rgba(100, 160, 255, 0.4)); color: var(--color-on-accent, #fff); }
.chooser-cards .role-tab:hover { border-color: var(--color-text, #ddd); }
`;

export const MENU_HTML_TEMPLATE = `
<div data-layout-chooser class="menu-container flow-panel flow-text" {{#hasMenuSize}}style="width: {{menuWidth}}px; height: {{menuHeight}}px; min-height: 0; max-height: none;"{{/hasMenuSize}}>
  <div class="menu-header">
    {{#standalone}}{{#choosing}}<button class="menu-item-action" data-manage-layouts>Manage layouts</button>{{/choosing}}{{/standalone}}
    {{#managing}}<div class="manage-toolbar"><button data-back-layouts>← Back</button><button data-create-layout>New layout</button><button data-import-layout>Import</button><button data-trash-layouts>Trash</button></div>{{/managing}}
    {{#trashing}}<div class="manage-toolbar"><button data-back-trash>← Back</button><strong>Trash</strong></div>{{/trashing}}
    {{#designing}}<div class="manage-toolbar"><button data-design-create>New design system</button><button data-design-import>Import</button></div>{{/designing}}
    <input class="menu-search flow-text" type="text" aria-label="{{#designing}}Filter design systems{{/designing}}{{^designing}}Filter layouts{{/designing}}" placeholder="{{#designing}}Filter design systems...{{/designing}}{{^designing}}Filter layouts...{{/designing}}" value="{{searchQuery}}">
  </div>
  {{#choosing}}
  <div class="menu-roles">
    {{#roles}}<button class="flow-button role-tab{{#isActive}} active{{/isActive}}" data-role="{{id}}" aria-pressed="{{isActive}}">{{icon}} {{label}}</button>{{/roles}}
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
        background: rgba(255, 255, 255, 0.14);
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
    .role-tab:focus-visible { outline: 2px solid var(--color-accent, #64a0ff); outline-offset: 2px; }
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
