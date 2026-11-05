import { BACKGROUNDS_LAYOUT_ID } from '../../chrome-extension/src/stream/backgroundsLayout';
import { readBackgroundFavorites, toggleBackgroundFavorite } from './backgroundFavorites';
import { sendMessageToMain } from './messages';

export { BACKGROUNDS_LAYOUT_ID };

type Overlay = { overlayId: string; layoutId: string; time: number };
type Layouts = Record<string, { name: string }>;
const CATALOG = [
    { type: 0, name: 'Light' }, { type: 1, name: 'Dark' },
    { type: 2, name: 'Ashfall' }, { type: 3, name: 'Matrix' },
    { type: 4, name: 'Fireflies' }, { type: 6, name: 'Transparent (black)' },
    { type: 7, name: 'Transparent (white)' }, { type: 5, name: 'Color Orbs' },
];
let selectedOverlay = '';
let previewGeneration = 0;
type DrawPreview = (type: number, container: HTMLElement) => Promise<void>;


/** List live overlay records, excluding records left by closed or expired processes. */
export async function readOpenOverlays(now = Date.now(), storage: Pick<typeof Neutralino.storage, 'getKeys' | 'getData'> = Neutralino.storage): Promise<Overlay[]> {
    const keys = await storage.getKeys();
    const closed = new Set(keys.filter(key => key.startsWith('overlay-closed-')).map(key => key.slice('overlay-closed-'.length)));
    const results = await Promise.all(keys.filter(key => key.startsWith('window-') && !closed.has(key.slice(7))).map(async key => {
        try {
            const value = JSON.parse(await storage.getData(key));
            if (typeof value.overlayId !== 'string' || typeof value.layoutId !== 'string' || typeof value.time !== 'number' || now - value.time > 60000) return undefined;
            return value as Overlay;
        } catch { return undefined; }
    }));
    return results.filter((value): value is Overlay => !!value);
}

/** Mount after each desktop render; replaced roots release their refresh timer. */
export function mountBackgroundsLayout(container: HTMLElement, layouts: Layouts, drawPreview: DrawPreview): void {
    const generation = ++previewGeneration;
    container.replaceChildren();
    const title = document.createElement('h2'); title.textContent = 'Backgrounds';
    const label = document.createElement('label'); label.textContent = 'Apply to overlay';
    const select = document.createElement('select'); select.setAttribute('aria-label', 'Overlay'); label.append(select);
    const status = document.createElement('div'); status.className = 'background-status'; status.setAttribute('role', 'status');
    const grid = document.createElement('div'); grid.className = 'background-grid';
    container.append(title, label, status, grid);
    let overlays: Overlay[] = [];
    let favorites: number[] = [];
    const resizePreviews = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(entries => {
        for (const entry of entries) {
            const surface = entry.target.firstElementChild as HTMLElement | null;
            if (!surface || entry.contentRect.width <= 0 || entry.contentRect.height <= 0) continue;
            surface.style.width = `${entry.contentRect.width}px`;
            surface.style.height = `${entry.contentRect.height}px`;
        }
    });
    let target = selectedOverlay;
    select.addEventListener('change', () => { selectedOverlay = target = select.value; });
    const renderCards = () => {
        if (grid.children.length) {
            for (const star of grid.querySelectorAll<HTMLButtonElement>('[data-background-star]')) {
                const type = Number(star.dataset.backgroundStar);
                const name = CATALOG.find(item => item.type === type)!.name;
                const selected = favorites.includes(type);
                star.textContent = selected ? '★' : '☆';
                star.setAttribute('aria-label', `${selected ? 'Remove' : 'Add'} ${name} ${selected ? 'from' : 'to'} favorites`);
                star.setAttribute('aria-pressed', String(selected));
                star.disabled = false;
            }
            return;
        }
        const focused = (document.activeElement as HTMLElement | null)?.dataset.backgroundStar;
        grid.replaceChildren();
        for (const background of CATALOG) {
            const card = document.createElement('div'); card.className = 'background-card';
            const preview = document.createElement('div'); preview.className = 'background-preview'; preview.setAttribute('aria-hidden', 'true');
            const surface = document.createElement('div'); surface.id = `background-preview-${generation}-${background.type}`; surface.style.width = '145px'; surface.style.height = '110px'; preview.append(surface);
            const actions = document.createElement('div'); actions.className = 'background-card-actions';
            const apply = document.createElement('button'); apply.className = 'flow-button'; apply.textContent = background.name;
            card.addEventListener('click', event => {
                if ((event.target as Element).closest('[data-background-star]')) return;
                void (async () => {
                const current = (await readOpenOverlays()).find(item => item.overlayId === target);
                if (!current) throw new Error('The selected overlay is no longer open.');
                await sendMessageToMain('set-background', { overlayId: current.overlayId, layoutId: current.layoutId, backgroundType: background.type }, 'chrome-extension');
                status.textContent = '';
            })().catch(error => { status.textContent = `Could not change background: ${String(error)}`; }); });
            const star = document.createElement('button'); star.type = 'button'; star.className = 'background-star';
            star.dataset.backgroundStar = String(background.type);
            const selected = favorites.includes(background.type); star.textContent = selected ? '★' : '☆';
            star.setAttribute('aria-label', `${selected ? 'Remove' : 'Add'} ${background.name} ${selected ? 'from' : 'to'} favorites`); star.setAttribute('aria-pressed', String(selected));
            star.addEventListener('click', () => { star.disabled = true; void toggleBackgroundFavorite(background.type).then(next => { favorites = next; renderCards(); }).catch(error => { star.disabled = false; status.textContent = `Could not update favorites: ${String(error)}`; }); });
            actions.append(apply, star); card.append(preview, actions); grid.append(card);
            resizePreviews?.observe(preview);
            void drawPreview(background.type, surface).catch(error => { status.textContent = `Could not load ${background.name} preview: ${String(error)}`; });
        }
        if (focused !== undefined) grid.querySelector<HTMLElement>(`[data-background-star="${focused}"]`)?.focus();
    };
    const refresh = async () => {
        const [nextOverlays, nextFavorites] = await Promise.all([readOpenOverlays(), readBackgroundFavorites()]);
        if (!container.isConnected || generation !== previewGeneration) return;
        if (JSON.stringify(nextOverlays.map(({ overlayId, layoutId }) => [overlayId, layoutId])) !== JSON.stringify(overlays.map(({ overlayId, layoutId }) => [overlayId, layoutId]))) {
            overlays = nextOverlays;
            select.replaceChildren();
            const totals = new Map<string, number>();
            for (const item of overlays) totals.set(item.layoutId, (totals.get(item.layoutId) ?? 0) + 1);
            const counts = new Map<string, number>();
            for (const item of overlays) {
                const name = layouts[item.layoutId]?.name ?? item.layoutId;
                const count = (counts.get(item.layoutId) ?? 0) + 1; counts.set(item.layoutId, count);
                const option = document.createElement('option'); option.value = item.overlayId; option.textContent = (totals.get(item.layoutId) ?? 0) > 1 ? `${name} (${count})` : name; select.append(option);
            }
            if (!overlays.some(item => item.overlayId === target)) selectedOverlay = target = overlays[0]?.overlayId ?? '';
            select.value = target;
            select.disabled = !target;
            if (!target) status.textContent = 'No open overlays available.';
        }
        if (JSON.stringify(nextFavorites) !== JSON.stringify(favorites)) { favorites = nextFavorites; renderCards(); }
    };
    renderCards();
    void refresh().catch(error => { status.textContent = `Could not load backgrounds: ${String(error)}`; });
    const timer = setInterval(() => {
        if (!container.isConnected || generation !== previewGeneration) { resizePreviews?.disconnect(); clearInterval(timer); return; }
        void refresh().catch(error => { status.textContent = `Could not load backgrounds: ${String(error)}`; });
    }, 1000);
}
