import type { OverviewCode, OverviewContent, OverviewRow } from '../../chrome-extension/src/stream/overviewVariables';

export type DefinitionSort = 'source' | 'name' | 'value' | 'description';
export interface DefinitionViewState {
    filter?: string;
    sort?: DefinitionSort;
    ascending?: boolean;
    editingName?: boolean;
    nameDraft?: string;
    expanded?: Record<string, boolean>;
    status?: string;
    readonly?: boolean;
    busy?: boolean;
    error?: string;
    choosing?: boolean;
    targets?: { id: string; name: string }[];
}

const contentTemplate = `
<section class="definition flow-panel flow-text">
  <div class="definition-status" role="status">{{status}}</div>
  <button class="flow-button" data-click="definition:choose">Choose layout</button>
  {{#choosing}}<div class="definition-targets">{{#targets}}<button class="flow-button" data-click="definition:target:{{index}}">{{name}}</button>{{/targets}}{{^targets}}No layouts available.{{/targets}}</div>{{/choosing}}
  {{#hasTarget}}
  {{#readonly}}<p>Read-only. Clone this layout to edit it.</p>{{/readonly}}
  <div class="definition-toolbar">
    <button class="flow-button" data-click="definition:overlay" {{#busy}}disabled="disabled"{{/busy}}>Overlay</button>
    <button class="flow-button" data-click="definition:clone" {{#busy}}disabled="disabled"{{/busy}}>Clone</button>
    <button class="flow-button" data-click="definition:export" {{#busy}}disabled="disabled"{{/busy}}>Export</button>
    {{^readonly}}<button class="flow-button" data-click="definition:trash" {{#busy}}disabled="disabled"{{/busy}}>Move to trash</button>{{/readonly}}
  </div>
  {{#sections}}
  <section class="definition-section">
    <button type="button" class="definition-section-title" data-click="definition:toggle:{{key}}" aria-expanded="{{expanded}}">{{label}}</button>
    {{#expanded}}
      {{#information}}<dl>
        <dt>Name</dt><dd>{{#editingName}}<input aria-label="Layout name" data-state-input="definitionName" value="{{nameDraft}}"><button data-click="definition:save-name" aria-label="Confirm layout name" {{#busy}}disabled="disabled"{{/busy}}>✓</button><button data-click="definition:cancel-name" aria-label="Cancel layout name" {{#busy}}disabled="disabled"{{/busy}}>✕</button>{{/editingName}}{{^editingName}}{{name}}{{#editable}} <button data-click="definition:edit-name" aria-label="Edit layout name">✎</button>{{/editable}}{{/editingName}}</dd>
        <dt>Description</dt><dd>{{description}}</dd><dt>Author</dt><dd>{{author}}{{#editable}} <button data-click="definition:author" aria-label="Set author to my avatar" {{#busy}}disabled="disabled"{{/busy}}>👤</button>{{/editable}}</dd>
        <dt>Last modified</dt><dd>{{lastModified}}</dd><dt>Roles</dt><dd>{{roles}}</dd><dt>Dependencies</dt><dd>{{dependencies}}</dd><dt>Resize mode</dt><dd>{{resizeMode}}</dd>
      </dl>{{/information}}
      {{#variables}}<p>{{overlayContext}}</p>{{#usageUncertain}}<p role="status">Some variable usage could not be determined from the layout code.</p>{{/usageUncertain}}
        <input type="search" aria-label="Filter variables" placeholder="Filter variables" data-state-input="definitionFilter" value="{{filter}}">
        <p role="status">{{rowStatus}}</p><table class="flow-table"><thead><tr>{{#columns}}<th><button data-click="definition:sort:{{key}}">{{label}}</button></th>{{/columns}}</tr></thead><tbody>
        {{#rows}}<tr><td>{{source}}</td><td>{{name}}</td><td><button data-click="definition:copy:{{index}}" aria-label="Copy value of {{name}}">Copy</button> <span title="{{formula}}">{{value}}</span></td><td>{{description}}</td></tr>{{/rows}}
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
.definition-toolbar { display:flex; flex-wrap:wrap; gap:6px; }
.definition-section { margin:10px 0; }
.definition-section-title { display:block; position:sticky; top:0; width:100%; text-align:left; padding:6px 0; color:inherit; background:var(--color-surface,#202d40); border:0; font:inherit; cursor:pointer; }
.definition-section-title:focus-visible { outline:2px solid var(--color-accent,#a9cbff); outline-offset:2px; }
.definition dl { display:grid; grid-template-columns:auto 1fr; gap:.4em 1em; }
.definition dt { font-weight:bold; } .definition dd { margin:0; overflow-wrap:anywhere; }
.definition table { width:100%; border-collapse:collapse; table-layout:fixed; }
.definition th,.definition td { padding:4px; text-align:left; vertical-align:top; overflow-wrap:anywhere; }
.definition img { display:block; max-width:160px; max-height:100px; object-fit:contain; }
.definition pre { white-space:pre-wrap; overflow-wrap:anywhere; }
.definition .token.comment { color:#9aabae; } .definition .token.keyword,.definition .token.tag,.definition .token.selector { color:#e795d0; }
.definition .token.string,.definition .token.attr-value { color:#a9d78b; } .definition .token.function,.definition .token.property { color:#8fc8ef; } .definition .token.number { color:#e5b67f; }
`;

export function definitionSystemLayout() {
    return { name: 'Layout Definition', author: 'Entropia Flow', lastModified: 0, readonly: true, resizeMode: 'reflow' as const,
        htmlTemplate: contentTemplate, cssTemplate };
}

export function definitionContentLayout() {
    return definitionSystemLayout();
}

/** Recognize the built-in Definition layout and unmodified copies. */
export function isDefinitionHost(id: string, template?: string): boolean {
    return id === 'entropiaflow.layout-definition' || template === definitionSystemLayout().htmlTemplate;
}

/** Build the layout view from one inspected definition and one window's local state. */
export function buildDefinitionData(rows: OverviewRow[], code: OverviewCode | undefined, content: OverviewContent | undefined, state: DefinitionViewState = {}) {
    const filter = state.filter ?? '';
    const columns: DefinitionSort[] = ['source', 'name', 'value', 'description'];
    const sort = state.sort && columns.includes(state.sort) ? state.sort : 'name';
    const shown = rows.map((row, index) => ({ ...row, index }))
        .filter(row => columns.some(key => (row[key] ?? '').toLocaleLowerCase().includes(filter.toLocaleLowerCase())))
        .sort((a, b) => (a[sort] ?? '').localeCompare(b[sort] ?? '') * (state.ascending === false ? -1 : 1));
    const information = content?.information;
    const views: Record<string, object> = {
        information: { information: { ...information, editingName: !!state.editingName, nameDraft: state.nameDraft ?? information?.name ?? '' } },
        variables: { variables: { overlayContext: content?.overlayContext ?? '', usageUncertain: !!content?.usageUncertain, filter, rows: shown,
            rowStatus: !rows.length ? 'No variables are available or referenced.' : !shown.length ? 'No variables match the filter.' : '',
            columns: columns.map(key => ({ key, label: key[0].toUpperCase() + key.slice(1) })) } },
        images: { images: { items: (content?.images ?? []).map(image => ({ ...image, valid: /^(?:data:image\/(?:png|jpeg|gif|webp|svg\+xml);|https?:\/\/)/i.test(image.value) })) } },
        javascript: { source: { highlighted: code?.javascript ?? '' } }, css: { source: { highlighted: code?.css ?? '' } }, html: { source: { highlighted: code?.html ?? '' } },
    };
    return { status: state.error || state.status || 'Loading…', readonly: !!state.readonly, busy: !!state.busy, hasTarget: !!content?.information, choosing: !!state.choosing, targets: (state.targets ?? []).map((target, index) => ({ ...target, index })),
        sections: ([['information', 'Information'], ['variables', 'Variables'], ['images', 'Images'], ['javascript', 'JavaScript'], ['css', 'CSS'], ['html', 'HTML']] as const)
            .map(([key, label]) => ({ key, label, expanded: !!state.expanded?.[key], ...views[key] })) };
}
