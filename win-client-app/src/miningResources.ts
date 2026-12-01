import { miningResetKey, sameMiningMap } from './miningMap';
import type { MiningReading } from './miningReader';

export const MINING_RESOURCES_ID = 'entropiaflow.client.mining-resources';
export const MINING_RESOURCES_LAYOUT = {
    name: 'Mining Resources', resizeMode: 'reflow' as const,
    htmlTemplate: '<div class="mining-resources" data-mining-resources><div data-flow-drag-handle>Mining Resources</div><div data-mining-resources-list>Loading…</div></div>',
    cssTemplate: '.mining-resources{padding:8px;overflow:auto;height:100%;box-sizing:border-box}.mining-resource{padding:6px;border-bottom:1px solid #ffffff33}.mining-resource small{display:block;opacity:.8}',
};
export interface MiningResource { id: string; location: string; longitude: string; latitude: string; finderName: string; type: string; depth: string; size: string; time: string; radius?: number; excavated?: number; excavatedPed?: number; excavationLongitude?: string; excavationLatitude?: string; lootIds?: string[]; dropId?: string; claimId?: string }
const KEY = 'mining-resource-history';
const ARCHIVE_KEY = 'mining-claim-archive';
const MIGRATION_KEY = 'mining-resource-history-migrated';
let writes = Promise.resolve();
function missing(error: unknown): boolean { const code = (error as { code?: string })?.code; return code === 'NE_ST_NOSTKEX' || code === 'NE_ST_NOSTDIR'; }
async function readOptional(key: string): Promise<string> {
    try { return await Neutralino.storage.getData(key) || ''; } catch (error) { if (missing(error)) return ''; throw error; }
}
export async function miningResourceGeneration(): Promise<string> {
    return readOptional(miningResetKey);
}
function historyKey(token: string): string { const key = token ? `${KEY}-${token}` : KEY; return key.length > 50 ? `mr-${token}` : key; }
async function readHistory(token: string): Promise<string> {
    const key = historyKey(token), value = await readOptional(key);
    if (value || !token || key === `${KEY}-${token}`) return value;
    try { return await readOptional(`${KEY}-${token}`); } catch (error) { if ((error as { code?: string })?.code === 'NE_ST_INVSTKY') return ''; throw error; }
}
export async function prepareMiningResources(): Promise<void> {
    if (await readOptional(MIGRATION_KEY)) return;
    const token = await miningResourceGeneration();
    if (token) {
        const legacy = await readOptional(KEY), existing = await readHistory(token);
        if (!existing && legacy) await Neutralino.storage.setData(historyKey(token), legacy);
    }
    await Neutralino.storage.setData(MIGRATION_KEY, '1');
}
async function loadHistory(token: string): Promise<MiningResource[]> {
    const stored = await readHistory(token);
    if (!stored) return [];
    const value = JSON.parse(stored); return Array.isArray(value) ? reconcile(value) : [];
}
function sameType(a: string, b: string): boolean { return !a || !b || a.toLocaleLowerCase().replace(/\s+/g, '') === b.toLocaleLowerCase().replace(/\s+/g, ''); }
function reconcile(list: MiningResource[]): MiningResource[] {
    for (const found of [...list]) {
        if (found.claimId) continue;
        const matches = list.filter(item => item.claimId && item.dropId === found.id && sameType(item.type, found.type));
        if (matches.length !== 1) continue;
        const claim = matches[0];
        claim.depth ||= found.depth; claim.size ||= found.size; claim.radius ??= found.radius;
        if ((!claim.excavationLongitude || !claim.excavationLatitude) && found.excavationLongitude && found.excavationLatitude) { claim.excavationLongitude = found.excavationLongitude; claim.excavationLatitude = found.excavationLatitude; }
        claim.location ||= found.location; claim.longitude ||= found.longitude; claim.latitude ||= found.latitude; claim.finderName ||= found.finderName; claim.time ||= found.time;
        const overlap = found.lootIds?.some(id => claim.lootIds?.includes(id));
        if (found.excavatedPed !== undefined && (claim.excavatedPed === undefined || !overlap)) claim.excavatedPed = Math.round(((claim.excavatedPed ?? 0) + found.excavatedPed) * 100) / 100;
        claim.lootIds = [...new Set([...(claim.lootIds ?? []), ...(found.lootIds ?? [])])];
        list.splice(list.indexOf(found), 1);
    }
    return list;
}
export type ArchivedMiningClaim = MiningResource & { session: string };
async function archiveSession(token: string, list: MiningResource[]): Promise<void> {
    const stored = await readOptional(ARCHIVE_KEY);
    const parsed = stored ? JSON.parse(stored) : [];
    if (!Array.isArray(parsed)) throw new Error('Invalid mining claim archive');
    const archive = parsed.filter((item: ArchivedMiningClaim) => item.session !== token);
    const updated = JSON.stringify([...archive, ...list.map(item => ({ ...item, session: token }))]);
    if (updated !== stored) await Neutralino.storage.setData(ARCHIVE_KEY, updated);
}
export function loadMiningClaimArchive(): Promise<ArchivedMiningClaim[]> {
    const job = writes.then(async () => {
        await prepareMiningResources();
        const token = await miningResourceGeneration();
        const list = await loadHistory(token);
        await archiveSession(token, list);
        const stored = JSON.parse(await readOptional(ARCHIVE_KEY));
        return Array.isArray(stored) ? stored : [];
    });
    writes = job.then(() => {}, () => {});
    return job;
}
export async function loadMiningResources(): Promise<MiningResource[]> {
    await prepareMiningResources();
    const token = await miningResourceGeneration();
    const list = await loadHistory(token);
    return token === await miningResourceGeneration() ? list : [];
}
export function saveMiningResource(resource: MiningResource, expectedGeneration?: string): Promise<void> {
    const job = Promise.all([writes, miningResourceGeneration(), prepareMiningResources()]).then(async ([, current]) => { if (expectedGeneration !== undefined && current !== expectedGeneration) return; const list = await loadHistory(current); if (list.some(item => item.id === resource.id)) return; list.unshift(resource); reconcile(list); await Neutralino.storage.setData(historyKey(current), JSON.stringify(list)); await archiveSession(current, list); });
    writes = job.catch(() => {}); return job;
}
export function saveMiningClaim(resource: MiningResource, expectedGeneration?: string): Promise<void> {
    const job = Promise.all([writes, miningResourceGeneration(), prepareMiningResources()]).then(async ([, current]) => {
        if (expectedGeneration !== undefined && current !== expectedGeneration) return;
        const list = await loadHistory(current);
        if (list.some(item => item.claimId === resource.claimId)) return;
        list.unshift(resource);
        reconcile(list);
        await Neutralino.storage.setData(historyKey(current), JSON.stringify(list));
        await archiveSession(current, list);
    });
    writes = job.catch(() => {}); return job;
}
export function parseMiningClaim(text: string): { name: string; time: number } | undefined {
    const match = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) \[System\] \[[^\]]*\] You have claimed a resource! \((.+)\)\s*$/.exec(text);
    if (!match || !match[2].trim()) return undefined;
    const time = Date.parse(`${match[1]}Z`);
    return Number.isFinite(time) ? { name: match[2].trim(), time } : undefined;
}
export interface MiningLootObservation {
    id: string; name: string; valuePed: number; location: string; longitude: string; latitude: string; time: number;
}

/** Apply a loot event only when exactly one earlier claim can be identified. */
export function creditMiningLoot(observation: MiningLootObservation, expectedGeneration?: string): Promise<boolean> {
    const job = Promise.all([writes, miningResourceGeneration(), prepareMiningResources()]).then(async ([, token]) => {
        if (expectedGeneration !== undefined && token !== expectedGeneration) return true;
        const list = await loadHistory(token);
        if (list.some(item => item.lootIds?.includes(observation.id))) return true;
        const coordinate = (value: string) => { const match = /^(?:LON|LAT)\s+(\d+)$/i.exec(value.trim()); return match ? Number(match[1]) : NaN; };
        const x = coordinate(observation.longitude), y = coordinate(observation.latitude);
        if (!observation.id || !observation.name.trim() || !Number.isFinite(observation.valuePed) || observation.valuePed < 0 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(observation.time)) return true;
        const normalize = (value: string) => value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
        const matches = list.filter(item => {
            const lon = coordinate(item.longitude), lat = coordinate(item.latitude), at = Date.parse(item.time);
            return normalize(item.type) === normalize(observation.name) && sameMiningMap(item.location, observation.location) && Number.isFinite(item.radius) && item.radius! > 0 && Number.isFinite(at) && at <= observation.time && Math.hypot(lon - x, lat - y) <= item.radius!;
        });
        if (matches.length > 1) return true;
        if (matches.length === 0) return false;
        const claim = matches[0];
        if (!claim.excavationLongitude || !claim.excavationLatitude) { claim.excavationLongitude = observation.longitude; claim.excavationLatitude = observation.latitude; }
        claim.excavatedPed = Math.round(((claim.excavatedPed ?? 0) + observation.valuePed) * 100) / 100;
        claim.lootIds = [...(claim.lootIds ?? []), observation.id];
        await Neutralino.storage.setData(historyKey(token), JSON.stringify(list));
        await archiveSession(token, list);
        return true;
    });
    writes = job.then(() => {}, () => {}); return job;
}
/** Credit only recent log lines accompanied by a recent radar reading. */
export async function observeMiningLoot(lines: { id: string; text: string }[], receivedAt: number, positions: MiningReading[], expectedGeneration?: string): Promise<Set<string>> {
    const handled = new Set<string>();
    for (const entry of lines) {
        if (typeof entry?.id !== 'string' || typeof entry.text !== 'string') continue;
        const match = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) \[System\] \[[^\]]*\] You received (.+) x \((\d+)\) Value: (\d+(?:\.\d{1,2})?) PED/.exec(entry.text);
        if (!match) { handled.add(entry.id); continue; }
        const time = Date.parse(`${match[1]}Z`);
        if (!Number.isFinite(time) || Math.abs(receivedAt - time) > 5000) { handled.add(entry.id); continue; }
        const position = positions.filter(reading => {
            const capture = Date.parse(reading.captureEnd ?? '');
            return Number.isFinite(capture) && capture <= receivedAt && capture <= time + 999 && time + 999 - capture <= 3000;
        }).sort((a, b) => Date.parse(b.captureEnd!) - Date.parse(a.captureEnd!))[0];
        if (!position) continue;
        if (await creditMiningLoot({ id: entry.id, name: match[2], valuePed: Number(match[4]), location: position.location, longitude: position.longitude, latitude: position.latitude, time: time + 999 }, expectedGeneration)) handled.add(entry.id);
    }
    return handled;
}

/** Hold recent events briefly while the matching frame and finder result finish OCR. */
export class MiningLootTracker {
    constructor(private readonly onClaim: (id: string, time: number) => void = () => {}) {}
    private positions: MiningReading[] = [];
    private lastDrop?: { reading: MiningReading; generation: Promise<string | undefined> };
    private sending = false;
    private pending: { line: { id: string; text: string }; receivedAt: number; generation: Promise<string | undefined> }[] = [];
    private timer?: ReturnType<typeof setTimeout>;
    private processing = false;
    reading(reading?: MiningReading): void {
        if (reading?.probeState === 'sending' && !this.sending) this.lastDrop = { reading, generation: miningResourceGeneration().catch(() => undefined) };
        this.sending = reading?.probeState === 'sending';
        if (!reading) this.positions = [];
        else { this.positions.push(reading); this.positions = this.positions.slice(-20); }
    }
    receive(lines: { id: string; text: string }[], receivedAt = Date.now()): void {
        const generation = miningResourceGeneration().catch(() => undefined);
        for (const line of lines) {
            const claim = typeof line?.text === 'string' && typeof line.id === 'string' ? parseMiningClaim(line.text) : undefined;
            if (!claim) continue;
            this.onClaim(line.id, claim.time);
            const drop = this.lastDrop;
            if (!drop) {
                void generation.then(token => token === undefined ? undefined : saveMiningClaim({ id: `claim:${line.id}`, claimId: line.id, location: '', longitude: '', latitude: '', finderName: '', type: claim.name, depth: '', size: '', time: new Date(claim.time).toISOString() }, token)).catch(error => console.error('Mining claim persistence failed', error));
                continue;
            }
            const reading = drop.reading, dropTime = Date.parse(reading.captureEnd ?? '');
            if (!Number.isFinite(dropTime) || claim.time + 999 < dropTime) continue;
            const dropId = `${reading.captureEnd}|${reading.finderIdentity || ''}`;
            void Promise.all([drop.generation, import('./miningReader').then(module => module.readProbeRadius(dropTime))]).then(([generation, radius]) => generation === undefined ? undefined : saveMiningClaim({ id: `claim:${line.id}`, claimId: line.id, dropId, location: reading.location, longitude: reading.longitude, latitude: reading.latitude, finderName: reading.finderName || '', type: claim.name, depth: '', size: '', time: reading.captureEnd || '', ...(radius !== undefined ? { radius } : {}) }, generation)).catch(error => console.error('Mining claim persistence failed', error));
        }
        for (const line of lines) if (typeof line?.id === 'string' && typeof line.text === 'string') this.pending.push({ line, receivedAt, generation });
        this.pending = this.pending.slice(-500);
        this.schedule();
    }
    private schedule(): void {
        if (!this.timer && this.pending.length) this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, 2000);
    }
    async flush(now = Date.now()): Promise<void> {
        if (this.processing) return;
        this.processing = true;
        const batch = this.pending; this.pending = [];
        try {
            for (const item of batch) {
                if (now - item.receivedAt > 10000) continue;
                try {
                    const generation = await item.generation;
                    if (generation === undefined || generation !== await miningResourceGeneration()) continue;
                    const handled = await observeMiningLoot([item.line], item.receivedAt, [...this.positions], generation);
                    if (!handled.has(item.line.id)) this.pending.push(item);
                } catch (error) { this.pending.push(item); console.error('Mining loot processing failed', error); }
            }
        } finally { this.processing = false; this.schedule(); }
    }
    dispose(): void { if (this.timer) clearTimeout(this.timer); this.timer = undefined; this.pending = []; this.positions = []; }
}

export class MiningResourcesView {
    private root?: HTMLElement; private timer?: ReturnType<typeof setInterval>; private paintGeneration = 0; private loading = false;
    mount(root: HTMLElement) { if (this.root !== root) { this.root = root; this.paintGeneration++; this.loading = false; void this.paint(); } if (!this.timer) this.timer = setInterval(() => void this.paint(), 2000); }
    dispose() { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.root = undefined; this.paintGeneration++; }
    private async paint() {
        const root = this.root; if (!root || this.loading) return; const generation = this.paintGeneration; this.loading = true;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        let list: MiningResource[];
        try {
            list = await Promise.race([loadMiningResources(), new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('Storage timed out')), 10000); })]);
        } catch {
            if (this.root === root && generation === this.paintGeneration) { const target = root.querySelector<HTMLElement>('[data-mining-resources-list]'); if (target) target.textContent = 'Unable to load resources. Retrying…'; }
            return;
        } finally { if (timeout) clearTimeout(timeout); if (generation === this.paintGeneration) this.loading = false; }
        if (this.root !== root || generation !== this.paintGeneration) return;
        const target = root.querySelector<HTMLElement>('[data-mining-resources-list]'); if (!target) return; target.replaceChildren();
        if (!list.length) { target.textContent = 'No resources found yet.'; return; }
        for (const item of list) { const row = document.createElement('div'); row.className = 'mining-resource'; const title = document.createElement('div'); title.textContent = `${item.type || 'Unknown resource'} · Excavated: ${item.excavatedPed === undefined ? '--' : item.excavatedPed.toFixed(2)} PED`; const detail = document.createElement('small'); detail.textContent = `${item.location} · ${item.longitude} · ${item.latitude} · ${item.depth || '--'} · ${item.size || '--'} · ${item.finderName || '--'} · ${item.time || '--'}`; row.append(title, detail); target.append(row); }
    }
}
