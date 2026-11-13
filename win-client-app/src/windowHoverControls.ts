export function sizeIndicatorText(mode: 'scale' | 'reflow', width: number, height: number, transform: string): string {
    if (mode === 'reflow') return `${Math.round(width)} × ${Math.round(height)} px`;
    const match = /^scale\(([^)]+)\)$/.exec(transform);
    const scale = match ? Number(match[1]) : 1;
    return `${Math.round((Number.isFinite(scale) ? scale : 1) * 100)}%`;
}

export function setMacResizeMode(host: unknown, scale: boolean): void {
    const mac = host as { webkit?: { messageHandlers?: { flowResizeMode?: { postMessage: (mode: string) => void } } } };
    mac.webkit?.messageHandlers?.flowResizeMode?.postMessage(scale ? 'scale' : 'reflow');
}

export function setMacOriginalSize(host: unknown, kind: 'natural' | 'opening', size: { width: number; height: number }): void {
    if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) return;
    const mac = host as { webkit?: { messageHandlers?: { flowOriginalSize?: { postMessage: (value: unknown) => void } } } };
    mac.webkit?.messageHandlers?.flowOriginalSize?.postMessage({ kind, ...size });
}

function setupWindowHoverControls(
    hoverArea: HTMLElement | null,
    minimizeButton: HTMLElement | null,
    events: EventTarget | undefined = typeof window === 'undefined' ? undefined : window
) {
    const setHoverState = (expanded: boolean) => {
        hoverArea?.classList.toggle('entropia-flow-client-close-visible', expanded && !hoverArea.classList.contains('entropia-flow-client-minimized'));
    };

    minimizeButton?.addEventListener('mouseenter', () => {
        if (!hoverArea?.classList.contains('entropia-flow-client-minimized')) hoverArea?.classList.add('entropia-flow-client-expanded');
    });

    hoverArea?.addEventListener('mouseenter', () => {
        setHoverState(true);
    });

    hoverArea?.addEventListener('mouseleave', () => {
        hoverArea?.classList.remove('entropia-flow-client-expanded');
        setHoverState(false);
    });

    events?.addEventListener('flow-native-resize', (event) => {
        hoverArea?.classList.toggle('entropia-flow-client-resizing', (event as CustomEvent<boolean>).detail === true);
    });
}

export {
    setupWindowHoverControls,
};
