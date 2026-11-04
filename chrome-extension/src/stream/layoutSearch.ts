import { getStableSelector } from './scroll';

/** Bind and reapply local search filters after a layout redraw. */
export function setupLayoutSearch(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>('[data-search-scope]').forEach(scope => {
        const input = scope.querySelector<HTMLInputElement>('[data-search-input]');
        if (!input) return;
        const filter = () => {
            const query = input.value.trim().toLocaleLowerCase();
            scope.querySelectorAll<HTMLElement>('[data-search-row]').forEach(row => {
                row.hidden = !(row.textContent ?? '').toLocaleLowerCase().includes(query);
            });
        };
        input.oninput = filter;
        filter();
    });
}

interface SearchState {
    selector: string;
    value: string;
    focused: boolean;
    selectionStart: number | null;
    selectionEnd: number | null;
    selectionDirection: 'forward' | 'backward' | 'none' | null;
}

/** Capture only layout-local search fields immediately before a redraw. */
export function captureLayoutSearch(root: HTMLElement): SearchState[] {
    return Array.from(root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-search-scope] [data-search-input], input[data-state-input], textarea[data-state-input]')).filter(input => input.matches('[data-search-scope] [data-search-input]') || input.ownerDocument.activeElement === input).map(input => ({
        selector: getStableSelector(input, root), value: input.value,
        focused: input.ownerDocument.activeElement === input,
        selectionStart: input.selectionStart, selectionEnd: input.selectionEnd,
        selectionDirection: input.selectionDirection,
    }));
}

/** Restore matching fields before filters are rebound on the new DOM. */
export function restoreLayoutSearch(root: HTMLElement, state: SearchState[]): void {
    for (const saved of state) {
        let input: HTMLInputElement | HTMLTextAreaElement | null;
        try { input = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(saved.selector); } catch { continue; }
        if (!input?.matches('[data-search-scope] [data-search-input], input[data-state-input], textarea[data-state-input]')) continue;
        input.value = saved.value;
        if (saved.focused) {
            input.focus();
            if (saved.selectionStart !== null && saved.selectionEnd !== null) {
                try { input.setSelectionRange(saved.selectionStart, saved.selectionEnd, saved.selectionDirection ?? undefined); } catch { /* Unsupported input type. */ }
            }
        }
    }
}
