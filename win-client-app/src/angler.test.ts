import { expect, it } from 'bun:test';
import { AnglerHistory, AnglerTracker, loadAnglerCatches, matchAnglerLocation, parseAnglerLoot } from './angler';

const makeStorage = () => {
    const values = new Map<string, string>();
    return {
        getData: async (key: string) => { if (!values.has(key)) throw { code: 'NE_ST_NOSTKEX' }; return values.get(key)!; },
        setData: async (key: string, value: string) => { values.set(key, value); },
    };
};
const line = { id: 'event-1', text: '2026-11-25 20:26:03 [System] [] You received Blue fish x (1) Value: 0.50 PED' };
const now = Date.parse('2026-11-25T20:26:03.500Z');
const reading = { location: 'Calypso', longitude: 'LON 10', latitude: 'LAT 20', captureEnd: '2026-11-25T20:26:02Z' };

it('parses live UTC loot and matches only recent radar readings', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const stale = { ...reading, captureEnd: '2026-11-25T20:25:00Z' };
    const later = { ...reading, captureEnd: '2026-11-25T20:26:04Z' };
    // ============================================================================
    // ACT
    // ============================================================================
    const event = parseAnglerLoot(line, now)!;
    const position = matchAnglerLocation(event, [stale, later, reading]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(event).toMatchObject({ fish: 'Blue fish', time: Date.parse('2026-11-25T20:26:03Z') });
    expect(position).toEqual(reading);
    expect(matchAnglerLocation(event, [stale, later])).toBeUndefined();
    expect(parseAnglerLoot(line, now + 10000)).toBeUndefined();
    expect(parseAnglerLoot({ id: 'x', text: 'unrelated text' }, now)).toBeUndefined();
});

it('persists catches in time order and remembers deleted event identities', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = makeStorage();
    const history = new AnglerHistory(storage);
    const first = { id: 'one', fish: 'Blue fish', time: '2026-11-25T20:26:03.000Z' };
    const second = { id: 'two', fish: 'Green fish', time: '2026-11-25T20:27:03.000Z' };
    // ============================================================================
    // ACT
    // ============================================================================
    await Promise.all([history.add(first), history.add(second), history.add(first)]);
    const before = await loadAnglerCatches(storage);
    await history.delete('one');
    await new AnglerHistory(storage).add(first);
    const after = await loadAnglerCatches(storage);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(before).toEqual([second, first]);
    expect(after).toEqual([second]);
});

it('records only while active and retains the captured position if closed before saving', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = makeStorage();
    const tracker = new AnglerTracker(new AnglerHistory(storage), 0);
    tracker.receive([line], now);
    tracker.setActive(true);
    tracker.reading(reading);
    // ============================================================================
    // ACT
    // ============================================================================
    tracker.receive([line, line], now);
    tracker.setActive(false);
    tracker.reading(undefined);
    await new Promise(resolve => setTimeout(resolve, 20));
    const result = await loadAnglerCatches(storage);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual([{ id: 'event-1', fish: 'Blue fish', time: '2026-11-25T20:26:03.000Z', location: 'Calypso', longitude: 'LON 10', latitude: 'LAT 20' }]);
});

it('uses a delayed radar result and retries a failed history write', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = makeStorage();
    let failures = 1;
    const originalWrite = storage.setData;
    storage.setData = async (key, value) => { if (failures-- > 0) throw new Error('write failed'); await originalWrite(key, value); };
    const originalError = console.error;
    console.error = () => {};
    const tracker = new AnglerTracker(new AnglerHistory(storage), 10);
    tracker.setActive(true);
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        tracker.receive([line], now);
        tracker.reading(reading);
        await new Promise(resolve => setTimeout(resolve, 80));
        const rows = await loadAnglerCatches(storage);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ fish: 'Blue fish', location: 'Calypso' });
    } finally { tracker.setActive(false); console.error = originalError; }
});

it('retains a catch without a location when no fresh radar reading is available', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const storage = makeStorage();
    const tracker = new AnglerTracker(new AnglerHistory(storage), 0);
    tracker.setActive(true);
    tracker.reading({ ...reading, captureEnd: '2026-11-25T20:25:00Z' });
    // ============================================================================
    // ACT
    // ============================================================================
    tracker.receive([line], now);
    await new Promise(resolve => setTimeout(resolve, 20));
    const rows = await loadAnglerCatches(storage);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(rows).toEqual([{ id: 'event-1', fish: 'Blue fish', time: '2026-11-25T20:26:03.000Z' }]);
    tracker.setActive(false);
});
