import { miningResetKey } from './miningMap';

export const MINING_RESOURCES_ID = 'entropiaflow.client.mining-resources';
export const MINING_RESOURCES_LAYOUT = {
    name: 'Mining Resources', resizeMode: 'reflow' as const,
    htmlTemplate: '<div class="mining-resources" data-mining-resources><div data-flow-drag-handle>Mining Resources</div><div data-mining-resources-list>Loading…</div></div>',
    cssTemplate: '.mining-resources{padding:8px;overflow:auto;height:100%;box-sizing:border-box}.mining-resource{padding:6px;border-bottom:1px solid #ffffff33}.mining-resource small{display:block;opacity:.8}',
};
export interface MiningResource { id: string; location: string; longitude: string; latitude: string; finderName: string; type: string; depth: string; size: string; time: string }
const KEY = 'mining-resource-history';
const MIGRATION_KEY = 'mining-resource-history-migrated';
let writes = Promise.resolve();
function missing(error: unknown): boolean { const code = (error as { code?: string })?.code; return code === 'NE_ST_NOSTKEX' || code === 'NE_ST_NOSTDIR'; }
async function readOptional(key: string): Promise<string> {
    try { return await Neutralino.storage.getData(key) || ''; } catch (error) { if (missing(error)) return ''; throw error; }
}
async function resetToken(): Promise<string> {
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
    const token = await resetToken();
    if (token) {
        const legacy = await readOptional(KEY), existing = await readHistory(token);
        if (!existing && legacy) await Neutralino.storage.setData(historyKey(token), legacy);
    }
    await Neutralino.storage.setData(MIGRATION_KEY, '1');
}
async function loadHistory(token: string): Promise<MiningResource[]> {
    const stored = await readHistory(token);
    if (!stored) return [];
    const value = JSON.parse(stored); return Array.isArray(value) ? value : [];
}
export async function loadMiningResources(): Promise<MiningResource[]> {
    await prepareMiningResources();
    const token = await resetToken();
    const list = await loadHistory(token);
    return token === await resetToken() ? list : [];
}
export function saveMiningResource(resource: MiningResource): Promise<void> {
    const job = Promise.all([writes, resetToken(), prepareMiningResources()]).then(async ([, current]) => { const list = await loadHistory(current); if (!list.some(item => item.id === resource.id)) { list.unshift(resource); await Neutralino.storage.setData(historyKey(current), JSON.stringify(list)); } });
    writes = job.catch(() => {}); return job;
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
        for (const item of list) { const row = document.createElement('div'); row.className = 'mining-resource'; const title = document.createElement('div'); title.textContent = item.type || 'Unknown resource'; const detail = document.createElement('small'); detail.textContent = `${item.location} · ${item.longitude} · ${item.latitude} · ${item.depth || '--'} · ${item.size || '--'} · ${item.finderName || '--'} · ${item.time || '--'}`; row.append(title, detail); target.append(row); }
    }
}
