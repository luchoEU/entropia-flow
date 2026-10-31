import type { StreamSavedLayout } from '../../chrome-extension/src/stream/data';
import type { StreamStateIn } from '../../chrome-extension/src/view/application/state/stream';
import type { RoleFavorites } from '../../chrome-extension/src/view/application/state/role';
import { createInitialStreamState } from '../../chrome-extension/src/stream/defaultLayouts';
import { STORAGE_VIEW_LAST, STORAGE_VIEW_ITEMS, STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';
import type IStorageArea from '../../chrome-extension/src/chrome/IStorageArea';

const FAVORITES_KEY = 'jotai-v1-favorites';

/** Storage interface used by the existing stream builder in standalone mode. */
class StandaloneStreamStorage {
    constructor(private readonly area: IStorageArea) {}

    async loadLast() {
        const saved = await this.area.get(STORAGE_VIEW_LAST);
        return {
            expanded: saved?.expanded ?? false,
            sortType: saved?.sortType ?? 0,
            showMarkup: saved?.showMarkup ?? false,
            showActions: saved?.showActions ?? false,
            blacklist: saved?.blacklist ?? [],
            permanentBlacklist: saved?.permanentBlacklist ?? [],
            peds: saved?.peds ?? [],
            notificationsDone: saved?.notificationsDone ?? [],
            c: { anyInventory: false, date: 0 },
        };
    }

    async loadItems() {
        return this.area.get(STORAGE_VIEW_ITEMS);
    }

    async loadStream(): Promise<StreamStateIn> {
        const existing = await this.area.get(STORAGE_VIEW_STREAM);
        if (existing) {
            const defaults = createInitialStreamState();
            let changed = false;
            for (const id of ['entropiaflow.inventory', 'entropiaflow.variables']) {
                if (!existing.layouts[id] && !existing.trashLayouts?.[id]) {
                    existing.layouts[id] = defaults.layouts[id];
                    changed = true;
                }
            }
            if (changed) await this.area.set(STORAGE_VIEW_STREAM, existing);
            return existing;
        }
        const initial = createInitialStreamState();
        await this.area.set(STORAGE_VIEW_STREAM, initial);
        return initial;
    }

    async loadFavorites(): Promise<RoleFavorites> {
        return (await this.area.get(FAVORITES_KEY)) ?? {};
    }

    async saveFavorites(favorites: RoleFavorites): Promise<void> {
        await this.area.set(FAVORITES_KEY, favorites);
    }

    async saveLayoutState(layoutId: string, state: Record<string, unknown>): Promise<void> {
        const stream = await this.loadStream();
        if (!stream.layouts[layoutId]) return;
        stream.layouts[layoutId].state = state;
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }

    async saveLayout(layoutId: string, layout: StreamSavedLayout): Promise<void> {
        const stream = await this.loadStream();
        if (!stream.layouts[layoutId]) return;
        stream.layouts[layoutId] = layout;
        await this.area.set(STORAGE_VIEW_STREAM, stream);
    }
}

export { StandaloneStreamStorage };
