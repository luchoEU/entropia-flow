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
