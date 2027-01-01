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

const coordinate = (value: string): number => Number(/\d+/.exec(value)?.[0] ?? NaN);

const distance = (from: Position, to: Position) => Math.hypot(coordinate(from.longitude) - coordinate(to.longitude), coordinate(from.latitude) - coordinate(to.latitude));
const isNear = (from: Position, to: Position) => distance(from, to) <= PLACE_RADIUS;

/** The nearest named place that covers the position. */
export function findPlace(places: ClockPlace[], position: Position): ClockPlace | undefined {
    return places.filter(place => isNear(place, position)).sort((a, b) => distance(a, position) - distance(b, position))[0];
}

/** Around the 24-hour clock, from −12 to +12 hours. */
const wrap = (minutes: number): number => ((minutes + 2160) % 1440) - 720;

/** Sunrise at 06:00, overhead at 12:00 and sunset at 18:00, with the height changing evenly. */
function sunDifference(time: number, sun: SunObservation): number | undefined {
    if (sun.height === null) return;
    const climbed = sun.height * 4;
    return wrap((sun.direction === 'falling' ? 1080 - climbed : 360 + climbed) - estimateGameMinutes(time));
}

export function compareWithEstimate(time: number, sun: SunObservation): string {
    const difference = sunDifference(time, sun);
    if (difference === undefined) {
        const estimate = estimateGameMinutes(time);
        return estimate < 360 || estimate >= 1080 ? 'est. night' : 'est. day';
    }
    const size = Math.abs(difference);
    return `${difference < 0 ? '−' : '+'}${Math.floor(size / 60)}h ${String(size % 60).padStart(2, '0')}m`;
}

/** The formula, corrected by the latest measures with this place name, or around the position when it has none. */
export function estimateAt(time: number, rows: ClockMeasure[], places: ClockPlace[], name: string, position?: Position): { minutes: number; measures: number } {
    const wanted = name.trim().toLowerCase();
    const here = (row: ClockMeasure) => wanted ? measureName(row, places).toLowerCase() === wanted : !!position && isNear(row, position);
    const differences = rows.filter(here)
        .sort((a, b) => b.time.localeCompare(a.time))
        .flatMap(row => sunDifference(Date.parse(row.time), row) ?? [])
        .slice(0, 5);
    let correction = 0;
    if (differences.length) {
        const angles = differences.map(minutes => minutes / 1440 * 2 * Math.PI);
        const sum = (part: (angle: number) => number) => angles.reduce((total, angle) => total + part(angle), 0);
        correction = Math.round(Math.atan2(sum(Math.sin), sum(Math.cos)) / (2 * Math.PI) * 1440);
    }
    return { minutes: (estimateGameMinutes(time) + correction + 1440) % 1440, measures: differences.length };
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
