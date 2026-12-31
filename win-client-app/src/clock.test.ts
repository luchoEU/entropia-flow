import { describe, expect, it } from 'bun:test';
import { ClockHistory, compareWithEstimate, estimateGameMinutes, findPlace, measuresCsv, NO_SUN, sunAt, type ClockMeasure } from './clock';

const memory = () => {
    const values = new Map<string, string>();
    return { getData: async (key: string) => values.get(key)!, setData: async (key: string, value: string) => { values.set(key, value); } };
};
// In-game midnight is 2026-05-01 21:35 UTC, so 12.5 real minutes are one game hour.
const measure = (time: string, sun = sunAt(0)): ClockMeasure => ({ id: time, time, location: 'Port, Atlantis', longitude: 'LON 1', latitude: 'LAT 2', ...sun });

describe('Clock measures', () => {
    it('reads height and direction from the sun arc', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const angles = [-10, 0, 25, 90, 155, 180, 200];
        // ============================================================================
        // ACT
        // ============================================================================
        const sun = angles.map(sunAt).map(value => `${value.height} ${value.direction}`);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sun).toEqual(['0 rising', '0 rising', '25 rising', '90 overhead', '25 falling', '0 falling', '0 falling']);
    });

    it('compares a measure with the estimate across midnight', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const midnight = '2026-05-01T21:35:00.000Z';
        const sunrise = '2026-05-01T22:50:00.000Z'; // 06:00 by the estimate
        // ============================================================================
        // ACT
        // ============================================================================
        const before = estimateGameMinutes(Date.parse('2026-05-01T21:22:30.000Z'));
        const results = [
            compareWithEstimate(measure(sunrise, sunAt(0))),
            compareWithEstimate(measure(sunrise, sunAt(15))),
            compareWithEstimate(measure(midnight, sunAt(180))),
            compareWithEstimate(measure(midnight, NO_SUN)),
            compareWithEstimate(measure(sunrise, NO_SUN)),
        ];
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toBe(1380);
        expect(results).toEqual(['+0h 00m', '+1h 00m', '−6h 00m', 'est. night', 'est. day']);
    });

    it('keeps measures newest first, deletes one and writes CSV', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const storage = memory();
        const history = new ClockHistory(storage);
        // ============================================================================
        // ACT
        // ============================================================================
        await Promise.all([history.add(measure('2026-05-01T21:35:00.000Z', NO_SUN)), history.add(measure('2026-05-01T22:50:00.000Z', sunAt(10)))]);
        const added = await new ClockHistory(storage).load();
        const csv = measuresCsv(added);
        await history.delete(added[0].id);
        const remaining = await history.load();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(added.map(row => row.time)).toEqual(['2026-05-01T22:50:00.000Z', '2026-05-01T21:35:00.000Z']);
        expect(csv.split('\n')[1]).toBe('2026-05-01T22:50:00.000Z,,"Port, Atlantis",LON 1,LAT 2,10,rising,06:00');
        expect(csv.split('\n')[2]).toBe('2026-05-01T21:35:00.000Z,,"Port, Atlantis",LON 1,LAT 2,,none,00:00');
        expect(remaining.map(row => row.direction)).toEqual(['none']);
    });

    it('keeps a place name within 1,000 meters on the same map', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const history = new ClockHistory(memory());
        const at = (longitude: number, location = 'Calypso') => ({ location, longitude: `LON ${longitude}`, latitude: 'LAT 5000' });
        await history.namePlace(at(10000), ' Port ');
        await history.namePlace(at(11800), 'Camp');
        // ============================================================================
        // ACT
        // ============================================================================
        const places = await history.places();
        const names = [at(11000, 'calypso.'), at(8999), at(10000, 'Arkadia'), at(10850), at(10950)].map(position => findPlace(places, position)?.name);
        const csv = measuresCsv([{ ...measure('2026-05-01T22:50:00.000Z'), ...at(10500) }], places);
        await history.namePlace(at(10500), 'Harbour');
        const renamed = await history.places();
        await history.namePlace(at(10500), '  ');
        const removed = await history.places();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(names).toEqual(['Camp', undefined, undefined, 'Port', 'Camp']);
        expect(csv.split('\n')[1]).toStartWith('2026-05-01T22:50:00.000Z,Port,Calypso,LON 10500');
        expect(renamed.map(place => `${place.name} ${place.longitude}`)).toEqual(['Harbour LON 10000', 'Camp LON 11800']);
        expect(removed.map(place => place.name)).toEqual(['Camp']);
    });
});
