import { loadAnglerCatches, type AnglerCatch } from './angler';
import { ClockHistory, findPlace, type ClockPlace } from './clock';
import { buildFishEntries, downloadFish, filterFishEntries, loadCachedFish, RARITIES, type Fish, type FishEntry, type FishFilter } from './fishCatalog';

export interface FishCatalogSources {
    cached(): Promise<Fish[]>;
    download(): Promise<Fish[]>;
    catches(): Promise<AnglerCatch[]>;
    places?(): Promise<ClockPlace[]>;
}
const clientSources: FishCatalogSources = { cached: () => loadCachedFish(), download: () => downloadFish(), catches: () => loadAnglerCatches(), places: () => new ClockHistory().places() };
const RETRY_MS = 60000;
const utc = (time: string) => time.replace('T', ' ').replace('.000Z', ' UTC');

/** Render the Nexus fish list with the local catch history, without interpolating either into HTML. */
export class FishCatalogView {
    private root?: HTMLElement;
    private timer?: ReturnType<typeof setInterval>;
    private fish: Fish[] = [];
    private catches?: AnglerCatch[];
    private catchesFailed = false;
    private places: ClockPlace[] = [];
    private nexus: 'loading' | 'ready' | 'cached' | 'unavailable' = 'loading';
    private downloaded = false;
    private requested = -Infinity;
    private refreshing = false;
    private readonly filter: FishFilter = { search: '', status: 'all', planet: '', rarity: '' };
    private readonly expanded = new Set<string>();
    private lastRender = '';
    constructor(private readonly sources: FishCatalogSources = clientSources, private readonly now: () => number = Date.now) {}

    mount(root: HTMLElement): void {
        if (this.root !== root) {
            this.dispose();
            this.root = root;
            this.lastRender = '';
            this.bindControls(root);
            this.paint();
            void this.refresh();
        }
        if (!this.timer) this.timer = setInterval(() => void this.refresh(), 2000);
    }

    dispose(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
        this.root = undefined;
    }

    async refresh(): Promise<void> {
        if (this.refreshing) return;
        this.refreshing = true;
        try {
            if (!this.fish.length) this.fish = await this.sources.cached();
            void this.download();
            try {
                this.catches = await this.sources.catches();
                this.catchesFailed = false;
            } catch { this.catchesFailed = true; }
            try { this.places = await this.sources.places?.() ?? []; }
            catch (error) { console.error('Could not load place names', error); }
            this.paint();
        } finally { this.refreshing = false; }
    }

    /** One successful download per window; failures are retried without holding up the catches. */
    private async download(): Promise<void> {
        if (this.downloaded || this.now() - this.requested < RETRY_MS) return;
        this.requested = this.now();
        try {
            this.fish = await this.sources.download();
            this.downloaded = true;
            this.nexus = 'ready';
        } catch (error) {
            console.error('Could not load fish from Entropia Nexus', error);
            this.nexus = this.fish.length ? 'cached' : 'unavailable';
        }
        this.paint();
    }

    private bindControls(root: HTMLElement): void {
        const bind = (selector: string, key: keyof FishFilter, event: string) => {
            const control = root.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
            if (!control) return;
            control.value = this.filter[key];
            control.addEventListener(event, () => {
                (this.filter as unknown as Record<string, string>)[key] = control.value;
                this.paint();
            });
        };
        bind('[data-fish-search]', 'search', 'input');
        bind('[data-fish-status]', 'status', 'change');
        bind('[data-fish-planet]', 'planet', 'change');
        bind('[data-fish-rarity]', 'rarity', 'change');
    }

    private paint(): void {
        const root = this.root;
        const list = root?.querySelector<HTMLElement>('[data-fish-list]');
        if (!root || !list) return;
        const signature = JSON.stringify([this.fish, this.catches, this.places, this.catchesFailed, this.nexus, this.filter, [...this.expanded]]);
        if (signature === this.lastRender) return;
        this.lastRender = signature;

        const entries = buildFishEntries(this.fish, this.catches ?? []);
        const known = !!this.catches;
        const caught = entries.filter(entry => entry.catches.length).length;
        this.setText(root, '[data-fish-summary]', this.fish.length ? `${known ? caught : '—'} / ${this.fish.length} caught` : '');
        this.setText(root, '[data-fish-error]', [
            this.nexus === 'cached' ? 'Entropia Nexus is unavailable. Showing the last downloaded fish list.' : '',
            this.catchesFailed ? 'Unable to load catches. Retrying…' : '',
        ].filter(Boolean).join(' '));
        this.options(root, '[data-fish-planet]', 'Any planet', [...new Set(this.fish.flatMap(fish => fish.planets))].sort(), this.filter.planet);
        this.options(root, '[data-fish-rarity]', 'Any rarity', RARITIES.filter(rarity => this.fish.some(fish => fish.rarity === rarity)), this.filter.rarity);

        const scroll = list.scrollTop;
        list.replaceChildren();
        if (!this.fish.length) {
            list.textContent = this.nexus === 'unavailable' ? 'Unable to load fish from Entropia Nexus. Retrying…' : 'Loading fish…';
            return;
        }
        const shown = filterFishEntries(entries, known ? this.filter : { ...this.filter, status: 'all' });
        if (!shown.length) list.textContent = 'No fish match.';
        for (const entry of shown) list.append(this.entry(entry, known));
        list.scrollTop = scroll;
    }

    private setText(root: HTMLElement, selector: string, value: string): void {
        const target = root.querySelector<HTMLElement>(selector);
        if (target) target.textContent = value;
    }

    private options(root: HTMLElement, selector: string, any: string, values: string[], selected: string): void {
        const select = root.querySelector<HTMLSelectElement>(selector);
        if (!select) return;
        const wanted = ['', ...values];
        if (Array.from(select.options).map(option => option.value).join('\n') !== wanted.join('\n')) {
            select.replaceChildren(...wanted.map(value => this.element('option', value || any, { value })));
        }
        select.value = selected;
    }

    private element(tag: string, content = '', attributes: Record<string, string> = {}): HTMLElement {
        const element = this.root!.ownerDocument.createElement(tag);
        element.textContent = content;
        for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
        return element;
    }

    private entry({ fish, catches }: FishEntry, known: boolean): HTMLElement {
        const open = this.expanded.has(fish.name);
        const container = this.element('div', '', { class: `fish-entry${catches.length ? ' fish-caught' : ''}` });
        const toggle = this.element('button', '', { type: 'button', class: 'fish-toggle', 'aria-expanded': String(open) });
        const status = !known ? 'Catches unknown' : !catches.length ? 'Not caught' : `✔ ${catches.length} · last ${utc(catches[0].time)}`;
        toggle.append(
            this.element('strong', `${open ? '▾' : '▸'} ${fish.name}`),
            this.element('span', `${fish.rarity ?? 'Unknown rarity'} · ${fish.difficulty ?? 'Unknown difficulty'}`),
            this.element('span', status, { class: 'fish-status' }),
        );
        toggle.addEventListener('click', () => {
            if (!this.expanded.delete(fish.name)) this.expanded.add(fish.name);
            this.paint();
        });
        container.append(toggle);
        if (!open) return container;

        const details = this.element('dl');
        const detail = (label: string, value?: string) => details.append(this.element('dt', label), this.element('dd', value || 'Unknown'));
        detail('Species', fish.species);
        detail('Planets', fish.planets.join(', '));
        detail('Biomes', fish.biomes.join(', '));
        detail('Time of day', fish.timeOfDay);
        detail('Minimum depth', fish.minDepth?.toString());
        detail('Preferred lures', fish.lures.join(', '));
        detail('Fish oil', fish.fishOil);
        container.append(details);
        for (const row of catches) {
            const place = row.longitude && row.latitude ? findPlace(this.places, { location: row.location ?? '', longitude: row.longitude, latitude: row.latitude })?.name : undefined;
            container.append(this.element('small', [utc(row.time), place, row.location || 'Location unavailable', row.longitude || '--', row.latitude || '--'].filter(Boolean).join(' · ')));
        }
        return container;
    }
}
