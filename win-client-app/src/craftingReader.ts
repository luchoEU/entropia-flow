import { saveCraftingPreflightFailure } from './craftingDiagnostic';

export interface CraftingReading { blueprint: string; results: Array<{ number: number; outcome: string; value: number }>; diagnostic?: string; diagnosticError?: string }
export interface CraftingReaderAdapter {
    detect(signal: AbortSignal): Promise<CraftingReading>;
    read(signal: AbortSignal): Promise<CraftingReading>;
}

function validReading(value: unknown): value is CraftingReading {
    if (!value || typeof value !== 'object') return false;
    const reading = value as CraftingReading;
    return typeof reading.blueprint === 'string' && !!reading.blueprint.trim() && Array.isArray(reading.results) && reading.results.every(row => Number.isSafeInteger(row.number) && row.number > 0 && ['success', 'near success', 'failed'].includes(row.outcome) && Number.isFinite(row.value) && row.value >= 0);
}

function visibleCraftingError(message: string): string {
    return message.replace(/\s*Diagnostic saved(?: at|:)\s*[^\r\n]*/i, '').replace(/Diagnostic could not be saved[^\r\n]*/i, 'Diagnostic could not be saved; check permissions.').trim();
}

/** Detect again after an unclear reading; never overlap capture or OCR operations. */
export async function runCraftingReader(adapter: CraftingReaderAdapter, signal: AbortSignal, publish: (reading: CraftingReading) => Promise<void>, status: (detecting: boolean, detail?: string) => void, delay: (signal: AbortSignal, ms: number) => Promise<void>, now = () => performance.now()): Promise<void> {
    let detected = false, previous = '';
    while (!signal.aborted) {
        const started = now();
        try {
            if (!detected) status(true);
            const reading = detected ? await adapter.read(signal) : await adapter.detect(signal);
            signal.throwIfAborted();
            if (!validReading(reading)) throw new Error('Construction reading is unclear');
            detected = true; status(false, visibleCraftingError(reading.diagnosticError || ''));
            const key = JSON.stringify([reading.blueprint, reading.results]);
            if (key !== previous) {
                try { await publish(reading); signal.throwIfAborted(); previous = key; }
                catch { /* A temporary publication failure does not invalidate detected regions. */ }
            }
        } catch (error) {
            detected = false; previous = '';
            if (!signal.aborted) status(true, visibleCraftingError(error instanceof Error ? error.message : String(error)));
        }
        if (!signal.aborted) await delay(signal, Math.max(0, 1000 - (now() - started))).catch(() => {});
    }
}

type CraftingChannel = { open(signal: AbortSignal): Promise<void>; request(action: string): Promise<unknown>; close(): void };
async function newChannel(): Promise<CraftingChannel> { const { SkillScannerChannel } = await import('./skillScannerChannel'); return new SkillScannerChannel(); }
function wait(signal: AbortSignal, ms: number): Promise<void> { return new Promise(resolve => { const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }; const timer = setTimeout(done, ms); signal.addEventListener('abort', done, { once: true }); if (signal.aborted) done(); }); }

export class CraftingView {
    private controller?: AbortController;
    private root?: HTMLElement;
    private detecting = true;
    private detail = '';
    constructor(private readonly publish: (reading: CraftingReading) => Promise<void>, private readonly createChannel: () => Promise<CraftingChannel> = newChannel, private readonly delay = wait) {}
    mount(root: HTMLElement): void {
        this.root = root; this.paint();
        if (this.controller) return;
        const controller = new AbortController(); this.controller = controller;
        void this.start(controller.signal);
    }
    dispose(): void { this.controller?.abort(); this.controller = undefined; this.root = undefined; this.detecting = true; this.detail = ''; }
    private paint(): void {
        const node = this.root?.querySelector<HTMLElement>('[data-crafting-detection]');
        if (!node) return;
        node.textContent = '';
        if (this.detecting && !this.detail) {
            const icon = node.ownerDocument.createElement('span');
            icon.className = 'crafting-detection-icon'; icon.textContent = '⟳';
            icon.title = 'Detecting construction window'; icon.setAttribute('role', 'status');
            icon.setAttribute('aria-label', 'Detecting construction window'); icon.tabIndex = 0;
            node.appendChild(icon);
        }
        if (this.detail) {
            const icon = node.ownerDocument.createElement('span');
            icon.className = 'crafting-error-icon'; icon.textContent = '⚠'; icon.title = this.detail;
            icon.setAttribute('role', 'img'); icon.setAttribute('aria-label', `Crafting error: ${this.detail}`); icon.tabIndex = 0;
            node.appendChild(icon);
        }
    }
    private async start(signal: AbortSignal): Promise<void> {
        let channel: CraftingChannel | undefined;
        const close = () => { channel?.close(); channel = undefined; };
        signal.addEventListener('abort', close, { once: true });
        try {
            await runCraftingReader({
                detect: async () => { close(); let stage = 'connection'; try { const created = await this.createChannel(); signal.throwIfAborted(); channel = created; await created.open(signal); stage = 'detection'; return await created.request('crafting-calibrate') as CraftingReading; } catch (error) { if (signal.aborted) throw error; const detail = error instanceof Error ? error.message : String(error); if (/Diagnostic (?:saved at|could not be saved)/i.test(detail)) throw error; throw new Error(`${detail}. ${await saveCraftingPreflightFailure(stage, detail)}`); } },
                read: async () => { try { return await channel!.request('crafting-read') as CraftingReading; } catch (error) { if (signal.aborted) throw error; const detail = error instanceof Error ? error.message : String(error); if (/Diagnostic (?:saved at|could not be saved)/i.test(detail)) throw error; throw new Error(`${detail}. ${await saveCraftingPreflightFailure('read', detail)}`); } },
            }, signal, this.publish, (detecting, detail) => { this.detecting = detecting; this.detail = detail ?? this.detail; this.paint(); }, this.delay);
        } finally { close(); signal.removeEventListener('abort', close); }
    }
}
