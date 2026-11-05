/** Built-in background browser; the desktop host supplies its interactive content. */
export const BACKGROUNDS_LAYOUT_ID = 'entropiaflow.backgrounds';

export function backgroundsSystemLayout() {
    return {
        name: 'Backgrounds', author: 'Entropia Flow', lastModified: 0,
        description: 'Preview and select overlay backgrounds.', readonly: true, stared: false,
        resizeMode: 'reflow' as const,
        htmlTemplate: '<section class="background-browser flow-panel flow-text" data-background-browser><p>Background selection is available in the desktop client.</p></section>',
        cssTemplate: `.layout-root .background-browser.flow-panel{background:transparent}.background-browser{min-width:300px;min-height:200px;box-sizing:border-box}.background-browser h2{margin:0 0 .75rem}.background-browser label{display:block;margin-bottom:.7rem}.background-browser select{max-width:100%;margin-left:.5rem}.background-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:.6rem}.background-card{position:relative;height:110px;border:1px solid var(--color-border);border-radius:.35rem;overflow:hidden}.background-preview{position:absolute;inset:0;background:repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 / 16px 16px;overflow:hidden}.background-card-actions{position:absolute;inset:auto .35rem .35rem;display:flex;align-items:center;gap:.3rem;padding:.2rem .3rem;border-radius:.25rem;background:rgba(0,0,0,.75);color:#fff}.background-card-actions button:first-child{flex:1;text-align:left;background:transparent;color:inherit;border:0}.background-star{font-size:1.3em;color:#ffdc62;background:transparent;border:0;cursor:pointer}.background-card-actions button:focus-visible{outline:2px solid #fff;outline-offset:1px}.background-status{min-height:1.4em}`,
    };
}
