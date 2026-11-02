export function sizeIndicatorText(mode: 'scale' | 'reflow', width: number, height: number, transform: string): string {
    if (mode === 'reflow') return `${Math.round(width)} × ${Math.round(height)} px`;
    const match = /^scale\(([^)]+)\)$/.exec(transform);
    const scale = match ? Number(match[1]) : 1;
    return `${Math.round((Number.isFinite(scale) ? scale : 1) * 100)}%`;
}

function setupWindowHoverControls(
    hoverArea: HTMLElement | null,
    minimizeButton: HTMLElement | null
) {
    const setHoverState = (expanded: boolean) => {
        hoverArea?.classList.toggle('entropia-flow-client-close-visible', expanded);
    };

    minimizeButton?.addEventListener('mouseenter', () => {
        hoverArea?.classList.add('entropia-flow-client-expanded');
    });

    hoverArea?.addEventListener('mouseenter', () => {
        setHoverState(true);
    });

    hoverArea?.addEventListener('mouseleave', () => {
        hoverArea?.classList.remove('entropia-flow-client-expanded');
        setHoverState(false);
    });
}

export {
    setupWindowHoverControls,
};
