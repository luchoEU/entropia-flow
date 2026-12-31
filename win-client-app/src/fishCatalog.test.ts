import { describe, expect, it } from 'bun:test';
import { tracksCatches } from './angler';
import { buildFishEntries, downloadFish, filterFishEntries, loadCachedFish, parseNexusFish } from './fishCatalog';

const record = {
    Name: 'Juvenile Saltscale Sturgeon',
    Properties: { Difficulty: 'Medium', Rarity: 'Rare', MinDepth: null, TimeOfDay: { Start: 0.5, End: 0.8 }, Biomes: ['Sea'], PreferredLures: [{ Name: 'Sweat Ball Bait (L)' }] },
    Species: { Name: 'Sturgeon' }, FishOil: { Name: 'Sturgeon Fish Oil' }, Planets: [{ Name: 'Calypso' }],
};
const memory = () => {
    const values = new Map<string, string>();
    return { getData: async (key: string) => values.get(key)!, setData: async (key: string, value: string) => { values.set(key, value); } };
};

describe('Fish catalog data', () => {
    it('reads the Nexus fields and leaves missing ones unknown', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const data = [record, { Name: 'Bare Fish' }, { Id: 3 }];
        // ============================================================================
        // ACT
        // ============================================================================
        const fish = parseNexusFish(data);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fish.map(item => item.name)).toEqual(['Bare Fish', 'Juvenile Saltscale Sturgeon']);
        expect(fish[0]).toEqual({ name: 'Bare Fish', planets: [], biomes: [], lures: [] } as any);
        expect(fish[1].timeOfDay).toBe('12:00–19:12');
        expect(fish[1].minDepth).toBeUndefined();
        expect(fish[1].lures).toEqual(['Sweat Ball Bait (L)']);
    });

    it('keeps the last download when a later one fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = memory();
        const good = async () => ({ ok: true, status: 200, json: async () => [record] });
        const empty = async () => ({ ok: true, status: 200, json: async () => [] });
        const failed = async () => ({ ok: false, status: 500, json: async () => null });
        await downloadFish(storage, good);
        // ============================================================================
        // ACT
        // ============================================================================
        const emptyError = await downloadFish(storage, empty).catch(error => error.message);
        const failedError = await downloadFish(storage, failed).catch(error => error.message);
        const cached = await loadCachedFish(storage);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(emptyError).toBe('Entropia Nexus returned no fish');
        expect(failedError).toBe('Entropia Nexus returned 500');
        expect(cached.map(item => item.name)).toEqual(['Juvenile Saltscale Sturgeon']);
    });

    it('matches catches by name, newest first, and applies every filter', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const fish = parseNexusFish([record, { Name: 'Bare Fish' }]);
        const catches = [
            { id: '1', fish: 'juvenile saltscale sturgeon', time: '2026-12-01T10:00:00.000Z' },
            { id: '2', fish: 'Juvenile Saltscale Sturgeon', time: '2026-12-02T10:00:00.000Z' },
            { id: '3', fish: 'Shrapnel', time: '2026-12-02T10:00:00.000Z' },
        ];
        const all = { search: '', status: 'all' as const, planet: '', rarity: '' };
        // ============================================================================
        // ACT
        // ============================================================================
        const entries = buildFishEntries(fish, catches);
        const names = (filter: Partial<Parameters<typeof filterFishEntries>[1]>) => filterFishEntries(entries, { ...all, ...filter }).map(entry => entry.fish.name);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(entries.map(entry => entry.catches.map(row => row.id))).toEqual([[], ['2', '1']]);
        expect(names({ status: 'caught' })).toEqual(['Juvenile Saltscale Sturgeon']);
        expect(names({ status: 'missing' })).toEqual(['Bare Fish']);
        expect(names({ search: 'STURG' })).toEqual(['Juvenile Saltscale Sturgeon']);
        expect(names({ planet: 'Calypso' })).toEqual(['Juvenile Saltscale Sturgeon']);
        expect(names({ rarity: 'Common' })).toEqual([]);
    });

    it('records catches while either fishing layout is open', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const used = [['entropiaflow.angler'], ['entropiaflow.fish-catalog'], ['entropiaflow.mining']];
        // ============================================================================
        // ACT
        // ============================================================================
        const tracked = used.map(tracksCatches);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(tracked).toEqual([true, true, false]);
    });
});
