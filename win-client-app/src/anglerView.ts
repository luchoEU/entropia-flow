import { loadAnglerCatches, type AnglerCatch } from './angler';
import { ClockHistory, findPlace, type ClockPlace, type Position } from './clock';
import { downloadFish, loadCachedFish, type Fish } from './fishCatalog';
import type { MiningReading } from './miningReader';

export interface AnglerViewSources {
    catches(): Promise<AnglerCatch[]>;
    cached(): Promise<Fish[]>;
    download(): Promise<Fish[]>;
    /** Places are shared with Clock. */
    places(): Promise<ClockPlace[]>;
    namePlace(position: Position, name: string): Promise<void>;
}
const placeStore = new ClockHistory();
const clientSources: AnglerViewSources = {
    catches: () => loadAnglerCatches(), cached: () => loadCachedFish(), download: () => downloadFish(),
    places: () => placeStore.places(), namePlace: (position, name) => placeStore.namePlace(position, name),
};
/** A reading older than this no longer says where the player is. */
const FRESH_MS = 10000;
const RETRY_MS = 60000;

/** Render persistent catch history without interpolating game-log text into HTML. */
export class AnglerView {
    private root?: HTMLElement;
    private timer?: ReturnType<typeof setInterval>;
    private generation = 0;
    private loading = false;
    private lastRows = '';
    private fish: Fish[] = [];
    private downloaded = false;
    private requested = -Infinity;
    private unavailable = false;
    private places: ClockPlace[] = [];
    private reading?: { value: MiningReading; at: number };
    /** An unsaved name must survive new radar readings. */
    private typing = false;
    constructor(
        private readonly remove: (id: string) => Promise<void>,
        private readonly sources: AnglerViewSources = clientSources,
        private readonly now: () => number = Date.now,
    ) {}
    mount(root: HTMLElement): void {
        if (this.root !== root) {
            this.dispose();
            this.root = root;
            this.lastRows = '';
            this.typing = false;
            this.bind(root);
            void this.paint();
        }
        this.showPlace();
        if (!this.timer) this.timer = setInterval(() => { this.showPlace(); void this.paint(); }, 2000);
    }
    dispose(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
        this.root = undefined;
        this.reading = undefined;
        this.generation++;
        this.loading = false;
    }
    setReading(value?: MiningReading): void {
        this.reading = value && { value, at: this.now() };
        this.showPlace();
    }

    private current(): MiningReading | undefined {
        return this.reading && this.now() - this.reading.at <= FRESH_MS ? this.reading.value : undefined;
    }

    private bind(root: HTMLElement): void {
        const input = root.querySelector<HTMLInputElement>('[data-angler-place]');
        input?.addEventListener('input', () => { this.typing = true; });
        input?.addEventListener('keydown', event => { if (event.key === 'Enter') void this.saveName(); });
        root.querySelector('[data-angler-place-save]')?.addEventListener('click', () => void this.saveName());
    }

    /** The field follows the named place covering the position. */
    private showPlace(): void {
        const position = this.current();
        const save = this.root?.querySelector<HTMLButtonElement>('[data-angler-place-save]');
        if (save) save.disabled = !position;
        const input = this.root?.querySelector<HTMLInputElement>('[data-angler-place]');
        if (input && !this.typing) input.value = (position && findPlace(this.places, position)?.name) || '';
    }

    private status(message: string): void {
        const target = this.root?.querySelector<HTMLElement>('[data-angler-status]');
        if (target) target.textContent = message;
    }

    private async saveName(): Promise<void> {
        const input = this.root?.querySelector<HTMLInputElement>('[data-angler-place]');
        if (!input) return;
        const position = this.current();
        if (!position) { this.status('Not saved: there is no current radar position.'); return; }
        const name = input.value.trim();
        try {
            await this.sources.namePlace(position, name);
            this.typing = false;
            this.status(name ? `Named this place ${name}.` : 'Removed the name of this place.');
        } catch { this.status('Could not save the name. Please retry.'); }
        await this.paint();
    }

    /** One successful download per window; failures are retried without holding up the catches. */
    private async download(): Promise<void> {
        if (this.downloaded || this.now() - this.requested < RETRY_MS) return;
        this.requested = this.now();
        try {
            this.fish = await this.sources.download();
            this.downloaded = true;
            this.unavailable = false;
        } catch (error) {
            console.error('Could not load fish from Entropia Nexus', error);
            this.unavailable = true;
        }
        await this.paint();
    }

    private async paint(): Promise<void> {
        const root = this.root;
        if (!root || this.loading) return;
        const generation = this.generation;
        this.loading = true;
        try {
            if (!this.fish.length) this.fish = await this.sources.cached();
            void this.download();
            const [all, places] = await Promise.all([this.sources.catches(), this.sources.places()]);
            if (root !== this.root || generation !== this.generation) return;
            this.places = places;
            this.showPlace();
            const names = new Set(this.fish.map(fish => fish.name.toLowerCase()));
            const rows = all.filter(row => names.has(row.fish.trim().toLowerCase()));
            const target = root.querySelector<HTMLElement>('[data-angler-list]');
            const error = root.querySelector<HTMLElement>('[data-angler-error]');
            if (!target) return;
            if (error) error.textContent = '';
            const signature = JSON.stringify([rows, places, this.fish.length, this.unavailable]);
            if (signature === this.lastRows) return;
            this.lastRows = signature;
            target.replaceChildren();
            if (!this.fish.length) { target.textContent = this.unavailable ? 'Unable to load fish from Entropia Nexus. Retrying…' : 'Loading fish…'; return; }
            if (!rows.length) { target.textContent = 'No catches yet.'; return; }
            for (const row of rows) {
                const container = document.createElement('div'); container.className = 'angler-row';
                const content = document.createElement('div'); content.className = 'angler-row-content';
                const name = document.createElement('strong'); name.textContent = row.fish;
                const detail = document.createElement('small');
                const place = row.longitude && row.latitude ? findPlace(places, { location: row.location ?? '', longitude: row.longitude, latitude: row.latitude })?.name : undefined;
                detail.textContent = [row.time.replace('T', ' ').replace('.000Z', ' UTC'), place, row.location || 'Location unavailable', row.longitude || '--', row.latitude || '--'].filter(Boolean).join(' · ');
                const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Delete'; button.setAttribute('aria-label', `Delete ${row.fish} catch at ${row.time}`);
                button.addEventListener('click', () => {
                    button.disabled = true;
                    void this.remove(row.id).then(() => { this.lastRows = ''; void this.paint(); }).catch(() => {
                        button.disabled = false;
                        if (error) error.textContent = 'Could not delete catch. Please retry.';
                    });
                });
                content.append(name, detail); container.append(content, button); target.append(container);
            }
        } catch {
            if (root === this.root && generation === this.generation) {
                const target = root.querySelector<HTMLElement>('[data-angler-list]');
                if (target) target.textContent = 'Unable to load catches. Retrying…';
                this.lastRows = '';
            }
        } finally { if (generation === this.generation) this.loading = false; }
    }
}

/** Wait for the main client to serialize and confirm the deletion. */
export async function deleteAnglerCatch(id: string): Promise<void> {
    const { sendMessageToMain } = await import('./messages');
    const { itemActionResultKey } = await import('../../chrome-extension/src/stream/traderFavorites');
    const requestId = crypto.randomUUID();
    const key = itemActionResultKey(requestId);
    await sendMessageToMain('angler-delete-request', { id, requestId });
    const deadline = Date.now() + 10000;
    try {
        while (Date.now() < deadline) {
            try {
                const result = JSON.parse(await Neutralino.storage.getData(key));
                if (result.error) throw new Error(result.error);
                if (result.ok) return;
            } catch (error) { if ((error as { code?: string })?.code !== 'NE_ST_NOSTKEX') throw error; }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error('The client did not confirm deletion.');
    } finally { await Neutralino.storage.setData(key, null!).catch(() => {}); }
}
