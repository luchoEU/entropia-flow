import { OverlayDesignSystems, DEFAULT_SYSTEM_ID, matchPalette, type DesignState } from './overlayDesignSystems';
import { StandaloneStorage } from './standaloneStorage';

export interface ClientTheme { variables: Record<string, string>; css: string }

/** Read-only theme resolution: no saved layouts or palette assignments are rewritten. */
export function buildClientTheme(state: DesignState, layoutId?: string, backgroundType?: number): ClientTheme {
    const system = state.systems[state.selectedId] ?? state.systems[DEFAULT_SYSTEM_ID];
    if (!system) throw new Error('Design system is unavailable');
    const paletteId = layoutId ? state.layoutPalettes[layoutId] : undefined;
    const palette = system.palettes.find(item => item.id === paletteId)
        ?? (layoutId && backgroundType !== undefined ? matchPalette(system, backgroundType).palette : undefined)
        ?? system.palettes.find(item => item.id === system.defaultPaletteId) ?? system.palettes[0];
    if (!palette) throw new Error('Design palette is unavailable');
    return { variables: { ...palette.colors }, css: [system.css, ...Object.values(system.customComponents ?? {}).map(component => component.css)].join('\n') };
}

export function themeCss(theme: ClientTheme, scope: string): string {
    const variables = Object.entries(theme.variables).map(([name, value]) => `${name}:${value};`).join('');
    return `${scope}{${variables}}\n${theme.css}`;
}

const bundledIds = new Set(['entropiaflow.default', 'entropiaflow.hunt', 'entropiaflow.loot', 'entropiaflow.globals', 'entropiaflow.skills', 'entropiaflow.inventory', 'entropiaflow.variables']);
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
    parsed.body.classList.add('flow-panel', 'flow-text');
    const style = parsed.createElement('style');
    style.textContent = (`${themeCss(theme, ':root')}\nbody{background:var(--color-surface);color:var(--color-text);}`)
        .replace(/<\/style/gi, '<\\/style');
    parsed.head.append(style);
    return `<!doctype html>${parsed.documentElement.outerHTML}`;
}
