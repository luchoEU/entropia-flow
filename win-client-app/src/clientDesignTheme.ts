import { OverlayDesignSystems, DEFAULT_SYSTEM_ID, STANDARD_COMPONENT_CLASSES, matchPalette, type DesignState, type DesignSystem } from './overlayDesignSystems';
import { StandaloneStorage } from './standaloneStorage';

export interface ClientTheme { variables: Record<string, string>; css: string }

export function paletteNotice(state: DesignState, backgroundType: number | undefined): string {
    const missing = !state.systems[state.selectedId];
    const system = state.systems[state.selectedId] ?? state.systems[DEFAULT_SYSTEM_ID];
    if (!system) throw new Error('Design system is unavailable');
    const unmatched = backgroundType !== undefined && matchPalette(system, backgroundType).unsuitable;
    return [missing ? 'The selected design system is unavailable; using the built-in default.' : '',
        unmatched ? 'No matching palette is available; using the default palette.' : ''].filter(Boolean).join(' ');
}

/** Read-only theme resolution: no saved layouts or palette assignments are rewritten. */
export function buildClientTheme(state: DesignState, layoutId?: string, backgroundType?: number): ClientTheme {
    const system = state.systems[state.selectedId] ?? state.systems[DEFAULT_SYSTEM_ID];
    if (!system) throw new Error('Design system is unavailable');
    const palette = backgroundType !== undefined ? matchPalette(system, backgroundType).palette
        : system.palettes.find(item => item.id === system.defaultPaletteId);
    if (!palette) throw new Error('Design palette is unavailable');
    return { variables: { ...palette.colors }, css: [system.css, ...Object.values(system.customComponents ?? {}).map(component => component.css)].join('\n') };
}

export function themeCss(theme: ClientTheme, scope: string): string {
    const variables = Object.entries(theme.variables).map(([name, value]) => `${name}:${value};`).join('');
    const scrollbars = `
${scope}, ${scope} * { scrollbar-width: thin; scrollbar-color:var(--color-text-muted) var(--color-surface); }
${scope}:hover, ${scope} *:hover { scrollbar-color:var(--color-accent) var(--color-surface); }
${scope}::-webkit-scrollbar, ${scope} *::-webkit-scrollbar { width: 10px; height: 10px; }
${scope}::-webkit-scrollbar-track, ${scope} *::-webkit-scrollbar-track,
${scope}::-webkit-scrollbar-corner, ${scope} *::-webkit-scrollbar-corner { background: var(--color-surface); }
${scope}::-webkit-scrollbar-thumb, ${scope} *::-webkit-scrollbar-thumb { background: var(--color-text-muted); border: 2px solid var(--color-surface); border-radius: 6px; }
${scope}::-webkit-scrollbar-thumb:hover, ${scope} *::-webkit-scrollbar-thumb:hover { background: var(--color-accent); }
`;
    return `${scope}{${variables}}\n${scrollbars}\n${theme.css}`;
}

const bundledIds = new Set(['entropiaflow.default', 'entropiaflow.hunt', 'entropiaflow.inventory-change', 'entropiaflow.trader-auction', 'entropiaflow.trader-owned-items', 'entropiaflow.chat-trade', 'entropiaflow.loot', 'entropiaflow.globals', 'entropiaflow.skills', 'entropiaflow.received-damage', 'entropiaflow.inventory', 'entropiaflow.variables', 'entropiaflow.refined', 'entropiaflow.history']);
const bundledSkin = `
.layout-root .root, .layout-root .skill-container, .layout-root .inventory, .layout-root .variables, .layout-root .loot-container, .layout-root .loot-toggles { color: var(--color-text, inherit); }
.layout-root .skill-container { border-color: var(--color-border, #53657b); }
.layout-root .skill-header, .layout-root .skill-total, .layout-root th { background: var(--color-surface, #202b3a); color: var(--color-text, inherit); }
.layout-root .tab.active, .layout-root .amount, .layout-root .skill-row .col-val, .layout-root .skill-total .col-val { color: var(--color-accent, currentColor); }
.layout-root .skill-row .col-cnt, .layout-root .skill-total .col-cnt { color: var(--color-warning, currentColor); }
.layout-root .skill-row .col-pct, .layout-root .m-name, .layout-root .empty { color: var(--color-text-muted, currentColor); }
.layout-root .stats > div, .layout-root .return, .layout-root .entry { background: var(--color-surface, rgba(0,0,0,.3)); color: var(--color-text, inherit); }
.layout-root .loot-toggle.active { background: var(--color-accent, currentColor); color: var(--color-on-accent, inherit); }
.layout-root .unavailable { background: var(--color-error, #8b2929); color: var(--color-background, #fff); }
.layout-root input[type=search] { background: var(--color-surface, #fff); color: var(--color-text, #111); border: 1px solid var(--color-border, #888); }
`;

/** Decorate bundled read-only templates for rendering only; stored layouts stay untouched. */
export function decorateBundledLayout<T extends { readonly?: boolean; htmlTemplate?: string; cssTemplate?: string }>(id: string, layout: T): T {
    if (!bundledIds.has(id) || !layout.readonly || !layout.htmlTemplate) return layout;
    let html = layout.htmlTemplate.replace(/(<[a-z][^>]*?\bclass=)(['"])([^'"]*)\2/i, (_match, prefix: string, quote: string, classes: string) => `${prefix}${quote}${classes} flow-text${quote}`);
    html = html.replace(/<table\b([^>]*)>/gi, (_match, attrs: string) => /\bclass\s*=/.test(attrs)
        ? `<table${attrs.replace(/class=(['"])([^'"]*)\1/i, (_m: string, q: string, value: string) => `class=${q}${value} flow-table${q}`)}>`
        : `<table class="flow-table"${attrs}>`);
    return { ...layout, htmlTemplate: html, cssTemplate: `${layout.cssTemplate ?? ''}\n${bundledSkin}` };
}

/** Add the selected system to any client-rendered layout without changing its saved definition. */
export function styleClientLayout<T extends { readonly?: boolean; htmlTemplate?: string; cssTemplate?: string; backgroundType?: number }>(id: string, layout: T, state: DesignState): T {
    const paletteLayoutId = id.startsWith('entropiaflow.client.') ? undefined : id;
    const theme = buildClientTheme(state, paletteLayoutId, layout.backgroundType);
    const decorated = decorateBundledLayout(id, layout);
    const fallback = Object.values(state.layoutFallbacks?.[id] ?? {}).map(component => component.css).join('\n');
    return { ...decorated, cssTemplate: `${decorated.cssTemplate ?? ''}\n.layout-root{color:var(--color-text, inherit)}\n${fallback}\n${themeCss(theme, '.layout-root')}` };
}

export function watchClientDesignTheme(onChange: (state: DesignState) => void, onError?: (error: unknown) => void): () => void {
    const native = { getData: (key: string) => Neutralino.storage.getData(key), setData: (key: string, value: string | null) => Neutralino.storage.setData(key, value as string), getKeys: () => Neutralino.storage.getKeys() };
    const manager = new OverlayDesignSystems(new StandaloneStorage(native, 'design-systems'));
    let last = ''; let busy = false; let stopped = false;
    const refresh = async () => {
        if (busy || stopped) return;
        busy = true;
        try {
            const state = await manager.load();
            if (stopped) return;
            const fingerprint = JSON.stringify([state.selectedId, state.systems, state.trash, state.layoutPalettes, state.layoutFallbacks]);
            if (fingerprint !== last) { last = fingerprint; onChange(state); }
        } catch (error) { if (!stopped) onError?.(error); }
        finally { busy = false; }
    };
    void refresh(); const timer = setInterval(() => { void refresh(); }, 1000);
    return () => { stopped = true; clearInterval(timer); };
}

export function applyDocumentTheme(doc: Document, theme: ClientTheme): void {
    let style = doc.getElementById('client-design-theme') as HTMLStyleElement | null;
    if (!style) { style = doc.createElement('style'); style.id = 'client-design-theme'; doc.head.append(style); }
    style.textContent = themeCss(theme, ':root');
}

/** Style an inert specification document without rewriting its persisted HTML. */
export function themedSpecification(source: string, theme: ClientTheme, parser: DOMParser = new DOMParser()): string {
    const parsed = parser.parseFromString(source, 'text/html');
    if (!parsed.querySelector('meta[charset]')) { const charset = parsed.createElement('meta'); charset.setAttribute('charset', 'utf-8'); parsed.head.prepend(charset); }
    parsed.body.classList.add('flow-panel', 'flow-text');
    const style = parsed.createElement('style');
    style.textContent = (`body{font-family:system-ui,sans-serif;}\n${themeCss(theme, ':root')}\nbody{background:var(--color-surface);color:var(--color-text);}`)
        .replace(/<\/style/gi, '<\\/style');
    parsed.head.append(style);
    return `<!doctype html>${parsed.documentElement.outerHTML}`;
}

/** Add a deterministic, live reference without rewriting the saved specification. */
export function designSystemSpecification(source: string, name: string, theme: ClientTheme, parser: DOMParser = new DOMParser(), system?: Pick<DesignSystem, 'palettes' | 'exampleMarkup' | 'customComponents'>): string {
    const doc = parser.parseFromString(themedSpecification(source, theme, parser), 'text/html');
    const heading = doc.body.firstElementChild;
    const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    if (heading?.tagName === 'H1' && normalize(heading.textContent ?? '') === normalize(name)) heading.remove();
    // Omit legacy authored mockup sections from the preview without changing saved HTML.
    for (const title of Array.from(doc.body.querySelectorAll('h1,h2,h3,h4,h5,h6'))) {
        if (!title.isConnected || !/^mock[ -]?up$/i.test((title.textContent ?? '').trim())) continue;
        const level = Number(title.tagName.slice(1));
        let next = title.nextSibling;
        while (next) {
            const following = next.nextSibling;
            if (next.nodeType === 1 && /^H[1-6]$/.test((next as Element).tagName) && Number((next as Element).tagName.slice(1)) <= level) break;
            next.parentNode?.removeChild(next);
            next = following;
        }
        title.remove();
    }
    if (system) {
        const style = doc.createElement('style');
        style.textContent = `.generated-reference{margin-top:2rem}.generated-reference>h2{margin-top:1.5rem}.generated-palettes{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:.75rem}.generated-palette{background:var(--color-surface);color:var(--color-text);border:1px solid var(--color-border);border-radius:.35rem;padding:.75rem}.generated-palette h4{margin:0 0 .6rem}.generated-colors{display:grid;gap:.3rem}.generated-color{display:flex;align-items:center;gap:.4rem}.generated-color code{font-size:.8em;overflow-wrap:anywhere}.generated-swatch{display:inline-block;width:1.5rem;height:1.5rem;flex:none;border:1px solid var(--color-border);border-radius:.2rem}.generated-examples{display:grid;gap:.75rem}.generated-spacing-content{outline:1px dashed var(--color-accent)}.generated-spacing-content span{outline:1px dashed var(--color-accent)}.generated-control-table{width:100%;border-collapse:collapse}.generated-control-table>tbody>tr>th,.generated-control-table>tbody>tr>td{padding:.65rem;text-align:left;vertical-align:top;border-bottom:1px solid var(--color-border)}.generated-control-table>tbody>tr>th{width:10rem}.generated-control-table>tbody>tr>td>*{max-width:100%}`;
        doc.head.append(style);
        const reference = doc.createElement('section'); reference.className = 'generated-reference'; reference.setAttribute('aria-label', 'Generated visual style reference');
        reference.innerHTML = `<h2>Visual style reference</h2><h3>Palette colors</h3><p>Swatches show the current palette values.</p><div class="generated-palettes"></div><section data-reference="typography"><h3>Typography</h3><div class="generated-examples"><h2 class="flow-heading">Heading</h2><p class="flow-text">Body text <strong>and emphasis</strong></p><span class="flow-label">Label</span><span class="flow-muted">Muted supporting text</span></div></section><section data-reference="spacing"><h3>Spacing</h3><p>The outlines show the actual spacing of the shared panel and labeled-value components.</p><div class="generated-examples"><div class="flow-panel"><div class="generated-spacing-content">Panel content and padding</div></div><div class="flow-labeled-value generated-spacing-content"><span class="flow-value-label">Label</span><span class="flow-value">42</span><span class="flow-unit">PED</span></div></div></section><section data-reference="borders"><h3>Borders and corners</h3><div class="generated-examples"><div class="flow-panel">Panel border and corners</div><hr class="flow-separator"><table class="flow-table"><thead><tr><th>Table border</th></tr></thead><tbody><tr><td>Example</td></tr></tbody></table></div></section><section data-reference="components"><h3>Components</h3><p>Examples use the design system’s shared markup and styles.</p><div class="generated-components"></div></section>`;
        const palettes = reference.querySelector('.generated-palettes')!;
        const addPalette = (id: string, label: string, colors: Record<string, string>) => {
            const section = doc.createElement('section'); section.className = 'generated-palette'; section.dataset.palette = id;
            for (const [key, value] of Object.entries(colors)) section.style.setProperty(key, value);
            const title = doc.createElement('h4'); title.textContent = label; section.append(title);
            const list = doc.createElement('div'); list.className = 'generated-colors';
            for (const color of Object.keys(colors)) {
                const row = doc.createElement('div'); row.className = 'generated-color'; row.dataset.color = color;
                const swatch = doc.createElement('span'); swatch.className = 'generated-swatch'; swatch.setAttribute('aria-hidden', 'true'); swatch.setAttribute('style', `background:var(${color})`);
                const label = doc.createElement('code'); label.textContent = color; row.append(swatch, label); list.append(row);
            }
            section.append(list); palettes.append(section);
        };
        for (const palette of system.palettes) addPalette(palette.id, palette.name, palette.colors);
        const components = reference.querySelector('.generated-components')!;
        const examples = doc.createElement('template'); examples.innerHTML = system.exampleMarkup;
        const table = doc.createElement('table'); table.className = 'flow-table generated-control-table';
        const head = doc.createElement('thead'); head.innerHTML = '<tr><th scope="col">Component</th><th scope="col">Example</th></tr>'; table.append(head);
        const rows = doc.createElement('tbody'); table.append(rows);
        const labels: Record<string, string> = {
            'flow-heading': 'Heading', 'flow-text': 'Text', 'flow-label': 'Label', 'flow-labeled-value': 'Labeled value',
            'flow-panel': 'Panel', 'flow-list': 'List', 'flow-table': 'Table', 'flow-progress': 'Progress indicator',
            'flow-button': 'Button', 'flow-status': 'Status indicator', 'flow-image': 'Image', 'flow-separator': 'Separator',
            'flow-media': 'Audio/video media', 'flow-toggle': 'Toggle', 'flow-badge': 'Badge', 'flow-select': 'Select',
        };
        const addRow = (id: string, label: string, example: Node | null) => {
            const row = doc.createElement('tr'); row.dataset.component = id;
            const name = doc.createElement('th'); name.scope = 'row'; name.textContent = label;
            const cell = doc.createElement('td');
            if (example) cell.append(example.cloneNode(true)); else cell.textContent = 'Example unavailable';
            row.append(name, cell); rows.append(row);
        };
        for (const component of STANDARD_COMPONENT_CLASSES) {
            const found = examples.content.querySelectorAll(`.${component}`);
            const preview = doc.createDocumentFragment();
            for (const element of Array.from(found)) preview.append(element.cloneNode(true));
            addRow(component, labels[component], found.length ? preview : null);
        }
        for (const [name, component] of Object.entries(system.customComponents ?? {})) {
            const custom = doc.createElement('template'); custom.innerHTML = component.exampleMarkup;
            addRow(`custom:${name}`, name, custom.content);
        }
        components.append(table);
        doc.body.append(reference);
    }
    return `<!doctype html>${doc.documentElement.outerHTML}`;
}
