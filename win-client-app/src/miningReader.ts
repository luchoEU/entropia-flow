import { MAP_LAYOUT } from './miningMap';

export interface MiningRegions { location: unknown; longitude: unknown; latitude: unknown }
export interface MiningReading { location: string; longitude: string; latitude: string }
export interface MiningAdapter {
    calibrate(signal: AbortSignal): Promise<MiningRegions>;
    read(regions: MiningRegions, signal: AbortSignal): Promise<MiningReading>;
}

/** Reject incomplete readings so a moved radar cannot leave stale coordinates visible. */
export function validateMiningReading(value: MiningReading): MiningReading | undefined {
    const location = value.location.trim();
    const lon = /^LON\s+(\d+)$/i.exec(value.longitude.trim());
    const lat = /^LAT\s+(\d+)$/i.exec(value.latitude.trim());
    if (!location || !/\p{L}/u.test(location) || !lon || !lat || /[\r\n]/.test(location)) return undefined;
    return { location, longitude: `LON ${lon[1]}`, latitude: `LAT ${lat[1]}` };
}

/** A failed or ambiguous reading clears the output and forces a new calibration. */
export async function runMiningReader(adapter: MiningAdapter, signal: AbortSignal, publish: (reading?: MiningReading) => void, delay: (signal: AbortSignal, ms: number) => Promise<void>, now: () => number = () => performance.now()): Promise<void> {
    let regions: MiningRegions | undefined;
    while (!signal.aborted) {
        let started: number | undefined;
        try {
            regions ??= await adapter.calibrate(signal);
            signal.throwIfAborted();
            started = now();
            const reading = validateMiningReading(await adapter.read(regions, signal));
            if (!reading) throw new Error('Radar reading is unclear');
            if (!signal.aborted) publish(reading);
        } catch {
            regions = undefined;
            if (!signal.aborted) publish(undefined);
        }
        if (!signal.aborted) await delay(signal, started === undefined ? 500 : Math.max(0, 500 - (now() - started))).catch(() => {});
    }
}

export const MINING_LAYOUT_ID = 'entropiaflow.client.mining';
export const MINING_LAYOUT = {
    name: 'Mining', resizeMode: 'reflow' as const,
    htmlTemplate: `<div class="mining flow-text" data-mining><div class="mining-header"><span class="mining-drag" data-flow-drag-handle title="Drag to move" aria-label="Drag to move">⠿</span><div data-mining-location>--</div><div data-mining-longitude>--</div><div data-mining-latitude>--</div></div>${MAP_LAYOUT.htmlTemplate}</div>`,
    cssTemplate: `${MAP_LAYOUT.cssTemplate} .mining{box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;font-size:18px}.mining-header{display:flex;align-items:center;gap:12px;padding:4px 8px;flex-wrap:wrap}.mining-drag{cursor:move;user-select:none}.mining .miner-map{flex:1;min-height:0}.mining .miner-map-toolbar{top:8px}.mining .miner-map-status{top:48px}`,
};

type MiningChannel = {
    open(signal: AbortSignal): Promise<void>;
    request(action: string): Promise<unknown>;
    close(): void;
};

async function newMiningChannel(): Promise<MiningChannel> {
    const { SkillScannerChannel } = await import('./skillScannerChannel');
    return new SkillScannerChannel();
}

function miningDelay(signal: AbortSignal, ms: number): Promise<void> {
    return new Promise<void>(resolve => {
        const timer = setTimeout(done, ms);
        function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }
        signal.addEventListener('abort', done, { once: true });
        if (signal.aborted) done();
    });
}

/** Owns the authenticated connection and stops immediately when unmounted. */
export class MiningView {
    constructor(private readonly createChannel: () => Promise<MiningChannel> = newMiningChannel, private readonly delay: (signal: AbortSignal, ms: number) => Promise<void> = miningDelay, private readonly onReading: (reading?: MiningReading) => void = () => {}) {}
    private controller?: AbortController;
    private root?: HTMLElement;
    private reading?: MiningReading;
    private detecting = true;
    mount(root: HTMLElement): void {
        this.root = root;
        if (!this.controller) this.detecting = true;
        this.paint();
        if (this.controller) return;
        const controller = new AbortController();
        this.controller = controller;
        void this.start(controller.signal);
    }
    dispose(): void { this.controller?.abort(); this.controller = undefined; this.root = undefined; this.reading = undefined; this.onReading(undefined); }
    private paint(): void {
        for (const [key, value] of Object.entries({ location: this.reading?.location, longitude: this.reading?.longitude, latitude: this.reading?.latitude })) {
            const element = this.root?.querySelector(`[data-mining-${key}]`) as HTMLElement | null | undefined;
            if (element) { element.hidden = this.detecting && key !== 'location'; element.textContent = this.detecting && key === 'location' ? 'Detecting...' : value ?? '--'; }
        }
    }
    private async start(signal: AbortSignal): Promise<void> {
        let channel: MiningChannel | undefined;
        const close = () => { channel?.close(); channel = undefined; };
        signal.addEventListener('abort', close, { once: true });
        try {
            await runMiningReader({
                calibrate: async () => {
                    this.detecting = true; this.reading = undefined; this.onReading(undefined); this.paint();
                    close();
                    const created = await this.createChannel();
                    signal.throwIfAborted();
                    channel = created;
                    await channel.open(signal);
                    await channel.request('mining-calibrate');
                    return { location: null, longitude: null, latitude: null };
                },
                read: async () => await channel!.request('mining-read') as MiningReading,
            }, signal, value => { this.detecting = false; this.reading = value; this.onReading(value); this.paint(); }, this.delay);
        } finally { close(); signal.removeEventListener('abort', close); }
    }
}
