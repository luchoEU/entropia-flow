export const MINING_RESOURCES_ID = 'entropiaflow.client.mining-resources';
export const MINING_RESOURCES_LAYOUT = {
    name: 'Mining Resources', resizeMode: 'reflow' as const,
    htmlTemplate: '<div class="mining-resources" data-mining-resources><div data-flow-drag-handle>Mining Resources</div><div data-mining-resources-list>Loading…</div></div>',
    cssTemplate: '.mining-resources{padding:8px;overflow:auto;height:100%;box-sizing:border-box}.mining-resource{padding:6px;border-bottom:1px solid #ffffff33}.mining-resource small{display:block;opacity:.8}',
};
export interface MiningResource { id: string; location: string; longitude: string; latitude: string; finderName: string; type: string; depth: string; size: string; time: string }
const KEY = 'mining-resource-history';
let writes = Promise.resolve();
export async function loadMiningResources(): Promise<MiningResource[]> {
    try { const value = JSON.parse(await Neutralino.storage.getData(KEY)); return Array.isArray(value) ? value : []; } catch { return []; }
}
export function saveMiningResource(resource: MiningResource): Promise<void> {
    const job = writes.then(async () => { const list = await loadMiningResources(); if (!list.some(item => item.id === resource.id)) { list.unshift(resource); await Neutralino.storage.setData(KEY, JSON.stringify(list)); } });
    writes = job.catch(() => {}); return job;
}
export class MiningResourcesView {
    private root?: HTMLElement; private timer?: ReturnType<typeof setInterval>;
    mount(root: HTMLElement) { this.root = root; void this.paint(); if (!this.timer) this.timer = setInterval(() => void this.paint(), 2000); }
    dispose() { if (this.timer) clearInterval(this.timer); this.timer = undefined; this.root = undefined; }
    private async paint() {
        const root = this.root; if (!root) return; const list = await loadMiningResources(); if (this.root !== root) return;
        const target = root.querySelector<HTMLElement>('[data-mining-resources-list]'); if (!target) return; target.replaceChildren();
        if (!list.length) { target.textContent = 'No resources found yet.'; return; }
        for (const item of list) { const row = document.createElement('div'); row.className = 'mining-resource'; const title = document.createElement('div'); title.textContent = item.type || 'Unknown resource'; const detail = document.createElement('small'); detail.textContent = `${item.location} · ${item.longitude} · ${item.latitude} · ${item.depth || '--'} · ${item.size || '--'} · ${item.finderName || '--'} · ${item.time || '--'}`; row.append(title, detail); target.append(row); }
    }
}
