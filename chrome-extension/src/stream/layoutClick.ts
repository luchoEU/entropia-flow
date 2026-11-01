/** Bind one delegated handler so nested actions and repeated renders dispatch once. */
export function bindLayoutClick(root: HTMLElement, dispatch: (action: string) => void): void {
    root.onclick = event => {
        const clickable = (event.target as Element).closest('[data-click]') as HTMLElement | null
        if (clickable && root.contains(clickable)) dispatch(clickable.dataset.click ?? '')
    }
}
