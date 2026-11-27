import { MAP_LAYOUT } from './miningMap';
import { miningResourceGeneration, saveMiningResource } from './miningResources';

export interface MiningRegions { location: unknown; longitude: unknown; latitude: unknown }
export interface MiningReading { location: string; longitude: string; latitude: string; finderName?: string; finderIdentity?: string; probeState?: 'idle' | 'sending' | 'searching' | 'empty' | 'found'; captureStart?: string; captureEnd?: string; claimActive?: boolean | string; claimDepth?: string; claimType?: string; claimSize?: string }
export interface MiningObservationInterval { start: string; end: string }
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
    const name = typeof value.finderName === 'string' ? value.finderName.trim() : '';
    const finderName = name && !/[\r\n]/.test(name) ? name : '';
    const probeState = value.probeState && ['idle', 'sending', 'searching', 'empty', 'found'].includes(value.probeState) ? value.probeState : undefined;
    const finderIdentity = typeof value.finderIdentity === 'string' ? value.finderIdentity : '';
    const field = (text?: string) => typeof text === 'string' && !/[\r\n]/.test(text) ? text.trim() : '';
    const claimDepth = field(value.claimDepth), claimType = field(value.claimType), claimSize = field(value.claimSize);
    const start = Date.parse(value.captureStart ?? ''), end = Date.parse(value.captureEnd ?? '');
    const interval = Number.isFinite(start) && Number.isFinite(end) && start <= end ? { captureStart: value.captureStart, captureEnd: value.captureEnd } : {};
    const claimActive = value.claimActive === true || value.claimActive === 'true';
    return { location, longitude: `LON ${lon[1]}`, latitude: `LAT ${lat[1]}`, ...(finderName ? { finderName } : {}), ...interval, ...(finderName && probeState ? { probeState } : {}), ...(finderName && finderIdentity ? { finderIdentity } : {}), ...(finderName && claimActive ? { claimActive: true, claimDepth, claimType, claimSize } : {}) };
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
    name: 'Mining Map', resizeMode: 'reflow' as const,
    htmlTemplate: `<div class="mining flow-text" data-mining><div class="mining-header"><span class="mining-drag" data-flow-drag-handle title="Drag to move" aria-label="Drag to move">⠿</span><div data-mining-location>--</div><div data-mining-longitude>--</div><div data-mining-latitude>--</div></div><div class="mining-map-container">${MAP_LAYOUT.htmlTemplate}<div class="mining-finder-panel"><div data-mining-finder hidden></div><div data-mining-claim hidden></div></div></div></div>`,
    cssTemplate: `${MAP_LAYOUT.cssTemplate} .mining{box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;font-size:18px}.mining-header{display:flex;align-items:center;gap:12px;padding:4px 8px;flex-wrap:wrap}.mining-drag{cursor:move;user-select:none}.mining-map-container{position:relative;flex:1;min-height:0}.mining-finder-panel{position:absolute;z-index:4;top:8px;right:8px;text-align:right;pointer-events:none;text-shadow:0 0 3px black}.mining .miner-map-toolbar{top:8px}.mining .miner-map-status{top:48px}`,
};

type MiningChannel = {
    open(signal: AbortSignal): Promise<void>;
    request(action: string): Promise<unknown>;
    close(): void;
    selfScheduled?: boolean;
};

async function newMiningChannel(): Promise<MiningChannel> {
    const { SkillScannerChannel } = await import('./skillScannerChannel');
    const channel = new SkillScannerChannel();
    return {
        selfScheduled: true,
        open: signal => channel.open(signal),
        request: action => channel.request(action === 'mining-calibrate' ? 'mining-subscribe' : 'mining-next'),
        close: () => channel.close(),
    };
}

function miningDelay(signal: AbortSignal, ms: number): Promise<void> {
    return new Promise<void>(resolve => {
        const timer = setTimeout(done, ms);
        function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }
        signal.addEventListener('abort', done, { once: true });
        if (signal.aborted) done();
    });
}

export async function readProbeRadius(at: number): Promise<number | undefined> {
    try {
        const state = JSON.parse(await Neutralino.storage.getData('mining-map-state'));
        const baseline = Number.isFinite(state.radiusBaseline) && state.radiusBaseline >= 1 ? state.radiusBaseline : state.radius;
        const changes = Array.isArray(state.radiusChanges) ? state.radiusChanges.filter((change: any) => Number.isFinite(change.at) && change.at <= at && Number.isFinite(change.value) && change.value >= 1).sort((a: any, b: any) => b.at - a.at) : [];
        const radius = changes[0]?.value ?? baseline;
        return Number.isFinite(radius) && radius >= 1 ? radius : 50;
    } catch (error) {
        const code = (error as { code?: string })?.code;
        return code === 'NE_ST_NOSTKEX' || code === 'NE_ST_NOSTDIR' ? 50 : undefined;
    }
}

/** Owns the authenticated connection and stops immediately when unmounted. */
export class MiningView {
    constructor(private readonly createChannel: () => Promise<MiningChannel> = newMiningChannel, private readonly delay: (signal: AbortSignal, ms: number) => Promise<void> = miningDelay, private readonly onReading: (reading?: MiningReading) => void = () => {}, private readonly onProbe: (active: boolean, detected: boolean, interval?: MiningObservationInterval, found?: boolean, empty?: boolean) => void = () => {}, private readonly persistResources = true) {}
    private controller?: AbortController;
    private root?: HTMLElement;
    private reading?: MiningReading;
    private detecting = true;
    private attempt?: { reading: MiningReading; identity?: string; generation: Promise<string | undefined> };
    private probeActive = false;
    mount(root: HTMLElement): void {
        this.root = root;
        if (!this.controller) this.detecting = true;
        this.paint();
        if (this.controller) return;
        const controller = new AbortController();
        this.controller = controller;
        void this.start(controller.signal);
    }
    dispose(): void { this.controller?.abort(); this.controller = undefined; this.root = undefined; this.reading = undefined; this.attempt = undefined; this.probeActive = false; this.onReading(undefined); this.onProbe(false, false); }
    private publish(reading?: MiningReading): void {
        this.detecting = false; this.reading = reading; this.onReading(reading);
        const state = reading?.probeState;
        const finderLost = !!reading && (!reading.finderName || (!!this.attempt?.identity && !!reading.finderIdentity && this.attempt.identity !== reading.finderIdentity));
        if (finderLost) { this.probeActive = false; this.attempt = undefined; }
        const detected = state === 'sending' && !this.probeActive && !!reading;
        if (detected && reading) this.attempt = { reading, identity: reading.finderIdentity, generation: miningResourceGeneration().catch(() => undefined) };
        if (state === 'sending' || state === 'searching') this.probeActive = true;
        const result = state === 'found' || state === 'empty';
        const found = state === 'found' && !!this.attempt && this.attempt.identity === reading?.finderIdentity;
        if (found && reading && this.attempt && this.persistResources) {
            const drop = this.attempt.reading;
            void Promise.all([readProbeRadius(Date.parse(drop.captureEnd ?? '') || Date.now()), this.attempt.generation]).then(([radius, generation]) => generation === undefined ? undefined : saveMiningResource({ id: `${drop.captureEnd || Date.now()}|${drop.finderIdentity || ''}`, location: drop.location, longitude: drop.longitude, latitude: drop.latitude, finderName: drop.finderName || '', type: reading.claimType || '', depth: reading.claimDepth || '', size: reading.claimSize || '', time: drop.captureEnd || '', ...(radius !== undefined ? { radius } : {}) }, generation)).catch(() => {});
        }
        if (result || (finderLost && state !== 'sending')) this.probeActive = false;
        const interval = reading?.captureStart && reading.captureEnd ? { start: reading.captureStart, end: reading.captureEnd } : undefined;
        this.onProbe(this.probeActive, !!detected, interval, !!found, state === 'empty' && !!this.attempt);
        if (result || (finderLost && state !== 'sending')) this.attempt = undefined;
        this.paint();
    }
    private paint(): void {
        for (const [key, value] of Object.entries({ location: this.reading?.location, longitude: this.reading?.longitude, latitude: this.reading?.latitude })) {
            const element = this.root?.querySelector(`[data-mining-${key}]`) as HTMLElement | null | undefined;
            if (element) { element.hidden = this.detecting && key !== 'location'; element.textContent = this.detecting && key === 'location' ? 'Detecting...' : value ?? '--'; }
        }
        const finder = this.root?.querySelector<HTMLElement>('[data-mining-finder]');
        if (finder) { finder.textContent = this.reading?.finderName ?? ''; finder.hidden = !this.reading?.finderName; }
        const claim = this.root?.querySelector<HTMLElement>('[data-mining-claim]');
        if (claim) { const { claimActive, claimDepth, claimType, claimSize } = this.reading ?? {}; claim.hidden = !claimActive; claim.textContent = claim.hidden ? '' : `Depth ${claimDepth || '--'} · Type ${claimType || '--'} · Size ${claimSize || '--'}`; }
    }
    private async start(signal: AbortSignal): Promise<void> {
        let channel: MiningChannel | undefined;
        let streamedReading = false;
        const close = () => { channel?.close(); channel = undefined; };
        signal.addEventListener('abort', close, { once: true });
        try {
            await runMiningReader({
                calibrate: async () => {
                    this.detecting = true; this.reading = undefined; this.onReading(undefined); this.onProbe(this.probeActive, false); this.paint();
                    close();
                    const created = await this.createChannel();
                    signal.throwIfAborted();
                    channel = created;
                    await channel.open(signal);
                    await channel.request('mining-calibrate');
                    return { location: null, longitude: null, latitude: null };
                },
                read: async () => {
                    const value = await channel!.request('mining-read') as MiningReading;
                    streamedReading = !!channel!.selfScheduled && !!value && !!validateMiningReading(value);
                    return value;
                },
            }, signal, value => this.publish(value), (abort, ms) => {
                if (streamedReading) { streamedReading = false; return Promise.resolve(); }
                return this.delay(abort, ms);
            });
        } finally { close(); signal.removeEventListener('abort', close); }
    }
}
