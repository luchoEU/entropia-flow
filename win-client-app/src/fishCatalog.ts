import type { AnglerCatch } from './angler';

export const FISH_CATALOG_LAYOUT_ID = 'entropiaflow.fish-catalog';
export const FISH_API_URL = 'https://api.entropianexus.com/fishes';
const CACHE_KEY = 'fish-catalog-nexus';
export const RARITIES = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Extremely Rare'];

export interface Fish {
    name: string; species?: string; rarity?: string; difficulty?: string; minDepth?: number; timeOfDay?: string;
    planets: string[]; biomes: string[]; lures: string[]; fishOil?: string;
}
export interface FishEntry { fish: Fish; catches: AnglerCatch[] }
export interface FishFilter { search: string; status: 'all' | 'caught' | 'missing'; planet: string; rarity: string }
type Storage = { getData(key: string): Promise<string>; setData(key: string, value: string): Promise<void> };
type Fetch = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined;
const texts = (values: unknown, pick: (value: any) => unknown = value => value): string[] =>
    Array.isArray(values) ? values.map(value => text(pick(value))).filter((value): value is string => !!value) : [];

/** Nexus gives times of day as fractions of a day. */
const clock = (fraction: unknown): string | undefined => {
    if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return;
    const minutes = Math.round(fraction * 24 * 60);
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

export function parseNexusFish(data: unknown): Fish[] {
    if (!Array.isArray(data)) return [];
    return data.flatMap((raw: any): Fish[] => {
        const name = text(raw?.Name);
        if (!name) return [];
        const properties = raw.Properties ?? {};
        const start = clock(properties.TimeOfDay?.Start), end = clock(properties.TimeOfDay?.End);
        return [{
            name,
            species: text(raw.Species?.Name),
            rarity: text(properties.Rarity),
            difficulty: text(properties.Difficulty),
            minDepth: typeof properties.MinDepth === 'number' ? properties.MinDepth : undefined,
            timeOfDay: start && end ? `${start}–${end}` : undefined,
            planets: texts(raw.Planets, planet => planet?.Name),
            biomes: texts(properties.Biomes),
            lures: texts(properties.PreferredLures, lure => lure?.Name),
            fishOil: text(raw.FishOil?.Name),
        }];
    }).sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadCachedFish(storage: Storage = Neutralino.storage): Promise<Fish[]> {
    try {
        const value = JSON.parse(await storage.getData(CACHE_KEY));
        return Array.isArray(value) ? value : [];
    } catch { return []; } // no usable cache: the download decides what is shown
}

/** Download the fish list and keep it for when Nexus cannot be reached. */
export async function downloadFish(storage: Storage = Neutralino.storage, request: Fetch = url => fetch(url)): Promise<Fish[]> {
    const response = await request(FISH_API_URL);
    if (!response.ok) throw new Error(`Entropia Nexus returned ${response.status}`);
    const fish = parseNexusFish(await response.json());
    if (!fish.length) throw new Error('Entropia Nexus returned no fish');
    await storage.setData(CACHE_KEY, JSON.stringify(fish)).catch(error => console.error('Could not cache the fish list', error));
    return fish;
}

/** Join Nexus fish with the catch history by name; other loot is left out. */
export function buildFishEntries(fish: Fish[], catches: AnglerCatch[]): FishEntry[] {
    const byName = new Map<string, AnglerCatch[]>();
    for (const row of catches) {
        const key = row.fish.trim().toLowerCase();
        const rows = byName.get(key);
        if (rows) rows.push(row); else byName.set(key, [row]);
    }
    return fish.map(item => ({
        fish: item,
        catches: (byName.get(item.name.toLowerCase()) ?? []).slice().sort((a, b) => b.time.localeCompare(a.time)),
    }));
}

export function filterFishEntries(entries: FishEntry[], filter: FishFilter): FishEntry[] {
    const search = filter.search.trim().toLowerCase();
    return entries.filter(({ fish, catches }) =>
        fish.name.toLowerCase().includes(search)
        && (filter.status === 'all' || (filter.status === 'caught') === catches.length > 0)
        && (!filter.planet || fish.planets.includes(filter.planet))
        && (!filter.rarity || fish.rarity === filter.rarity));
}
