/** Layout Definition is a normal layout: its inputs, state and actions use the shared layout contract. */
const formulaJavaScript = String.raw`
var catalog = typeof layoutCatalog !== 'undefined' && Array.isArray(layoutCatalog) ? layoutCatalog : [];
var snapshots = typeof layoutSnapshots === 'object' && layoutSnapshots ? layoutSnapshots : {};
var fixedTarget = (typeof definitionFixedTarget !== 'undefined' && definitionFixedTarget === '1') || (typeof layoutSnapshotKey === 'string' && layoutSnapshotKey.indexOf('overlay:') === 0);
var targetId = typeof layoutSnapshotIds === 'string' ? layoutSnapshotIds : '';
var target = catalog.filter(function(item) { return item.id === targetId; })[0];
var snapshotKey = typeof layoutSnapshotKey === 'string' && layoutSnapshotKey ? layoutSnapshotKey : targetId;
var candidate = snapshots[snapshotKey];
var snapshot = candidate && (snapshotKey === targetId || candidate.definitionId === targetId) ? candidate : (snapshots[targetId] || {});
var currentData = snapshot.data || {};
var currentVariables = Array.isArray(snapshot.variables) ? snapshot.variables : [];
var filter = typeof definitionFilter === 'string' ? definitionFilter : '';
var sortKey = typeof definitionSort === 'string' ? definitionSort : 'name';
var ascending = typeof definitionAscending === 'undefined' || definitionAscending !== '0';
var editing = typeof definitionEditing !== 'undefined' && definitionEditing === '1';
var nameDraft = typeof definitionName === 'string' ? definitionName : (target ? target.name : '');
var message = typeof streamActionError === 'string' ? streamActionError : '';
function text(value) {
  if (value === undefined || value === null) return value === undefined ? 'Unavailable' : 'null';
  if (typeof value === 'string') return value;
  try { var result = JSON.stringify(value); return typeof result === 'string' ? result : String(value); }
  catch (error) { return '[Unable to display value]'; }
}
function bounded(value) { var str = text(value); return str.length > 256 ? str.slice(0, 256) + '…' : str; }
function list(value) { return Array.isArray(value) && value.length ? value.join(', ') : 'Not specified'; }
function expanded(value) { return value === '1'; }
function section(key, label, opened, value) { return { key:key, label:label, stateKey:'definitionSection_' + key, next:opened ? '0' : '1', expanded:opened, information:key === 'information' ? value : null, specification:key === 'specification' ? value : null, variables:key === 'variables' ? value : null, images:key === 'images' ? value : null, source:opened && (key === 'javascript' || key === 'css' || key === 'html') ? value : null }; }
var rows = Array.isArray(snapshot.referencedVariables) ? snapshot.referencedVariables.slice() : [];
var sources = target ? String(target.formulaJavaScript || '') + ' ' + String(target.htmlTemplate || '') + ' ' + String(target.cssTemplate || '') : '';
for (var i = 0; !Array.isArray(snapshot.referencedVariables) && i < currentVariables.length; i++) {
  var variable = currentVariables[i];
  if (!variable || !variable.name || variable.name.indexOf('.') !== -1 || variable.source === 'image') continue;
  if (variable.source !== 'local' && sources.indexOf(variable.name) === -1) continue;
  var duplicate = rows.some(function(row) { return row.name === variable.name && row.source === variable.source; });
  if (!duplicate) rows.push({ name:variable.name, source:variable.source || 'unknown', value:bounded(variable.value), copyValue:text(variable.value), description:variable.description || '', formula:variable.formula || '' });
}
var allRows = rows.length;
var query = filter.toLocaleLowerCase();
rows = rows.filter(function(row) { return [row.source,row.name,row.value,row.description].some(function(value) { return String(value).toLocaleLowerCase().indexOf(query) !== -1; }); });
if (['source','name','value','description'].indexOf(sortKey) === -1) sortKey = 'name';
rows.sort(function(a,b) { return String(a[sortKey]).localeCompare(String(b[sortKey])) * (ascending ? 1 : -1); });
var columns = ['source','name','value','description'].map(function(key) { return { key:key, label:key.charAt(0).toUpperCase() + key.slice(1), nextAscending:sortKey === key && ascending ? '0' : '1' }; });
var images = (target && Array.isArray(target.images) ? target.images : []).map(function(image) { return { name:image.name, value:image.value, description:image.description, valid:/^(?:data:image\/(?:png|jpeg|gif|webp|svg\+xml);|https?:\/\/)/i.test(image.value || '') }; });
var purpose = target && target.purpose || 'normal';
var purposeOptions = [{ id:'normal', label:'Normal' }, { id:'chooser', label:'Layout Chooser' }, { id:'customization-chat', label:'Customization chat' }, { id:'layout-definition', label:'Layout Definition' }].map(function(option) { return { id:option.id, label:option.label, selected:option.id === purpose }; });
var information = target ? { name:target.name, editable:!target.readonly, editingName:editing, nameDraft:nameDraft, description:target.description || 'Describe the goal, data to show, and appearance in chat or voice.', author:target.author || 'Not specified', lastModified:target.lastModified ? new Date(target.lastModified).toLocaleString() : 'Not specified', roles:list(target.roles), dependencies:list(target.dependencies), resizeMode:target.resizeMode === 'reflow' ? 'Reflow' : 'Scale', purpose:purpose, purposeOptions:purposeOptions } : {};
var associated = snapshotKey.indexOf('overlay:') === 0 && snapshot === candidate && candidate.definitionId === targetId;
var specEditing = typeof definitionSpecEditing !== 'undefined' && definitionSpecEditing === '1';
var specification = target ? { text:target.layoutSpecification || '', hasText:!!target.layoutSpecification, editable:!target.readonly, editing:specEditing && !target.readonly, draft:specEditing ? (typeof definitionSpecDraft === 'string' ? definitionSpecDraft : (target.layoutSpecification || '')) : '' } : {};
var variables = { rows:rows, columns:columns, filter:filter, rowStatus:!allRows ? 'No variables are available or referenced.' : !rows.length ? 'No variables match the filter.' : '', overlayContext:associated ? 'Values from the associated overlay.' : 'No associated overlay; overlay state is unavailable.' };
var highlighted = target && target.highlightedSource || {};
var specExpanded = expanded(typeof definitionSection_specification === 'undefined' ? '' : definitionSection_specification);
var sections = [section('information','Information',expanded(typeof definitionSection_information === 'undefined' ? '' : definitionSection_information),information), section('specification','Specification',specExpanded,specExpanded ? specification : null), section('variables','Variables',expanded(typeof definitionSection_variables === 'undefined' ? '' : definitionSection_variables),variables), section('images','Images',expanded(typeof definitionSection_images === 'undefined' ? '' : definitionSection_images),{items:images}), section('javascript','JavaScript',expanded(typeof definitionSection_javascript === 'undefined' ? '' : definitionSection_javascript),{highlighted:highlighted.javascript}), section('css','CSS',expanded(typeof definitionSection_css === 'undefined' ? '' : definitionSection_css),{highlighted:highlighted.css}), section('html','HTML',expanded(typeof definitionSection_html === 'undefined' ? '' : definitionSection_html),{highlighted:highlighted.html})];
var treeResult = (function() {
  var sorted = catalog.slice().sort(function(a,b) { return String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)); });
  var items = Object.create(null), parent = Object.create(null), visited = Object.create(null), trees = [];
  sorted.forEach(function(x) { items[x.id] = x; });
  sorted.forEach(function(x) { if (items[x.clonedFrom] && x.clonedFrom !== x.id) parent[x.id] = x.clonedFrom; });
  sorted.forEach(function(x) { var path = [], id = x.id; while (id && path.indexOf(id) < 0) { path.push(id); id = parent[id]; } if (id) delete parent[id]; });
  function visit(x, depth, tree) {
    if (visited[x.id]) return;
    visited[x.id] = true;
    tree.push({ id:x.id, name:(depth ? Array(depth + 1).join('  ') + '└ ' : '') + x.name, selected:x.id === targetId });
    sorted.forEach(function(child) { if (parent[child.id] === x.id) visit(child, depth + 1, tree); });
  }
  sorted.forEach(function(x) { if (!parent[x.id]) { var tree = []; visit(x, 0, tree); trees.push(tree); } });
  var family = trees.filter(function(tree) { return tree.some(function(x) { return x.id === targetId; }); })[0] || [];
  return { showSelector:!fixedTarget || family.length > 1, targets:fixedTarget ? family : [].concat.apply([], trees) };
})();
return { sections:sections, fixedTarget:fixedTarget, showSelector:treeResult.showSelector, targetName:target ? target.name : targetId, targets:treeResult.targets, targetId:targetId, hasTarget:!!target, readonly:!!(target && target.readonly), busy:typeof layoutActionBusy !== 'undefined' && layoutActionBusy === '1', status:message || (typeof layoutActionBusy !== 'undefined' && layoutActionBusy === '1' ? 'Updating…' : targetId && !target ? (treeResult.showSelector ? 'This layout is no longer available. Choose another layout.' : 'This layout is no longer available.') : '') };
`;

const contentTemplate = `
<section class="definition flow-panel flow-text">
  <div class="definition-selector">{{^showSelector}}<span>Layout</span> <span>{{targetName}}</span>{{/showSelector}}{{#showSelector}}<label>Layout <select class="flow-select" aria-label="Layout" data-state-input="layoutSnapshotIds" data-state-clear="definitionEditing,definitionName,definitionSpecEditing,definitionSpecDraft{{^fixedTarget}},layoutSnapshotKey{{/fixedTarget}}"><option value="" {{^hasTarget}}selected{{/hasTarget}} disabled>Choose a layout</option>{{#targets}}<option value="{{id}}" {{#selected}}selected{{/selected}}>{{name}}</option>{{/targets}}</select></label>{{/showSelector}}</div>
  {{#status}}<div class="definition-status" role="status">{{status}}</div>{{/status}}
  {{#hasTarget}}
  {{#readonly}}<p>Read-only. Clone this layout to edit it.</p>{{/readonly}}
  <div class="definition-toolbar">
    <button class="flow-button" data-stream-action="layout-open" data-action-name="{{targetId}}" {{#busy}}disabled="disabled"{{/busy}}>Overlay</button>
    {{^readonly}}<button class="flow-button" data-stream-action="layout-chat" data-action-name="{{targetId}}" {{#busy}}disabled="disabled"{{/busy}}>Chat</button>{{/readonly}}
    <button class="flow-button" data-stream-action="layout-clone" data-action-name="{{targetId}}" data-action-unit="layoutSnapshotIds" {{#busy}}disabled="disabled"{{/busy}}>Clone</button>
    <button class="flow-button" data-stream-action="layout-export" data-action-name="{{targetId}}" {{#busy}}disabled="disabled"{{/busy}}>Export</button>
    {{^readonly}}<button class="flow-button" data-stream-action="layout-delete" data-action-name="{{targetId}}" data-action-unit="layoutSnapshotIds" data-action-close-on-success="true" {{#busy}}disabled="disabled"{{/busy}}>Move to trash</button>{{/readonly}}
  </div>
  {{#sections}}
  <section class="definition-section">
    <button type="button" class="definition-section-title" data-state-key="{{stateKey}}" data-state-value="{{next}}" aria-expanded="{{expanded}}">{{label}}</button>
    {{#expanded}}
      {{#information}}<dl>
        <dt>Name</dt><dd>{{#editingName}}<input aria-label="Layout name" data-state-input="definitionName" data-focus-group="layoutName" data-enter-control="saveName" data-escape-control="cancelName" value="{{nameDraft}}"><button data-stream-action="layout-rename" data-action-name="{{targetId}}" data-action-value-state="definitionName" data-action-clear-state="definitionEditing" data-control-id="saveName" {{#busy}}disabled="disabled"{{/busy}} aria-label="Confirm layout name">✓</button><button data-state-key="definitionEditing" data-state-value="0" data-control-id="cancelName" {{#busy}}disabled="disabled"{{/busy}} aria-label="Cancel layout name">✕</button>{{/editingName}}{{^editingName}}{{name}}{{#editable}} <button data-state-key="definitionEditing" data-state-value="1" data-focus-group="layoutName" aria-label="Edit layout name">✎</button>{{/editable}}{{/editingName}}</dd>
        <dt>Description</dt><dd>{{description}}</dd><dt>Author</dt><dd>{{author}}{{#editable}} <button data-stream-action="layout-author" data-action-name="{{targetId}}" {{#busy}}disabled="disabled"{{/busy}} aria-label="Set author to my avatar">👤</button>{{/editable}}</dd>
        <dt>Purpose</dt><dd>{{#editable}}<select aria-label="Layout purpose" data-stream-change-action="layout-purpose" data-action-name="{{targetId}}">{{#purposeOptions}}<option value="{{id}}" {{#selected}}selected{{/selected}}>{{label}}</option>{{/purposeOptions}}</select>{{/editable}}{{^editable}}{{purpose}}{{/editable}}</dd><dt>Last modified</dt><dd>{{lastModified}}</dd><dt>Roles</dt><dd>{{roles}}</dd><dt>Dependencies</dt><dd>{{dependencies}}</dd><dt>Resize mode</dt><dd>{{resizeMode}}</dd>
      </dl>{{/information}}
      {{#specification}}
        {{#editing}}<textarea aria-label="Layout specification" data-state-input="definitionSpecDraft" data-focus-group="layoutSpecification">{{draft}}</textarea><button data-stream-action="layout-specification" data-action-name="{{targetId}}" data-action-value-state="definitionSpecDraft" data-action-clear-state="definitionSpecEditing,definitionSpecDraft" data-action-guard-state="definitionSpecEditing" {{#busy}}disabled="disabled"{{/busy}}>Save</button><button data-state-key="definitionSpecEditing" data-state-value="0" data-state-clear="definitionSpecDraft" {{#busy}}disabled="disabled"{{/busy}}>Cancel</button>{{/editing}}
        {{^editing}}{{#hasText}}<pre>{{text}}</pre>{{/hasText}}{{^hasText}}<p>No specification yet. Describe the layout’s purpose, data, presentation and interactions.</p>{{/hasText}}{{#editable}}<button data-state-key="definitionSpecEditing" data-state-value="1">Edit specification</button>{{/editable}}{{/editing}}
      {{/specification}}
      {{#variables}}<p>{{overlayContext}}</p><input type="search" aria-label="Filter variables" placeholder="Filter variables" data-state-input="definitionFilter" value="{{filter}}">
        <p role="status">{{rowStatus}}</p><table class="flow-table"><thead><tr>{{#columns}}<th><button data-click="set:definitionSort={{key}};set:definitionAscending={{nextAscending}}">{{label}}</button></th>{{/columns}}</tr></thead><tbody>
        {{#rows}}<tr><td>{{source}}</td><td>{{name}}</td><td><button data-stream-action="copy" data-action-name="{{name}}" data-action-unit="{{#copyCompressed}}gzip{{/copyCompressed}}" data-action-value="{{#copyValue}}{{copyValue}}{{/copyValue}}{{^copyValue}}{{value}}{{/copyValue}}" {{#busy}}disabled="disabled"{{/busy}} aria-label="Copy value of {{name}}">Copy</button>{{#copyValueTruncated}} <span>Copy is truncated.</span>{{/copyValueTruncated}} <span title="{{formula}}">{{value}}</span></td><td>{{description}}</td></tr>{{/rows}}
        </tbody></table>{{/variables}}
      {{#images}}<div>{{^items}}No images.{{/items}}{{#items}}<div><strong>{{name}}</strong>{{#valid}}<img src="{{value}}" alt="{{name}}">{{/valid}}{{^valid}}<span>Unavailable</span>{{/valid}}{{#description}}<p>{{description}}</p>{{/description}}</div>{{/items}}</div>{{/images}}
      {{#source}}<pre><code>{{{highlighted}}}{{^highlighted}}No source.{{/highlighted}}</code></pre>{{/source}}
    {{/expanded}}
  </section>
  {{/sections}}
  {{/hasTarget}}
</section>`;

const cssTemplate = `
.definition { box-sizing:border-box; width:100%; height:100%; overflow:auto; padding:10px; }
.definition-selector { display:flex; align-items:center; gap:.5rem; }
.definition-selector label { display:flex; align-items:center; gap:.5rem; min-width:0; }
.definition-selector select { min-width:0; max-width:100%; }
.definition-toolbar { display:flex; flex-wrap:wrap; gap:6px; }
.definition-section { margin:10px 0; }
.definition-section-title { display:block; position:sticky; top:0; width:100%; text-align:left; padding:6px 0; color:inherit; background:var(--color-surface,#202d40); border:0; font:inherit; cursor:pointer; }
.definition-section-title:focus-visible { outline:2px solid var(--color-accent,#a9cbff); outline-offset:2px; }
.definition dl { display:grid; grid-template-columns:auto 1fr; gap:.4em 1em; }
.definition dt { font-weight:bold; } .definition dd { margin:0; overflow-wrap:anywhere; }
.definition table { width:100%; border-collapse:collapse; table-layout:fixed; }
.definition th,.definition td { padding:4px; text-align:left; vertical-align:top; overflow-wrap:anywhere; }
.definition img { display:block; max-width:160px; max-height:100px; object-fit:contain; }
.definition textarea { display:block; width:100%; min-height:14em; box-sizing:border-box; }
.definition pre { white-space:pre-wrap; overflow-wrap:anywhere; }
.definition .token.comment { color:#9aabae; } .definition .token.keyword,.definition .token.tag,.definition .token.selector { color:#e795d0; }
.definition .token.string,.definition .token.attr-value { color:#a9d78b; } .definition .token.function,.definition .token.property { color:#8fc8ef; } .definition .token.number { color:#e5b67f; }
`;

export function definitionSystemLayout() {
    return { name: 'Layout Definition', author: 'Entropia Flow', lastModified: 0, purpose: 'layout-definition' as const, readonly: true,
        resizeMode: 'reflow' as const, formulaJavaScript, htmlTemplate: contentTemplate, cssTemplate };
}
