import { sameMiningMap } from './miningMap';

export const CLOCK_LAYOUT_ID = 'entropiaflow.clock';
const STORAGE_KEY = 'clock-measures';
const PLACES_KEY = 'clock-places';
/** Radar coordinates are in meters. */
const PLACE_RADIUS = 1000;
/** Community estimate: a day lasts 5 real hours and this instant was in-game midnight. */
const MIDNIGHT = Date.parse('2026-05-01T21:35:00Z');
const DAY_MS = 5 * 60 * 60 * 1000;

export type SunDirection = 'rising' | 'falling' | 'overhead' | 'none';
export interface SunObservation { height: number | null; direction: SunDirection }
export interface ClockMeasure extends SunObservation { id: string; time: string; location: string; longitude: string; latitude: string; name?: string }
export interface Position { location: string; longitude: string; latitude: string }
export interface ClockPlace extends Position { id: string; name: string }
type Storage = { getData(key: string): Promise<string>; setData(key: string, value: string): Promise<void> };

export const NO_SUN: SunObservation = { height: null, direction: 'none' };

/** Position on the sun arc: 0° is the rising horizon, 90° overhead and 180° the falling horizon. */
export function sunAt(arc: number): SunObservation {
    const angle = Math.round(Math.min(180, Math.max(0, arc)));
    if (angle === 90) return { height: 90, direction: 'overhead' };
    return angle < 90 ? { height: angle, direction: 'rising' } : { height: 180 - angle, direction: 'falling' };
}

export const describeSun = (sun: SunObservation): string =>
    sun.height === null ? 'No sun' : sun.direction === 'overhead' ? `${sun.height}° overhead` : `${sun.height}° ${sun.direction}`;

/** Estimated in-game minutes since midnight. */
export function estimateGameMinutes(time: number): number {
    const fraction = (((time - MIDNIGHT) % DAY_MS) + DAY_MS) % DAY_MS / DAY_MS;
    return Math.floor(fraction * 1440);
}

export const gameClock = (minutes: number): string =>
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Sunrise at 06:00, overhead at 12:00 and sunset at 18:00, with the height changing evenly. */
export function compareWithEstimate(measure: ClockMeasure): string {
    const estimate = estimateGameMinutes(Date.parse(measure.time));
    if (measure.height === null) return estimate < 360 || estimate >= 1080 ? 'est. night' : 'est. day';
    const climbed = measure.height * 4;
    const observed = measure.direction === 'falling' ? 1080 - climbed : 360 + climbed;
    const difference = ((observed - estimate + 2160) % 1440) - 720;
    const size = Math.abs(difference);
    return `${difference < 0 ? '−' : '+'}${Math.floor(size / 60)}h ${String(size % 60).padStart(2, '0')}m`;
}

const coordinate = (value: string): number => Number(/\d+/.exec(value)?.[0] ?? NaN);

/** The nearest named place that covers the position. */
export function findPlace(places: ClockPlace[], position: Position): ClockPlace | undefined {
    const distance = (place: ClockPlace) => Math.hypot(coordinate(place.longitude) - coordinate(position.longitude), coordinate(place.latitude) - coordinate(position.latitude));
    return places.filter(place => sameMiningMap(place.location, position.location) && distance(place) <= PLACE_RADIUS)
        .sort((a, b) => distance(a) - distance(b))[0];
}

/** The name saved with the measure, or else that of the place covering it. */
export const measureName = (measure: ClockMeasure, places: ClockPlace[]): string => measure.name || findPlace(places, measure)?.name || '';

async function loadList<T>(storage: Storage, key: string): Promise<T[]> {
    let raw: string;
    try { raw = await storage.getData(key); }
    catch (error) {
        if (['NE_ST_NOSTKEX', 'NE_ST_NOSTDIR'].includes((error as { code?: string })?.code ?? '')) return [];
        throw error;
    }
    if (!raw) return [];
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) throw new Error('Invalid clock data');
    return value;
}

/** Serialize changes so a quick second press cannot lose the first. */
export class ClockHistory {
    private writes: Promise<unknown> = Promise.resolve();
    constructor(private readonly storage?: Storage) {}
    load(): Promise<ClockMeasure[]> { return loadList(this.storage ?? Neutralino.storage, STORAGE_KEY); }
    places(): Promise<ClockPlace[]> { return loadList(this.storage ?? Neutralino.storage, PLACES_KEY); }
    add(measure: ClockMeasure): Promise<void> { return this.mutate<ClockMeasure>(STORAGE_KEY, rows => [measure, ...rows].sort((a, b) => b.time.localeCompare(a.time))); }
    delete(id: string): Promise<void> { return this.mutate<ClockMeasure>(STORAGE_KEY, rows => rows.filter(row => row.id !== id)); }

    /** Name the place here; an existing one keeps its coordinates, and an empty name removes it. */
    namePlace(position: Position, name: string): Promise<void> {
        const trimmed = name.trim();
        return this.mutate<ClockPlace>(PLACES_KEY, places => {
            const found = findPlace(places, position);
            if (!trimmed) return places.filter(place => place !== found);
            if (found) return places.map(place => place === found ? { ...place, name: trimmed } : place);
            const { location, longitude, latitude } = position;
            return [...places, { id: `${location}|${longitude}|${latitude}`, name: trimmed, location, longitude, latitude }];
        });
    }

    private mutate<T>(key: string, change: (rows: T[]) => T[]): Promise<void> {
        const job = this.writes.catch(() => {}).then(async () => {
            const storage = this.storage ?? Neutralino.storage;
            await storage.setData(key, JSON.stringify(change(await loadList<T>(storage, key))));
        });
        this.writes = job;
        return job;
    }
}

const cell = (value: string): string => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

export function measuresCsv(rows: ClockMeasure[], places: ClockPlace[] = []): string {
    const lines = rows.map(row => [row.time, measureName(row, places), row.location, row.longitude, row.latitude, row.height === null ? '' : String(row.height), row.direction,
        gameClock(estimateGameMinutes(Date.parse(row.time)))].map(cell).join(','));
    return ['time_utc,place,location,longitude,latitude,sun_height,direction,estimated_game_time', ...lines].join('\n');
}
