/** Normal layout using the editable layout versions module. */
export const LAYOUT_DIFF_ID = 'entropiaflow.layout-diff';
export function layoutDiffLayout() {
    return {
        name: 'Layout Comparer', roles: ['design'], author: 'Entropia Flow', lastModified: 0, resizeMode: 'reflow' as const,
        description: 'Compare two saved versions of a layout.', dependencies: ['layoutVersions'],
        htmlTemplate: `<section class="diff flow-panel flow-text"><h2>Layout Comparer: {{layoutVersions.targetName}}</h2><p role="status">{{layoutVersions.error}}{{#layoutVersions.changed}}History changed; unavailable selections were replaced.{{/layoutVersions.changed}}</p><div class="selectors"><label>First version <select class="flow-select" aria-label="First version" data-state-input="layoutDiffFirst">{{#layoutVersions.firstVersions}}<option value="{{id}}" {{#first}}selected{{/first}}>{{label}}</option>{{/layoutVersions.firstVersions}}</select></label><label>Second version <select class="flow-select" aria-label="Second version" data-state-input="layoutDiffSecond">{{#layoutVersions.versions}}<option value="{{id}}" {{#second}}selected{{/second}}>{{label}}</option>{{/layoutVersions.versions}}</select></label></div><div class="results">{{#layoutVersions.empty}}<p>No earlier or alternative version is available to compare.</p>{{/layoutVersions.empty}}{{#layoutVersions.same}}<p>No differences.</p>{{/layoutVersions.same}}{{#layoutVersions.changes}}<section><h3>{{field}}</h3><p>− First version &nbsp; + Second version</p><pre>{{#lines}}<span class="{{kind}}">{{text}}
</span>{{/lines}}</pre></section>{{/layoutVersions.changes}}</div></section>`,
        cssTemplate: `.diff{box-sizing:border-box;width:100%;height:100%;padding:1rem;display:flex;flex-direction:column;gap:.6rem}.selectors{display:flex;gap:1rem;flex-wrap:wrap}.results{overflow:auto;flex:1}.added{background:rgba(35,150,70,.24)}.removed{background:rgba(200,55,55,.24)}.added,.removed,.same,.changed{display:block}pre{white-space:pre-wrap;overflow-wrap:anywhere}select:focus-visible{outline:2px solid currentColor}`,
    };
}
