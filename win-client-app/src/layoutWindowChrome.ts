export const specificationWindowOptions = {
    title: 'Layout Definition', icon: '/resources/img/appIcon.png', width: 800, height: 650,
    minWidth: 350, minHeight: 300, center: true, alwaysOnTop: true,
    transparent: true, borderless: true, hidden: false, exitProcessOnClose: true,
};

export const designSystemWindowOptions = {
    title: 'Overlay design systems', icon: '/resources/img/appIcon.png', width: 850, height: 760,
    minWidth: 400, minHeight: 350, center: true, alwaysOnTop: true,
    transparent: true, borderless: true, hidden: false, exitProcessOnClose: true,
};

export function designSystemWindowUrl(id?: string): string {
    return id ? `/designSystems.html?id=${encodeURIComponent(id)}` : '/designSystems.html';
}

export function designSystemChatUrl(id: string): string {
    return `/designSystems.html?mode=chat&id=${encodeURIComponent(id)}`;
}

export function designSystemHistoryButtons(doc: Document, onAction: (command: string) => void): HTMLButtonElement[] {
    return [['Undo', '↶', 'undo-design-system'], ['Redo', '↷', 'redo-design-system']].map(([label, icon, command]) => {
        const button = doc.createElement('button'); button.type = 'button'; button.classList.add('flow-button');
        button.id = label.toLowerCase(); button.title = label; button.setAttribute('aria-label', label);
        const symbol = doc.createElement('span'); symbol.setAttribute('aria-hidden', 'true'); symbol.textContent = icon;
        button.append(symbol); button.addEventListener('click', () => onAction(command)); return button;
    });
}

/** Hide editing controls and announce the read-only state without affecting viewing. */
export function setEditorReadonly(root: ParentNode, readonly: boolean): void {
    for (const element of Array.from(root.querySelectorAll<HTMLElement>('[data-editor-edit]'))) element.hidden = readonly;
    const notice = root.querySelector<HTMLElement>('[data-editor-readonly]');
    if (notice) notice.hidden = !readonly;
}

export function setOverviewTitle(doc: Document, name: string): void {
    doc.title = `${name} Definition`;
    const dragRegion = doc.getElementById('spec-drag-region');
    if (dragRegion) dragRegion.textContent = doc.title;
}

/** Conversation windows have a heading; the overview already has a title bar. */
export function appendLayoutEditorHeading(doc: Document, app: HTMLElement, chat: boolean): void {
    if (!chat) return;
    const heading = doc.createElement('h1');
    heading.classList.add('flow-heading');
    heading.id = 'title';
    heading.textContent = 'Layout conversation';
    app.append(heading);
}

type Size = { width: number; height: number };
interface ChromeApi {
    close(): Promise<void>;
    setDragRegion(id: string): Promise<void>;
    getSize(): Promise<Size>;
    setSize(size: Size): Promise<void>;
    onError?(error: unknown): void;
}

interface ChromeOptions { title: string; label: string; minWidth: number; minHeight: number; className?: string }

/** Add custom chrome to a layout-style window; conversation windows keep their own chrome. */
export function setupLayoutWindowChrome(doc: Document, app: HTMLElement, api: ChromeApi, options: ChromeOptions = {
    title: 'Layout Definition', label: 'Definition', minWidth: 350, minHeight: 300,
}): void {
    doc.documentElement.classList.add('spec-overlay');
    if (options.className) doc.documentElement.classList.add(options.className);
    const header = doc.createElement('header'); header.className = 'spec-window-bar';
    const drag = doc.createElement('div'); drag.id = 'spec-drag-region'; drag.className = 'spec-drag-region';
    drag.textContent = options.title; drag.title = 'Drag to move window';
    const close = doc.createElement('button'); close.type = 'button'; close.className = 'spec-window-close';
    close.setAttribute('aria-label', `Close ${options.label} window`); close.title = 'Close'; close.textContent = '×';
    close.addEventListener('click', () => { void api.close().catch(api.onError); });
    header.append(drag, close); app.prepend(header);

    const resize = doc.createElement('button'); resize.type = 'button'; resize.className = 'spec-window-resize';
    resize.setAttribute('aria-label', `Resize ${options.label} window`); resize.title = 'Resize window (arrow keys or drag)'; resize.textContent = '◢';
    app.append(resize);
    const setManualSize = (size: Size): Promise<void> => {
        const handler = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin'
            ? (doc.defaultView as any)?.webkit?.messageHandlers?.flowResizeFromTopLeft : undefined;
        if (handler) { handler.postMessage(size); return Promise.resolve(); }
        return api.setSize(size);
    };
    const openingSize = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? api.getSize().catch(error => { api.onError?.(error); return undefined; }) : undefined;
    const resizeBy = async (dx: number, dy: number) => {
        const size = await api.getSize();
        await setManualSize({ width: Math.max(options.minWidth, size.width + dx), height: Math.max(options.minHeight, size.height + dy) });
    };
    resize.addEventListener('keydown', event => {
        const offsets: Record<string, [number, number]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };
        const offset = offsets[event.key]; if (!offset) return;
        event.preventDefault(); void resizeBy(...offset).catch(api.onError);
    });
    let dragState: { id: number; x: number; y: number; size: Size } | undefined;
    let dragGeneration = 0;
    resize.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault();
        const generation = ++dragGeneration;
        try { resize.setPointerCapture(event.pointerId); } catch { /* Capture is not supported in all hosts. */ }
        const { pointerId, screenX, screenY } = event;
        void api.getSize().then(size => { if (generation === dragGeneration) dragState = { id: pointerId, x: screenX, y: screenY, size }; }).catch(api.onError);
    });
    resize.addEventListener('pointermove', event => {
        if (!dragState || dragState.id !== event.pointerId) return;
        const width = Math.max(options.minWidth, Math.round(dragState.size.width + event.screenX - dragState.x));
        const height = Math.max(options.minHeight, Math.round(dragState.size.height + event.screenY - dragState.y));
        void setManualSize({ width, height }).catch(api.onError);
    });
    const endDrag = () => { ++dragGeneration; dragState = undefined; };
    resize.addEventListener('pointerup', endDrag); resize.addEventListener('pointercancel', endDrag);
    resize.addEventListener('dblclick', () => {
        if (typeof NL_OS === 'undefined' || NL_OS !== 'Darwin') return;
        const screen = doc.defaultView?.screen;
        if (!screen || screen.width <= 0 || screen.height <= 0) return;
        void (async () => {
            const original = await openingSize;
            if (!original) return;
            const current = await api.getSize();
            const atOriginal = Math.abs(current.width - original.width) <= 1 && Math.abs(current.height - original.height) <= 1;
            await api.setSize(atOriginal ? { width: screen.width, height: screen.height } : original);
        })().catch(api.onError);
    });
    void api.setDragRegion(drag.id).catch(api.onError);
}
