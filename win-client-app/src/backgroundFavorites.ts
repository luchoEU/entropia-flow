/** Client-wide background preferences, stored independently for each background. */
export const BACKGROUND_FAVORITE_TYPES = [0, 1, 2, 3, 4, 6, 7, 5] as const;
const PREFIX = 'background-favorite-';

type FavoriteStorage = {
    getKeys(): Promise<string[]>;
    getData(key: string): Promise<string>;
    setData(key: string, value: string): Promise<void>;
};

function nativeStorage(): FavoriteStorage {
    return {
        getKeys: () => Neutralino.storage.getKeys(),
        getData: key => Neutralino.storage.getData(key),
        setData: (key, value) => Neutralino.storage.setData(key, value),
    };
}

export async function readBackgroundFavorites(storage: FavoriteStorage = nativeStorage()): Promise<number[]> {
    const keys = new Set(await storage.getKeys());
    const entries = await Promise.all(BACKGROUND_FAVORITE_TYPES.map(async type => {
        const key = `${PREFIX}${type}`;
        return keys.has(key) && await storage.getData(key) === '1' ? type : undefined;
    }));
    return entries.filter((value): value is typeof BACKGROUND_FAVORITE_TYPES[number] => value !== undefined);
}

export async function toggleBackgroundFavorite(type: number, storage: FavoriteStorage = nativeStorage()): Promise<number[]> {
    if (!(BACKGROUND_FAVORITE_TYPES as readonly number[]).includes(type)) throw new Error('Unknown background');
    const current = await readBackgroundFavorites(storage);
    await storage.setData(`${PREFIX}${type}`, current.includes(type) ? '0' : '1');
    return readBackgroundFavorites(storage);
}

export function watchBackgroundFavorites(onChange: (favorites: number[]) => void, onError?: (error: unknown) => void): () => void {
    let stopped = false;
    let busy = false;
    let last = '';
    const refresh = async () => {
        if (stopped || busy) return;
        busy = true;
        try {
            const favorites = await readBackgroundFavorites();
            const fingerprint = JSON.stringify(favorites);
            if (!stopped && fingerprint !== last) { last = fingerprint; onChange(favorites); }
        } catch (error) { if (!stopped) onError?.(error); }
        finally { busy = false; }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 500);
    return () => { stopped = true; clearInterval(timer); };
}
