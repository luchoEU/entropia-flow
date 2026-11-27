import { loadAnglerCatches, type AnglerCatch } from './angler';

/** Render persistent catch history without interpolating game-log text into HTML. */
export class AnglerView {
    private root?: HTMLElement;
    private timer?: ReturnType<typeof setInterval>;
    private generation = 0;
    private loading = false;
    private lastRows = '';
    constructor(private readonly remove: (id: string) => Promise<void>, private readonly load: () => Promise<AnglerCatch[]> = loadAnglerCatches) {}
    mount(root: HTMLElement): void {
        if (this.root !== root) {
            this.dispose();
            this.root = root;
            this.lastRows = '';
            void this.paint();
        }
        if (!this.timer) this.timer = setInterval(() => void this.paint(), 2000);
    }
    dispose(): void {
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
        this.root = undefined;
        this.generation++;
        this.loading = false;
    }
    private async paint(): Promise<void> {
        const root = this.root;
        if (!root || this.loading) return;
        const generation = this.generation;
        this.loading = true;
        try {
            const rows = await this.load();
            if (root !== this.root || generation !== this.generation) return;
            const target = root.querySelector<HTMLElement>('[data-angler-list]');
            const error = root.querySelector<HTMLElement>('[data-angler-error]');
            if (!target) return;
            if (error) error.textContent = '';
            const signature = JSON.stringify(rows);
            if (signature === this.lastRows) return;
            this.lastRows = signature;
            target.replaceChildren();
            if (!rows.length) { target.textContent = 'No catches yet.'; return; }
            for (const row of rows) {
                const container = document.createElement('div'); container.className = 'angler-row';
                const content = document.createElement('div'); content.className = 'angler-row-content';
                const name = document.createElement('strong'); name.textContent = row.fish;
                const detail = document.createElement('small');
                detail.textContent = `${row.time.replace('T', ' ').replace('.000Z', ' UTC')} · ${row.location || 'Location unavailable'} · ${row.longitude || '--'} · ${row.latitude || '--'}`;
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
