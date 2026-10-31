import { getUsedVariablesInTemplate } from '../../chrome-extension/src/stream/templateVariables';
import { validateCss, validateNoAutoplay } from './overlayValidation';
import type IStorageArea from '../../chrome-extension/src/chrome/IStorageArea';

const DESIGN_KEY = 'overlay-design-systems-v1';
const DEFAULT_SYSTEM_ID = 'entropiaflow.default';
const STANDARD_COMPONENT_CLASSES = ['flow-heading', 'flow-text', 'flow-label', 'flow-labeled-value', 'flow-panel', 'flow-list', 'flow-table', 'flow-progress', 'flow-button', 'flow-status', 'flow-image', 'flow-separator', 'flow-media', 'flow-toggle', 'flow-badge', 'flow-select'] as const;
const REQUIRED_COLORS = ['--color-background', '--color-surface', '--color-text', '--color-text-muted', '--color-border', '--color-accent', '--color-on-accent', '--color-success', '--color-warning', '--color-error'] as const;

type Palette = { id: string; name: string; colors: Record<string, string>; suitableFor?: ('light' | 'dark')[] };
type CustomComponent = { className: string; css: string; exampleMarkup: string };
type DesignSystem = { id: string; name: string; specification: string; css: string; exampleMarkup: string; palettes: Palette[]; defaultPaletteId: string; customComponents?: Record<string, CustomComponent>; readonly?: boolean };
type Message = { role: 'user' | 'assistant' | 'system'; text: string };
type History = { undo: DesignSystem[]; redo: DesignSystem[]; conversation?: Message[] };
type DesignState = { systems: Record<string, DesignSystem>; trash: Record<string, DesignSystem>; selectedId: string; layoutPalettes: Record<string, string>; paletteDefinitions?: Record<string, Palette>; layoutFallbacks?: Record<string, Record<string, CustomComponent>>; histories: Record<string, History> };
type LayoutBackgrounds = Record<string, { backgroundType: number; htmlTemplate?: string }>;

const darkColors: Record<string, string> = {
    '--color-background': '#101722', '--color-surface': '#202b3a', '--color-text': '#f3f6fa', '--color-text-muted': '#b7c4d4',
    '--color-border': '#53657b', '--color-accent': '#83b8ff', '--color-on-accent': '#102033', '--color-success': '#86d8a2',
    '--color-warning': '#f4cb70', '--color-error': '#ff9d9d',
};
const lightColors: Record<string, string> = {
    '--color-background': '#f5f7fa', '--color-surface': '#ffffff', '--color-text': '#162231', '--color-text-muted': '#4b5e73',
    '--color-border': '#9aabba', '--color-accent': '#245a9d', '--color-on-accent': '#ffffff', '--color-success': '#16733b',
    '--color-warning': '#855800', '--color-error': '#ac2828',
};
const standardMarkup = `<h2 class="flow-heading">Heading</h2><p class="flow-text">Body text <span class="flow-label">Label</span></p>
<div class="flow-labeled-value"><span class="flow-value-label">Value</span><span class="flow-value">42</span><span class="flow-unit">PED</span></div>
<section class="flow-panel"><header class="flow-panel-header"><span class="flow-panel-icon" aria-hidden="true">◆</span><strong class="flow-panel-title">Panel</strong><span class="flow-panel-controls"><button class="flow-button" type="button" aria-expanded="true">Toggle</button></span></header><div class="flow-panel-content">Content</div></section>
<ul class="flow-list"><li class="flow-list-item"><span class="flow-list-icon" aria-hidden="true">◆</span><span class="flow-list-primary">Item</span><span class="flow-list-secondary">Detail</span><span class="flow-list-value">42</span></li></ul><p class="flow-empty">No items</p>
<table class="flow-table"><thead><tr><th>Heading</th></tr></thead><tbody><tr><td>Value</td></tr></tbody></table>
<div class="flow-progress"><span class="flow-progress-label">Progress</span><progress value="4" max="10">40%</progress><span class="flow-progress-value">4 / 10</span></div>
<button class="flow-button" type="button"><span class="flow-button-icon" aria-hidden="true">◆</span><span class="flow-button-label">Action</span></button><span class="flow-status"><span class="flow-status-marker" aria-hidden="true">●</span><span class="flow-status-label">Ready</span></span>
<img class="flow-image" alt="Example" src=""><span class="flow-image-fallback">Image unavailable</span><hr class="flow-separator"><div class="flow-separator flow-separator-vertical" role="separator" aria-orientation="vertical"></div>
<audio class="flow-media" controls></audio><video class="flow-media" controls></video><span class="flow-media-fallback">Media unavailable</span>
<label class="flow-toggle"><input type="checkbox"><span class="flow-toggle-label">Enabled</span></label><span class="flow-badge">3</span>
<label class="flow-select"><span class="flow-select-label">Option</span><select><option>One</option></select></label>`;
const defaultSpecification = `<h1>Entropia Flow</h1><p>A clear, compact overlay style.</p><h2>Mockup</h2>
<section class="flow-panel"><header class="flow-panel-header"><strong class="flow-panel-title">Hunt overview</strong><span class="flow-badge">Live</span></header><div class="flow-panel-content"><p class="flow-text">A compact overview of a session.</p><div class="flow-labeled-value"><span class="flow-value-label">Return</span><span class="flow-value">96.4</span><span class="flow-unit">%</span></div><div class="flow-progress"><span class="flow-progress-label">Goal</span><progress value="7" max="10">70%</progress><span class="flow-progress-value">7 / 10</span></div><button class="flow-button" type="button">View details</button></div></section>`;
const defaultSystem: DesignSystem = {
    id: DEFAULT_SYSTEM_ID, name: 'Entropia Flow', readonly: true, defaultPaletteId: 'dark',
    specification: defaultSpecification,
    exampleMarkup: standardMarkup,
    css: '.flow-panel{background:var(--color-surface);color:var(--color-text);border:1px solid var(--color-border);padding:.75rem;border-radius:.35rem}.flow-text{color:var(--color-text)}.flow-muted{color:var(--color-text-muted)}.flow-button{background:var(--color-accent);color:var(--color-on-accent);border:1px solid var(--color-border);padding:.3rem .6rem}.flow-badge{background:var(--color-accent);color:var(--color-on-accent);border-radius:1rem;padding:.1rem .45rem}.flow-separator{border:0;border-top:1px solid var(--color-border)}.flow-separator-vertical{border:0;border-left:1px solid var(--color-border);height:1em}.flow-heading,.flow-label,.flow-value,.flow-list-primary{color:var(--color-text)}.flow-value-label,.flow-unit,.flow-list-secondary,.flow-empty{color:var(--color-text-muted)}.flow-labeled-value,.flow-panel-header,.flow-list-item,.flow-status,.flow-toggle,.flow-select{display:flex;align-items:center;gap:.4rem}.flow-panel-title,.flow-list-primary{flex:1}.flow-list{list-style:none;padding:0}.flow-table{border-collapse:collapse;color:var(--color-text)}.flow-table th,.flow-table td{border-bottom:1px solid var(--color-border);padding:.25rem .5rem}.flow-progress progress{accent-color:var(--color-accent)}.flow-button:hover{filter:brightness(1.1)}.flow-button:active{filter:brightness(.9)}.flow-button:disabled,.flow-toggle input:disabled,.flow-select select:disabled{opacity:.5}.flow-status-marker{color:var(--color-success)}.flow-image,.flow-media{max-width:100%}',
    palettes: [{ id: 'dark', name: 'Dark', colors: darkColors, suitableFor: ['dark'] }, { id: 'light', name: 'Light', colors: lightColors, suitableFor: ['light'] }],
};

function isColor(value: string): boolean {
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') return CSS.supports('color', value);
    return /^(?:#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|[a-z]+|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|var)\([^;{}]+\))$/i.test(value.trim());
}

function validate(system: DesignSystem): void {
    if (!system || typeof system.id !== 'string' || !system.id || typeof system.name !== 'string' || typeof system.specification !== 'string' || typeof system.css !== 'string' || typeof system.exampleMarkup !== 'string' || !Array.isArray(system.palettes) || !system.palettes.length) throw new Error('Invalid design system');
    const classes = new Set([...system.exampleMarkup.matchAll(/class\s*=\s*["']([^"']*)["']/g)].flatMap(match => match[1].split(/\s+/)));
    for (const name of STANDARD_COMPONENT_CLASSES) if (!classes.has(name)) throw new Error(`Missing standard component ${name}`);
    getUsedVariablesInTemplate(system.css);
    getUsedVariablesInTemplate(system.exampleMarkup);
    validateNoAutoplay(system.exampleMarkup);
    validateNoAutoplay(system.specification);
    validateCss(system.css);
    const ids = new Set<string>();
    for (const palette of system.palettes) {
        if (!palette || typeof palette.id !== 'string' || !palette.id || ids.has(palette.id) || typeof palette.name !== 'string' || !palette.colors || typeof palette.colors !== 'object') throw new Error('Invalid palette');
        ids.add(palette.id);
        if (palette.suitableFor && (!Array.isArray(palette.suitableFor) || palette.suitableFor.some(value => value !== 'light' && value !== 'dark'))) throw new Error('Invalid palette suitability');
        for (const key of REQUIRED_COLORS) if (typeof palette.colors[key] !== 'string' || !palette.colors[key].trim()) throw new Error(`Missing palette color ${key}`);
        for (const [key, value] of Object.entries(palette.colors)) if (!/^--[a-zA-Z0-9_-]+$/.test(key) || typeof value !== 'string' || !value.trim() || /[;{}]/.test(value) || !isColor(value)) throw new Error(`Invalid palette color ${key}`);
    }
    if (system.customComponents !== undefined) {
        if (!system.customComponents || typeof system.customComponents !== 'object' || Array.isArray(system.customComponents)) throw new Error('Invalid custom components');
        for (const component of Object.values(system.customComponents)) if (!component || !/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(component.className) || typeof component.css !== 'string' || typeof component.exampleMarkup !== 'string') throw new Error('Invalid custom component');
        for (const component of Object.values(system.customComponents)) { getUsedVariablesInTemplate(component.css); getUsedVariablesInTemplate(component.exampleMarkup); validateNoAutoplay(component.exampleMarkup); validateCss(component.css); }
    }
    if (!ids.has(system.defaultPaletteId)) throw new Error('Default palette is missing');
}

function parseColor(value: string, allowComputed = true): number[] | undefined {
    const input = value.trim().toLowerCase();
    const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(input);
    if (hex) {
        const digits = hex[1].length <= 4 ? [...hex[1]].map(char => char + char).join('') : hex[1];
        const rgba = [0, 2, 4, 6].map(index => index < digits.length ? parseInt(digits.slice(index, index + 2), 16) : 255);
        return rgba;
    }
    const rgb = /^rgba?\((.*)\)$/.exec(input);
    if (rgb) {
        const parts = rgb[1].trim().split(/[\s,\/]+/);
        if (parts.length >= 3) {
            const values = parts.slice(0, 3).map(part => part.endsWith('%') ? parseFloat(part) * 2.55 : Number(part));
            const alpha = parts[3] === undefined ? 255 : parts[3].endsWith('%') ? parseFloat(parts[3]) * 2.55 : Number(parts[3]) * 255;
            if ([...values, alpha].every(Number.isFinite)) return [...values, alpha];
        }
    }
    const named: Record<string, string> = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', grey: '#808080', transparent: '#00000000' };
    if (named[input]) return parseColor(named[input], false);
    if (allowComputed && typeof document !== 'undefined' && document.body && typeof getComputedStyle === 'function' && !input.startsWith('var(')) {
        const element = document.createElement('span'); element.style.color = input;
        if (!element.style.color) return undefined;
        element.style.display = 'none'; document.body.append(element);
        const computed = getComputedStyle(element).color; element.remove();
        if (computed && computed !== input) return parseColor(computed, false);
    }
    return undefined;
}

function colorDistance(a: Palette | undefined, b: Palette): number | undefined {
    if (!a) return undefined;
    const distances: number[] = [];
    for (const key of REQUIRED_COLORS) {
        const x = parseColor(a.colors[key] ?? ''); const y = parseColor(b.colors[key] ?? '');
        if (!x || !y) continue;
        distances.push(x.reduce((sum, value, index) => sum + (value - y[index]) ** 2, 0));
    }
    return distances.length ? distances.reduce((sum, value) => sum + value, 0) / distances.length : undefined;
}

function matchPalette(system: DesignSystem, backgroundType: number, previous?: Palette): { palette: Palette; unsuitable: boolean } {
    // BackgroundType values and dark suitability follow the shared background list.
    const kind = [1, 2, 3, 4, 5, 7].includes(backgroundType) ? 'dark' : [0, 6].includes(backgroundType) ? 'light' : undefined;
    const suitable = kind ? system.palettes.filter(p => p.suitableFor?.includes(kind)) : [];
    const candidates = suitable.length ? suitable : system.palettes;
    const fallback = candidates.find(p => p.id === system.defaultPaletteId) ?? candidates[0];
    if (!kind || !previous || candidates.some(p => !p.suitableFor?.length)) return { palette: fallback, unsuitable: !!kind && !suitable.length };
    const ranked = candidates.map(palette => ({ palette, distance: colorDistance(previous, palette) }));
    if (ranked.some(item => item.distance === undefined)) return { palette: fallback, unsuitable: !suitable.length };
    ranked.sort((a, b) => a.distance! - b.distance! || (a.palette.id === fallback.id ? -1 : b.palette.id === fallback.id ? 1 : a.palette.id.localeCompare(b.palette.id)));
    return { palette: ranked[0].palette, unsuitable: !suitable.length };
}

class OverlayDesignSystems {
    private mutations: Promise<void> = Promise.resolve();
    constructor(private readonly area: IStorageArea) {}
    private async mutate<T>(operation: () => Promise<T>): Promise<T> {
        const result = this.mutations.then(operation);
        this.mutations = result.then(() => {}, () => {});
        return result;
    }
    async load(): Promise<DesignState> {
        const saved = await this.area.get(DESIGN_KEY) as DesignState | undefined;
        const state = saved ?? { systems: {}, trash: {}, selectedId: DEFAULT_SYSTEM_ID, layoutPalettes: {}, histories: {} };
        state.systems[DEFAULT_SYSTEM_ID] = structuredClone(defaultSystem);
        return state;
    }
    private async save(state: DesignState) { await this.area.set(DESIGN_KEY, state); }
    async create(id: string, name: string): Promise<void> { await this.clone(DEFAULT_SYSTEM_ID, id, name); }
    async setNotice(message: string): Promise<void> { await this.area.set('overlay-design-notice', message); }
    async notice(): Promise<string> { return (await this.area.get('overlay-design-notice') as string | undefined) ?? ''; }
    async clone(sourceId: string, id: string, name: string): Promise<void> { return this.mutate(() => this.cloneUnlocked(sourceId, id, name)); }

    private async cloneUnlocked(sourceId: string, id: string, name: string): Promise<void> {
        const state = await this.load(); const source = state.systems[sourceId];
        if (!source || !id || state.systems[id] || state.trash[id]) throw new Error('Missing system or conflicting ID');
        state.systems[id] = { ...structuredClone(source), id, name, readonly: false }; await this.save(state);
    }
    async apply(id: string, changes: Partial<DesignSystem>, current: () => boolean = () => true): Promise<void> { return this.mutate(() => this.applyUnlocked(id, changes, current)); }

    private async applyUnlocked(id: string, changes: Partial<DesignSystem>, current: () => boolean): Promise<void> {
        const state = await this.load(); const old = state.systems[id];
        if (!old || old.readonly) throw new Error('System is missing or read-only');
        if ('id' in changes || 'readonly' in changes) throw new Error('Cannot change system identity');
        const next = { ...old, ...structuredClone(changes) }; validate(next);
        if (JSON.stringify(old) === JSON.stringify(next)) return;
        const history = state.histories[id] ??= { undo: [], redo: [] }; history.undo.push(structuredClone(old)); history.redo = [];
        state.systems[id] = next; if (!current()) throw new Error('Design work was interrupted'); await this.save(state);
    }
    async moveHistory(id: string, direction: 'undo' | 'redo', current: () => boolean = () => true): Promise<void> { return this.mutate(() => this.moveHistoryUnlocked(id, direction, current)); }

    private async moveHistoryUnlocked(id: string, direction: 'undo' | 'redo', current: () => boolean): Promise<void> {
        const state = await this.load(); const old = state.systems[id]; const history = state.histories[id];
        if (!old || old.readonly || !history?.[direction].length) throw new Error(`Nothing to ${direction}`);
        const next = history[direction].pop()!; history[direction === 'undo' ? 'redo' : 'undo'].push(old); state.systems[id] = next; if (!current()) throw new Error('Design work was interrupted'); await this.save(state);
    }
    async conversation(id: string): Promise<Message[]> { const state = await this.load(); if (!state.systems[id]) throw new Error('System not found'); return state.histories[id]?.conversation ?? []; }
    async saveConversation(id: string, messages: Message[]): Promise<void> { return this.mutate(() => this.saveConversationUnlocked(id, messages)); }

    private async saveConversationUnlocked(id: string, messages: Message[]): Promise<void> {
        const state = await this.load(); if (!state.systems[id] || state.systems[id].readonly) throw new Error('System is missing or read-only');
        (state.histories[id] ??= { undo: [], redo: [] }).conversation = structuredClone(messages); await this.save(state);
    }
    async resolve(layouts: LayoutBackgrounds): Promise<string[]> { return this.mutate(() => this.resolveUnlocked(layouts)); }

    private async resolveUnlocked(layouts: LayoutBackgrounds): Promise<string[]> {
        const state = await this.load(); const notices: string[] = [];
        if (!state.systems[state.selectedId]) { state.selectedId = DEFAULT_SYSTEM_ID; notices.push('The selected design system is unavailable; using the built-in default.'); }
        const system = state.systems[state.selectedId];
        state.paletteDefinitions ??= {};
        for (const [id, layout] of Object.entries(layouts)) {
            if (!system.palettes.some(palette => palette.id === state.layoutPalettes[id])) {
                const match = matchPalette(system, layout.backgroundType, state.paletteDefinitions[id]);
                state.layoutPalettes[id] = match.palette.id;
                state.paletteDefinitions[id] = structuredClone(match.palette);
                if (match.unsuitable) notices.push(`No suitable palette for ${id}; using ${match.palette.name}.`);
            } else {
                state.paletteDefinitions[id] = structuredClone(system.palettes.find(palette => palette.id === state.layoutPalettes[id])!);
            }
        }
        await this.save(state); return notices;
    }
    async setPalette(layoutId: string, paletteId: string): Promise<void> { return this.mutate(() => this.setPaletteUnlocked(layoutId, paletteId)); }

    private async setPaletteUnlocked(layoutId: string, paletteId: string): Promise<void> {
        const state = await this.load(); const system = state.systems[state.selectedId];
        if (!system?.palettes.some(palette => palette.id === paletteId)) throw new Error('Palette not found');
        state.layoutPalettes[layoutId] = paletteId; state.paletteDefinitions ??= {};
        state.paletteDefinitions[layoutId] = structuredClone(system.palettes.find(palette => palette.id === paletteId)!); await this.save(state);
    }
    async styles(layouts: LayoutBackgrounds): Promise<{ styles: Record<string, string>, notices: string[] }> { return this.mutate(() => this.stylesUnlocked(layouts)); }

    private async stylesUnlocked(layouts: LayoutBackgrounds): Promise<{ styles: Record<string, string>, notices: string[] }> {
        const notices = await this.resolveUnlocked(layouts); const state = await this.load(); const system = state.systems[state.selectedId];
        return { notices, styles: Object.fromEntries(Object.keys(layouts).map(id => {
            const palette = system.palettes.find(item => item.id === state.layoutPalettes[id])!;
            const variables = Object.entries(palette.colors).map(([key, value]) => `${key}:${value};`).join('');
            const fallback = Object.values(state.layoutFallbacks?.[id] ?? {}).map(component => component.css).join('\n');
            const custom = Object.values(system.customComponents ?? {}).map(component => component.css).join('\n');
            return [id, `.layout-root{${variables}}\n${fallback}\n${system.css}\n${custom}`];
        })) };
    }
    private selectState(state: DesignState, id: string, layouts: LayoutBackgrounds): string[] {
        const next = state.systems[id]; if (!next) throw new Error('System not found');
        const previous = state.systems[state.selectedId]; const notices: string[] = [];
        state.layoutFallbacks ??= {};
        state.paletteDefinitions ??= {};
        for (const [layoutId, layout] of Object.entries(layouts)) {
            const fallbacks = state.layoutFallbacks[layoutId] ??= {};
            for (const [name, component] of Object.entries(previous?.customComponents ?? {})) {
                if (layout.htmlTemplate?.includes(component.className) && !next.customComponents?.[name]) fallbacks[name] = component;
            }
            for (const name of Object.keys(fallbacks)) {
                if (next.customComponents?.[name]) delete fallbacks[name];
                else notices.push(`Layout ${layoutId} retains styling for custom component ${name}.`);
            }
            const oldPalette = previous?.palettes.find(p => p.id === state.layoutPalettes[layoutId]) ?? state.paletteDefinitions[layoutId];
            const match = matchPalette(next, layout.backgroundType, oldPalette); state.layoutPalettes[layoutId] = match.palette.id;
            state.paletteDefinitions[layoutId] = structuredClone(match.palette);
            if (match.unsuitable) notices.push(`No suitable palette for ${layoutId}; using ${match.palette.name}.`);
        }
        state.selectedId = id; return notices;
    }
    async select(id: string, layouts: LayoutBackgrounds): Promise<string[]> { return this.mutate(() => this.selectUnlocked(id, layouts)); }

    private async selectUnlocked(id: string, layouts: LayoutBackgrounds): Promise<string[]> {
        const state = await this.load(); const notices = this.selectState(state, id, layouts); await this.save(state); return notices;
    }
    async remove(id: string, layouts: LayoutBackgrounds): Promise<string[]> { return this.mutate(() => this.removeUnlocked(id, layouts)); }

    private async removeUnlocked(id: string, layouts: LayoutBackgrounds): Promise<string[]> {
        const state = await this.load(); const system = state.systems[id]; if (!system || system.readonly) throw new Error('System is missing or read-only');
        let notices: string[] = [];
        if (state.selectedId === id) notices = this.selectState(state, DEFAULT_SYSTEM_ID, layouts);
        state.trash[id] = state.systems[id]; delete state.systems[id]; await this.save(state); return notices;
    }
    async restore(id: string): Promise<void> { return this.mutate(() => this.restoreUnlocked(id)); }

    private async restoreUnlocked(id: string): Promise<void> { const state = await this.load(); if (!state.trash[id] || state.systems[id]) throw new Error('System not found in trash'); state.systems[id] = state.trash[id]; delete state.trash[id]; await this.save(state); }
    async permanentlyDelete(id: string): Promise<void> { return this.mutate(() => this.permanentlyDeleteUnlocked(id)); }

    private async permanentlyDeleteUnlocked(id: string): Promise<void> { const state = await this.load(); if (!state.trash[id]) throw new Error('System not found in trash'); delete state.trash[id]; delete state.histories[id]; await this.save(state); }
    async export(id: string): Promise<string> { const state = await this.load(); if (!state.systems[id]) throw new Error('System not found'); const { readonly: _readonly, ...system } = state.systems[id]; return JSON.stringify({ version: 1, system }, null, 2); }
    async import(id: string, content: string): Promise<void> { return this.mutate(() => this.importUnlocked(id, content)); }

    private async importUnlocked(id: string, content: string): Promise<void> {
        const parsed = JSON.parse(content); if (parsed?.version !== 1 || !parsed.system) throw new Error('Unsupported design-system file');
        const system = { ...parsed.system, id, readonly: false } as DesignSystem; validate(system);
        const state = await this.load(); if (!id || state.systems[id] || state.trash[id]) throw new Error('System ID already in use'); state.systems[id] = system; await this.save(state);
    }
}

export { OverlayDesignSystems, DEFAULT_SYSTEM_ID, REQUIRED_COLORS, STANDARD_COMPONENT_CLASSES, matchPalette };
export type { DesignSystem, DesignState, Palette };
