/** Normal layout using version data supplied by the stream host. */
export const LAYOUT_DIFF_ID = 'entropiaflow.layout-diff';
export function layoutDiffLayout() {
    return {
        name: 'Layout diff', author: 'Entropia Flow', lastModified: 0, resizeMode: 'reflow' as const,
        description: 'Compare two saved versions of a layout.',
        htmlTemplate: `<section class="diff flow-panel flow-text"><h2>Layout diff: {{layoutVersionData.targetName}}</h2><p role="status">{{layoutVersionData.error}}{{#layoutVersionData.changed}}History changed; unavailable selections were replaced.{{/layoutVersionData.changed}}</p><div class="selectors"><label>First version <select class="flow-select" aria-label="First version" data-state-input="layoutDiffFirst">{{#layoutVersionData.versions}}<option value="{{id}}" {{#first}}selected{{/first}}>{{label}}</option>{{/layoutVersionData.versions}}</select></label><label>Second version <select class="flow-select" aria-label="Second version" data-state-input="layoutDiffSecond">{{#layoutVersionData.versions}}<option value="{{id}}" {{#second}}selected{{/second}}>{{label}}</option>{{/layoutVersionData.versions}}</select></label></div><div class="results">{{#layoutVersionData.same}}<p>No differences.</p>{{/layoutVersionData.same}}{{#layoutVersionData.changes}}<section><h3>{{field}}</h3><p>− First version &nbsp; + Second version</p><pre>{{#lines}}<span class="{{kind}}">{{text}}
</span>{{/lines}}</pre></section>{{/layoutVersionData.changes}}</div></section>`,
        cssTemplate: `.diff{box-sizing:border-box;width:100%;height:100%;padding:1rem;display:flex;flex-direction:column;gap:.6rem}.selectors{display:flex;gap:1rem;flex-wrap:wrap}.results{overflow:auto;flex:1}.added{background:rgba(35,150,70,.24)}.removed{background:rgba(200,55,55,.24)}.added,.removed,.same,.changed{display:block}pre{white-space:pre-wrap;overflow-wrap:anywhere}select:focus-visible{outline:2px solid currentColor}`,
    };
}
