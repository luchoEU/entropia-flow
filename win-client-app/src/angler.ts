import { FISH_CATALOG_LAYOUT_ID } from './fishCatalog';
import type { MiningReading } from './miningReader';

export const ANGLER_LAYOUT_ID = 'entropiaflow.angler';
const STORAGE_KEY = 'angler-catches';

/** Catches are recorded while any layout that shows them is open. */
export const tracksCatches = (usedLayouts: string[]): boolean => usedLayouts.includes(ANGLER_LAYOUT_ID) || usedLayouts.includes(FISH_CATALOG_LAYOUT_ID);

export interface AnglerCatch { id: string; fish: string; time: string; location?: string; longitude?: string; latitude?: string }
interface CatchStore { catches: AnglerCatch[]; seen: string[] }
type Storage = { getData(key: string): Promise<string>; setData(key: string, value: string): Promise<void> };
const emptyStore = (): CatchStore => ({ catches: [], seen: [] });

async function readStore(storage: Storage): Promise<CatchStore> {
    let raw: string;
    try { raw = await storage.getData(STORAGE_KEY); }
    catch (error) {
        if (['NE_ST_NOSTKEX', 'NE_ST_NOSTDIR'].includes((error as { code?: string })?.code ?? '')) return emptyStore();
        throw error;
    }
    if (!raw) return emptyStore();
    const value = JSON.parse(raw);
    if (!Array.isArray(value?.catches) || !Array.isArray(value?.seen)) throw new Error('Invalid catch history');
    return value;
}

export async function loadAnglerCatches(storage: Storage = Neutralino.storage): Promise<AnglerCatch[]> {
    return (await readStore(storage)).catches;
}

/** All history mutations run in the main client so captures and deletions cannot race. */
export class AnglerHistory {
    private writes: Promise<unknown> = Promise.resolve();
    constructor(private readonly storage?: Storage) {}
    private mutate(fn: (store: CatchStore) => void): Promise<void> {
        const job = this.writes.catch(() => {}).then(async () => {
            const storage = this.storage ?? Neutralino.storage;
            const store = await readStore(storage);
            fn(store);
            await storage.setData(STORAGE_KEY, JSON.stringify(store));
        });
        this.writes = job;
        return job;
    }
    add(catch_: AnglerCatch): Promise<void> {
        return this.mutate(store => {
            if (store.seen.includes(catch_.id)) return;
            store.seen.push(catch_.id);
            store.catches.push(catch_);
            store.catches.sort((a, b) => b.time.localeCompare(a.time));
        });
    }
    delete(id: string): Promise<void> { return this.mutate(store => { store.catches = store.catches.filter(row => row.id !== id); }); }
}

export interface AnglerLogLine { id: string; text: string }
interface PendingCatch { id: string; fish: string; time: number; receivedAt: number; readings?: MiningReading[] }

/** Parse only recent, live loot; log timestamps are UTC and have second precision. */
export function parseAnglerLoot(line: AnglerLogLine, receivedAt: number): PendingCatch | undefined {
    if (!line || typeof line.id !== 'string' || !line.id || typeof line.text !== 'string') return;
    const match = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) \[System\] \[[^\]]*\] You received (.+) x \((\d+)\) Value: [\d.]+ PED/.exec(line.text);
    if (!match) return;
    const time = Date.parse(`${match[1].replace(' ', 'T')}Z`);
    if (!Number.isFinite(time) || !Number.isFinite(receivedAt) || Math.abs(receivedAt - time) > 5000) return;
    return { id: line.id, fish: match[2], time, receivedAt };
}

/** Match the same recent frame window used by Mining Resources. */
export function matchAnglerLocation(event: PendingCatch, readings: MiningReading[]): MiningReading | undefined {
    return readings.filter(reading => {
        const capture = Date.parse(reading.captureEnd ?? '');
        return Number.isFinite(capture) && capture <= event.receivedAt && capture <= event.time + 999 && event.time + 999 - capture <= 3000;
    }).sort((a, b) => Date.parse(b.captureEnd!) - Date.parse(a.captureEnd!))[0];
}

/** Collect radar samples centrally and retain events until their writes succeed. */
export class AnglerTracker {
    private active = false;
    private positions: MiningReading[] = [];
    private pending: PendingCatch[] = [];
    private timer?: ReturnType<typeof setTimeout>;
    private writing = false;
    constructor(private readonly history: AnglerHistory, private readonly delay = 1500) {}
    setActive(active: boolean): void { this.active = active; if (!active) this.positions = []; }
    reading(reading?: MiningReading): void {
        if (!reading) { this.positions = []; return; }
        if (this.active) {
            this.positions.push(reading); this.positions = this.positions.slice(-30);
            for (const event of this.pending) event.readings?.push(reading);
        }
    }
    receive(lines: AnglerLogLine[], receivedAt = Date.now()): void {
        if (!this.active) return;
        for (const line of lines) {
            const event = parseAnglerLoot(line, receivedAt);
            if (event && !this.pending.some(item => item.id === event.id)) this.pending.push({ ...event, readings: [...this.positions] });
        }
        this.schedule();
    }
    private schedule(): void { if (this.pending.length && !this.timer && !this.writing) this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, this.delay); }
    private async flush(): Promise<void> {
        if (this.writing) return;
        this.writing = true;
        try {
            while (this.pending.length) {
                const event = this.pending[0];
                const location = matchAnglerLocation(event, event.readings ?? []);
                await this.history.add({ id: event.id, fish: event.fish, time: new Date(event.time).toISOString(), ...(location ? { location: location.location, longitude: location.longitude, latitude: location.latitude } : {}) });
                this.pending.shift();
            }
        } catch (error) { console.error('Could not save Angler catch; retrying', error); }
        finally { this.writing = false; this.schedule(); }
    }
}
