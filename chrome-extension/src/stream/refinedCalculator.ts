import { getStableSelector } from './scroll';

type Calculator = { name: string; sources: [string, string]; value: string };
const calculators: Calculator[] = [
    { name: 'Mind Essence', sources: ['Force Nexus', 'Vibrant Sweat'], value: '120' },
    { name: 'Light Mind Essence', sources: ['Force Nexus', 'Diluted Sweat'], value: '49' },
    { name: 'Nutrio Bar', sources: ['Sweetstuff', 'Fruit'], value: '49' },
];
const materials: Record<string, { k: number; markup: string; perK?: boolean }> = {
    'Force Nexus': { k: 10, markup: '101' }, 'Vibrant Sweat': { k: .01, markup: '1.6', perK: true },
    'Diluted Sweat': { k: 10, markup: '101' }, Sweetstuff: { k: 10, markup: '110' },
    Fruit: { k: .01, markup: '6', perK: true }, 'Mind Essence': { k: .1, markup: '120' },
    'Light Mind Essence': { k: .1, markup: '110' }, 'Nutrio Bar': { k: 10, markup: '150' },
};
type State = { values: Record<string, string>; selected: string };
type Markup = { value?: string; unit?: string; kValue?: number };
type SaveMarkup = (name: string, value: string, unit: string) => Promise<void>;
const failures = new Map<string, string>();
const pendingEdits = new Set<string>();
const markupDrafts = new Map<string, string>();

interface CalculatorFocus {
    selector: string;
    original: HTMLInputElement;
    section: string | undefined;
    field: string | undefined;
    kind: 'value' | 'input';
    start: number | null;
    end: number | null;
    direction: 'forward' | 'backward' | 'none' | null;
}

export function captureRefinedCalculatorFocus(root: HTMLElement): CalculatorFocus | undefined {
    const active = root.ownerDocument.activeElement;
    if (!active || active.tagName !== 'INPUT' || !root.contains(active) || !active.closest('[data-refined-calculator]')) return;
    const input = active as HTMLInputElement;
    const kind = input.hasAttribute('data-refined-value') ? 'value' : input.hasAttribute('data-refined-input') ? 'input' : undefined;
    if (!kind) return;
    return { selector: getStableSelector(input, root), original: input, section: input.closest<HTMLElement>('[data-refined-section]')?.dataset.refinedSection,
        field: kind === 'value' ? input.dataset.refinedValue : input.dataset.refinedInput, kind,
        start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection };
}

export function restoreRefinedCalculatorFocus(root: HTMLElement, saved?: CalculatorFocus): void {
    if (!saved || !root.isConnected) return;
    const active = root.ownerDocument.activeElement;
    if (active && active !== root.ownerDocument.body && active !== saved.original) return;
    let input: HTMLInputElement | null;
    try { input = root.querySelector<HTMLInputElement>(saved.selector); } catch { return; }
    if (!input || input.disabled || !input.closest('[data-refined-calculator]') || input.closest<HTMLElement>('[data-refined-section]')?.dataset.refinedSection !== saved.section ||
        (saved.kind === 'value' ? input.dataset.refinedValue : input.dataset.refinedInput) !== saved.field) return;
    input.focus();
    if (saved.start !== null && saved.end !== null) {
        try { input.setSelectionRange(saved.start, saved.end, saved.direction ?? undefined); } catch { /* Unsupported input type. */ }
    }
}

/** Give a manually resized calculator a scrollable viewport without changing its intrinsic size. */
export function fitRefinedCalculatorViewport(root: HTMLElement, size?: { width: number; height: number }, scale = 1): void {
    if (!size || !root.querySelector('[data-refined-calculator]')) return;
    const factor = scale > 0 ? scale : 1;
    root.style.width = `${size.width / factor}px`;
    root.style.height = `${size.height / factor}px`;
    root.style.overflow = 'auto';
}

export function calculateRefined(name: string, markups: Record<string, string>, value: string, units?: Record<string, string>, valuesPerThousand?: Record<string, number>): Record<string, string> | null {
    const calc = calculators.find(item => item.name === name);
    if (!calc) return null;
    const inputs = [value, markups[name], ...calc.sources.map(source => markups[source])];
    if (inputs.some(input => typeof input !== 'string' || !input.trim() || !Number.isFinite(Number(input)))) return null;
    const [v, markup, ...sourceMarkups] = inputs.map(Number);
    if (v <= 0 || markup <= 0) return null;
    const [a, b] = calc.sources.map(source => ({ ...materials[source], k: valuesPerThousand?.[source] ?? materials[source].k }));
    const r = valuesPerThousand?.[name] ?? materials[name].k;
    if (![a.k, b.k, r].every(n => Number.isFinite(n) && n > 0)) return null;
    const ped = 1000 / r;
    const k = (a.k + b.k) / r * 1000;
    const costMaterials = [a, b].reduce ( (sum, item, i) => sum + item.k * sourceMarkups[i] * (units?.[calc.sources[i]] === '/k' ? 100 : units?.[calc.sources[i]] === '+' ? 1 : units?.[calc.sources[i]] === '%' ? .01 : item.perK ? 100 : .01), 0);
    const amount = Math.ceil(v / (markup + .005) * 100 * ped);
    const fee = (difference: number) => Math.round(50 + difference * 4.9) / 100;
    const buyoutFee = fee(v - amount / ped);
    const cost = (.15 + costMaterials) * ped / k;
    const profit = v - (amount * cost / ped + buyoutFee);
    const profitK = profit / (amount / k);
    const opening = Math.ceil(v - profit);
    const openingFee = fee(opening - amount / ped);
    if (![amount, cost, profit, profitK, opening, openingFee, buyoutFee].every(Number.isFinite)) return null;
    return { amount: String(amount), opening: String(opening), buyout: String(v), openingFee: openingFee.toFixed(2), buyoutFee: buyoutFee.toFixed(2), profit: profit.toFixed(2), profitK: `${profitK.toFixed(3)}  ${(profitK * 10).toFixed(2)}%`, cost: `${(cost * 100).toFixed(2)}%` };
}

/** Bind presentation controls to shared backend markup and persist only local view choices. */
export function setupRefinedCalculator(root: ParentNode, layoutId: string, backend?: Record<string, Markup>, saveMarkup?: SaveMarkup): void {
    const container = root.querySelector<HTMLElement>('[data-refined-calculator]');
    if (!container) return;
    const key = `entropiaflow.refinedCalculator.${layoutId}`;
    const defaults: State = { values: Object.fromEntries(calculators.map(item => [item.name, item.value])), selected: calculators[0].name };
    let state = defaults;
    try { const saved = JSON.parse(localStorage.getItem(key) || 'null'); if (saved && typeof saved === 'object') state = { values: { ...defaults.values, ...saved.values }, selected: calculators.some(item => item.name === saved.selected) ? saved.selected : defaults.selected }; } catch { /* use defaults */ }
    const save = () => { try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* local state remains available */ } };
    const markups: Record<string, string> = {};
    for (const [name, item] of Object.entries(backend ?? {})) if (typeof item?.value === 'string') markups[name] = item.value;
    const render = () => {
        container.querySelectorAll<HTMLButtonElement>('[data-refined-select]').forEach(button => { button.setAttribute('aria-pressed', String(button.dataset.refinedSelect === state.selected)); });
        container.querySelectorAll<HTMLElement>('[data-refined-section]').forEach(section => {
            const name = section.dataset.refinedSection!;
            section.hidden = name !== state.selected;
            const value = section.querySelector<HTMLInputElement>('[data-refined-value]');
            if (value && value.value !== state.values[name]) value.value = state.values[name];
            const units = Object.fromEntries(Object.entries(backend ?? {}).map(([item, markup]) => [item, markup.unit ?? ""]));
            const calc = calculators.find(item => item.name === name)!;
            const required = [name, ...calc.sources];
            const available = required.every(item => typeof markups[item] === 'string' && typeof backend?.[item]?.kValue === 'number' && Number.isFinite(backend[item].kValue) && backend[item].kValue! > 0);
            const valuesPerThousand = Object.fromEntries(required.map(item => [item, backend?.[item]?.kValue ?? NaN]));
            const result = available ? calculateRefined(name, markups, state.values[name], units, valuesPerThousand) : null;
            const error = section.querySelector<HTMLElement>('[data-refined-error]');
            if (error) error.textContent = failures.get(layoutId) ?? (!available ? 'Backend markup data is unavailable.' : result ? '' : 'Enter finite numbers; Value and refined markup must be positive.');
            section.querySelectorAll<HTMLElement>('[data-refined-result]').forEach(el => { el.textContent = result?.[el.dataset.refinedResult!] ?? '—'; });
        });
        container.querySelectorAll<HTMLInputElement>('[data-refined-input]').forEach(input => {
            const name = input.dataset.refinedInput!;
            input.value = markupDrafts.get(`${layoutId}:${name}`) ?? markups[name] ?? ''; 
            const unit = input.parentElement?.querySelector('span');
            if (unit) unit.textContent = backend?.[name]?.unit ?? ''; 
            input.disabled = !saveMarkup || !backend?.[name] || typeof markups[name] !== 'string' || pendingEdits.has(`${layoutId}:${name}`);
            input.title = !saveMarkup ? 'Markup editing is unavailable in this view.' : '';
        });
    };
    container.querySelectorAll<HTMLButtonElement>('[data-refined-select]').forEach(button => { button.onclick = () => { failures.delete(layoutId); state.selected = button.dataset.refinedSelect!; save(); render(); }; });
    container.querySelectorAll<HTMLInputElement>('[data-refined-value]').forEach(input => { input.oninput = () => { state.values[input.dataset.refinedValue!] = input.value; save(); render(); }; });
    container.querySelectorAll<HTMLInputElement>('[data-refined-input]').forEach(input => {
        input.oninput = () => { markupDrafts.set(`${layoutId}:${input.dataset.refinedInput!}`, input.value); };
        input.onchange = async () => {
        const name = input.dataset.refinedInput!; const unit = backend?.[name]?.unit; const value = input.value;
        const section = input.closest<HTMLElement>('[data-refined-section]'); const error = section?.querySelector<HTMLElement>('[data-refined-error]');
        if (!saveMarkup || !unit || !value.trim() || !Number.isFinite(Number(value))) { if (error) error.textContent = 'Enter a valid markup.'; return; }
        pendingEdits.add(`${layoutId}:${name}`);
        input.disabled = true;
        failures.delete(layoutId);
        try { await saveMarkup(name, value, unit); pendingEdits.delete(`${layoutId}:${name}`); markupDrafts.delete(`${layoutId}:${name}`); markups[name] = value; render(); }
        catch (e) { pendingEdits.delete(`${layoutId}:${name}`); markupDrafts.delete(`${layoutId}:${name}`); failures.set(layoutId, `Could not save markup: ${e instanceof Error ? e.message : String(e)}`); render(); const visible = root.querySelector<HTMLElement>('[data-refined-section]:not([hidden]) [data-refined-error]'); if (visible) visible.textContent = failures.get(layoutId)!; }
    }; });
    render();
}
