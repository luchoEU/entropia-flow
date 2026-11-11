import { collectSkillCalibration, type SkillCalibration, type SkillCapture, type SkillWindow } from './skillScannerCalibration';
import { SkillScannerChannel } from './skillScannerChannel';
import { getOverlayConnectionDiagnostic, getOverlayDirectId } from './messages';
import type { SkillCalibrationPreview, SkillScannerBackend } from './skillScannerUi';
import { runSkillLayoutWorkflow, type SkillScanRow } from './skillScan';
import { clientDataPaths } from './clientDataPaths';

const REQUIRED_PREVIEW_REGIONS = ['Grid', 'Skill name', 'Points', 'Page indicator', 'Scrollbar', 'Scroll point', 'Next page', 'Extract button', 'Panel title', 'Increment arrow', 'Maximum value', 'Confirm protected area'];

function validPreview(value: unknown): value is SkillCalibrationPreview {
    if (!value || typeof value !== 'object') return false;
    const preview = value as SkillCalibrationPreview;
    if (typeof preview.image !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(preview.image) || preview.image.length > 4_000_000 || !Number.isInteger(preview.width) || !Number.isInteger(preview.height) || preview.width < 1 || preview.height < 1 || preview.width > 1200 || preview.height > 4096 || !Array.isArray(preview.regions) || preview.regions.length < REQUIRED_PREVIEW_REGIONS.length || preview.regions.length > REQUIRED_PREVIEW_REGIONS.length + 1) return false;
    const seen = new Set<string>();
    for (const region of preview.regions) {
        if (!region || (!REQUIRED_PREVIEW_REGIONS.includes(region.label) && region.label !== 'Panel close') || seen.has(region.label) || ![region.left, region.top, region.right, region.bottom].every(Number.isFinite) || region.left < 0 || region.top < 0 || region.right > preview.width || region.bottom > preview.height || region.right <= region.left || region.bottom <= region.top) return false;
        seen.add(region.label);
    }
    return REQUIRED_PREVIEW_REGIONS.every(label => seen.has(label));
}

type ConnectionDiagnostic = { step: string; failure?: string };
type ScannerPreflight = { waitMs?: number; intervalMs?: number; connectionDiagnostic?: () => ConnectionDiagnostic; saveFailure?: (stage: string, reason: string, connection?: ConnectionDiagnostic) => Promise<string>; loadCalibration?: () => Promise<string>; saveCalibration?: (value: string) => Promise<void> };
const SAVED_DETECTION_KEY = 'skill-scanner-last-detection';

/** Keep relay-owned overlay visibility active for an entire layout workflow. */
export async function withScannerPrimitives<T>(channel: SkillScannerChannel, overlayId: string, signal: AbortSignal, run: (window: unknown, primitives: Readonly<Record<string, (args: unknown, signal: AbortSignal) => Promise<unknown>>>) => Promise<T>, onDiagnostic: (message: string) => void = () => {}, pause?: () => Promise<void>, resumed?: () => void): Promise<T> {
    let begun = false, panelOpen = false, outcome = 'Scan completed', lastAction = '', failedStage = '';
    const abort = () => channel.close();
    signal.addEventListener('abort', abort, { once: true });
    try {
        await channel.open(signal);
        const request = async (action: string, data: Record<string, unknown>, operationSignal: AbortSignal): Promise<unknown> => {
            operationSignal.throwIfAborted();
            lastAction = action;
            for (;;) {
                try { const value = await channel.request(action, data); operationSignal.throwIfAborted(); return value; }
                catch (error) {
                    if ((action === 'primitive-click' || action === 'primitive-scroll-at') && error instanceof Error && /pointer moved during scan/i.test(error.message)) throw error;
                    if (!pause || operationSignal.aborted || !(error instanceof Error) || !/pointer moved during scan/i.test(error.message)) throw error;
                    await pause(); operationSignal.throwIfAborted();
                    await channel.request('primitive-rearm'); operationSignal.throwIfAborted(); resumed?.();
                }
            }
        };
        const hideOverlays = async (_args: unknown, operationSignal: AbortSignal) => {
            if (begun) throw new Error('Overlays are already hidden');
            const response = await request('primitive-hide-overlays', { overlayId }, operationSignal) as { window?: unknown };
            begun = true;
            if (!response?.window) throw new Error('Could not identify the game window');
            return response;
        };
        const restoreOverlays = async (_args: unknown, operationSignal: AbortSignal) => {
            operationSignal.throwIfAborted();
            if (!begun) throw new Error('Overlays are not hidden');
            if (panelOpen) { await channel.request('primitive-close-panel'); panelOpen = false; }
            const result = await channel.request('primitive-restore-overlays', { outcome, failedStage }) as { diagnostic?: unknown };
            begun = false;
            if (typeof result?.diagnostic === 'string') onDiagnostic(result.diagnostic);
            return result;
        };
        const call = (action: string) => (region: unknown, operationSignal: AbortSignal) => request(action, { region }, operationSignal);
        const selectSkill = async (name: unknown, operationSignal: AbortSignal) => {
            if (typeof name !== 'string') throw new Error('Invalid skill name');
            return request('primitive-select-skill', { name }, operationSignal);
        };
        const sample = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid image sample request');
            const { region, stride } = args as { region?: unknown; stride?: unknown };
            return request('primitive-sample', { region, stride }, operationSignal);
        };
        const components = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid image component request');
            const { region, colorFilter } = args as { region?: unknown; colorFilter?: unknown };
            return request('primitive-components', { region, colorFilter }, operationSignal);
        };
        const edges = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid edge analysis request');
            const { region, axis, threshold, coverage, offset } = args as Record<string, unknown>;
            return request('primitive-edges', { region, axis, threshold, coverage, offset }, operationSignal);
        };
        const ocr = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid OCR request');
            const value = args as { region?: unknown; numeric?: unknown; engine?: unknown };
            return request('primitive-ocr', { region: value.region ?? args, numeric: value.numeric === true, engine: value.engine }, operationSignal);
        };
        const bindRegions = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid scanner region request');
            const { region, button } = args as { region?: unknown; button?: unknown };
            return request('primitive-bind-regions', { region, button }, operationSignal);
        };
        let pointerResumePermitted = false;
        let pointerInterrupted = false;
        const input = (action: string) => async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid input request');
            const { point, proofRegion, proof, forbidden, safetyRegion, delta, park, resumePointer } = args as Record<string, unknown>;
            if (resumePointer === true && !pointerResumePermitted) throw new Error('Continue is required before resuming pointer input');
            try { const result = await request(action, { point, proofRegion, proof, forbidden, safetyRegion, delta, park, resumePointer }, operationSignal); if (resumePointer === true) { pointerResumePermitted = false; pointerInterrupted = false; resumed?.(); } return result; }
            catch (error) {
                if (!operationSignal.aborted && error instanceof Error && /pointer moved during scan/i.test(error.message)) { pointerInterrupted = true; pointerResumePermitted = false; return { ok: false, reason: 'pointer-moved' }; }
                throw error;
            }
        };
        const waitForContinue = async (_args: unknown, operationSignal: AbortSignal) => {
            if (!pause) throw new Error('Continue is unavailable');
            if (!pointerInterrupted) throw new Error('Pointer input is not paused');
            operationSignal.throwIfAborted();
            await pause(); operationSignal.throwIfAborted();
            pointerResumePermitted = true;
            return {};
        };
        const wait = async (args: unknown, operationSignal: AbortSignal) => {
            if (typeof args !== 'number' || !Number.isInteger(args) || args < 0 || args > 5000) throw new Error('Invalid workflow delay');
            operationSignal.throwIfAborted();
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => { operationSignal.removeEventListener('abort', abortWait); resolve(); }, args);
                const abortWait = () => { clearTimeout(timer); reject(operationSignal.reason); };
                operationSignal.addEventListener('abort', abortWait, { once: true });
            });
            operationSignal.throwIfAborted();
            return null;
        };
        const saveDiagnostic = async (args: unknown, operationSignal: AbortSignal) => {
            if (!args || typeof args !== 'object') throw new Error('Invalid diagnostic request');
            const { outcome, failedStage, page, row } = args as Record<string, unknown>;
            return request('primitive-save-diagnostic', { outcome, failedStage, page, row }, operationSignal);
        };
        const openPanel = async (args: unknown, operationSignal: AbortSignal) => {
            const result = await call('primitive-open-panel')(args, operationSignal) as { available?: boolean };
            panelOpen = result?.available === true;
            return result;
        };
        const closePanel = async (args: unknown, operationSignal: AbortSignal) => {
            const result = await call('primitive-close-panel')(args, operationSignal);
            panelOpen = false;
            return result;
        };
        return await run(undefined, { hideOverlays, restoreOverlays, capture: call('primitive-capture'), sample, components, edges, ocr, click: input('primitive-click'), scroll: input('primitive-scroll-at'), saveDiagnostic, wait, waitForContinue, bindRegions, referenceButton: call('primitive-reference-button'), findGrid: call('primitive-find-grid'), findPanel: call('primitive-find-panel'), openPanel, closePanel, readValue: call('primitive-read-value'), increment: call('primitive-increment'), readRows: call('primitive-read-rows'), selectSkill, verifySelected: call('primitive-verify-selected'), legacyScroll: call('primitive-scroll'), nextPage: call('primitive-next-page') });
    } catch (error) {
        outcome = error instanceof Error ? error.message : String(error);
        failedStage = lastAction;
        throw error;
    } finally {
        signal.removeEventListener('abort', abort);
        try {
            if (begun && !signal.aborted) {
                let cleanupError: unknown;
                try { if (panelOpen) await channel.request('primitive-close-panel'); }
                catch (error) { cleanupError = error; outcome += `; panel cleanup failed: ${error instanceof Error ? error.message : String(error)}`; }
                const result = await channel.request('primitive-restore-overlays', { outcome, failedStage }) as { diagnostic?: unknown };
                if (typeof result?.diagnostic === 'string') onDiagnostic(result.diagnostic);
                if (cleanupError) throw new Error(outcome);
            }
        }
        finally { channel.close(); }
    }
}

export async function runWindowsSkillWorkflow(channel: SkillScannerChannel, overlayId: string, source: string, signal: AbortSignal, evaluate: (source: string, context: Record<string, unknown>, maxSteps: number) => Array<{ name: string; value: unknown }>, onRow: (row: SkillScanRow) => void = () => {}, onPage: (page: number) => void = () => {}, onStep: (step: string) => void = () => {}, onDiagnostic: (message: string) => void = () => {}, pause?: () => Promise<void>, resumed?: () => void, genericOnly = true): Promise<unknown> {
    return withScannerPrimitives(channel, overlayId, signal, (window, primitives) => runSkillLayoutWorkflow(source, {
        ...(genericOnly ? Object.fromEntries(['hideOverlays', 'restoreOverlays', 'capture', 'sample', 'components', 'edges', 'ocr', 'click', 'scroll', 'saveDiagnostic', 'wait', 'waitForContinue'].map(name => [name, primitives[name]])) : primitives),
        record: async (value, operationSignal) => {
            operationSignal.throwIfAborted();
            const row = value as SkillScanRow;
            if (!row || typeof row.name !== 'string' || typeof row.points !== 'string' || typeof row.maximum !== 'string' || !Number.isInteger(row.page) || row.page < 1 || row.page > 7) throw new Error('Invalid scanner result');
            onRow(row); return null;
        },
        page: async (value, operationSignal) => {
            operationSignal.throwIfAborted();
            if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 7) throw new Error('Invalid scanner page');
            onPage(value as number); return null;
        },
        step: async (value, operationSignal) => {
            operationSignal.throwIfAborted();
            if (typeof value !== 'string' || !value.trim() || value.length > 160 || /[\r\n]/.test(value)) throw new Error('Invalid scanner step');
            onStep(value); return null;
        },
    }, signal, evaluate, { window }, action => { const label = ({ findGrid: 'Detecting skill grid', readRows: 'Reading page and rows', selectSkill: 'Selecting skill', verifySelected: 'Verifying selected skill', openPanel: 'Opening extraction panel', findPanel: 'Waiting for extraction panel', readValue: 'Reading extraction value', increment: 'Increasing extraction value', closePanel: 'Closing extraction panel', scroll: 'Scrolling', nextPage: 'Changing page' } as Record<string, string>)[action]; if (label) onStep(label); }), onDiagnostic, pause, resumed);
}

let scannerStageWrite: Promise<void> = Promise.resolve();
function saveScannerClientStage(stage: string, detail?: string): Promise<void> {
    scannerStageWrite = scannerStageWrite.then(() => writeScannerClientStage(stage, detail));
    return scannerStageWrite;
}

async function writeScannerClientStage(stage: string, detail?: string): Promise<void> {
    try {
        const paths = await clientDataPaths();
        const sep = paths.base.includes('\\') ? '\\' : '/';
        const fs = Neutralino.filesystem as any;
        const dir = `${paths.diagnostics}${sep}skill-calibration`;
        try { await fs.createDirectory(dir); }
        catch (error) { const stat = await fs.getStats(dir).catch(() => null); if (!stat || stat.isDirectory !== true) throw error; }
        await fs.writeFile(`${dir}${sep}client-stage.json`, JSON.stringify({ timestamp: new Date().toISOString(), stage, ...(detail ? { detail: detail.slice(0, 500) } : {}) }));
    } catch { /* Diagnostics must not interrupt scanning. */ }
}

/** Save failures that occur before the relay can write its own diagnostic. */
export async function saveScannerPreflightFailure(stage: string, reason: string, connection?: ConnectionDiagnostic): Promise<string> {
    try {
        const paths = await clientDataPaths();
        const sep = paths.base.includes('\\') ? '\\' : '/';
        const fs = Neutralino.filesystem as any;
        const base = paths.base;
        const diagnostics = paths.diagnostics, dir = `${diagnostics}${sep}skill-calibration`;
        for (const path of [base, diagnostics, dir]) {
            try { await fs.createDirectory(path); }
            catch (error) { const stat = await fs.getStats(path).catch(() => null); if (!stat || stat.isDirectory !== true) throw error; }
        }
        const path = `${dir}${sep}client-failure.json`;
        await fs.writeFile(path, JSON.stringify({ timestamp: new Date().toISOString(), stage, reason, ...(connection ? { connection } : {}) }, null, 2));
        return `Diagnostic saved: ${path}`;
    } catch { return 'Diagnostic could not be saved'; }
}

export async function waitForScannerOverlayId(signal: AbortSignal, getId: () => string | undefined, waitMs = 10000, intervalMs = 100): Promise<string> {
    const deadline = Date.now() + waitMs;
    for (;;) {
        signal.throwIfAborted();
        const id = getId(); if (id) return id;
        if (Date.now() >= deadline) throw new Error('The scanner overlay is not connected. Wait for it to reconnect, then try detection again');
        await new Promise<void>((resolve, reject) => {
            const finish = () => { signal.removeEventListener('abort', abort); resolve(); };
            const timer = setTimeout(finish, Math.min(intervalMs, Math.max(1, deadline - Date.now())));
            const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
            signal.addEventListener('abort', abort, { once: true });
            if (signal.aborted) abort();
        });
    }
}

/** Uses only the authenticated relay channel. Disconnecting cancels the relay run. */
export class WindowsSkillScannerBackend implements SkillScannerBackend {
    private channel?: SkillScannerChannel;
    private calibration?: SkillCalibration;
    private calibrationGeneration = 0;
    private activeScan?: { channel: SkillScannerChannel; id: string };
    private workflowContinue?: () => void;
    private layoutWorkflow?: { source: string; evaluate: (source: string, context: Record<string, unknown>, maxSteps: number) => Array<{ name: string; value: unknown }> };

    constructor(private readonly makeChannel: () => SkillScannerChannel = () => new SkillScannerChannel(), private readonly uuid: () => string = () => crypto.randomUUID(), private readonly overlayID: () => string | undefined = getOverlayDirectId, private readonly preflight: ScannerPreflight = {}) {}

    configureWorkflow(source: string | undefined, evaluate: (source: string, context: Record<string, unknown>, maxSteps: number) => Array<{ name: string; value: unknown }>): void {
        this.layoutWorkflow = source ? { source, evaluate } : undefined;
    }

    usesLayoutWorkflow(): boolean { return !!this.layoutWorkflow; }

    async restoreLastDetection(): Promise<boolean> {
        const generation = this.calibrationGeneration;
        try {
            const raw = await (this.preflight.loadCalibration ?? (() => Neutralino.storage.getData(SAVED_DETECTION_KEY)))();
            const calibration = JSON.parse(raw) as SkillCalibration & { verification?: unknown };
            if (generation !== this.calibrationGeneration || !calibration?.input?.window || !Array.isArray(calibration.verification) || calibration.verification.length !== 4) return false;
            this.calibration = calibration;
            return true;
        } catch { return false; }
    }

    dispose(): void { this.calibrationGeneration++; this.channel?.close(); this.channel = undefined; this.calibration = undefined; this.activeScan = undefined; this.workflowContinue = undefined; }

    async resume(): Promise<void> {
        if (this.workflowContinue) { this.workflowContinue(); return; }
        const scan = this.activeScan;
        if (!scan) throw new Error('No scan is paused.');
        await scan.channel.request('continue', { scanId: scan.id });
    }

    async calibrate(signal: AbortSignal, prompt: (instruction: string) => Promise<void>): Promise<string> {
        this.channel?.close(); this.calibration = undefined;
        const channel = this.makeChannel(); this.channel = channel;
        const abort = () => channel.close(); signal.addEventListener('abort', abort, { once: true });
        try {
            await channel.open(signal);
            let expectedWindow: SkillWindow | undefined;
            const calibration = await collectSkillCalibration(signal, prompt, async () => {
                const result = await channel.request('capture', { delayMs: 3000, ...(expectedWindow ? { expectedWindow } : {}) }) as SkillCapture;
                if (!expectedWindow) expectedWindow = result.window;
                return result;
            });
            signal.throwIfAborted();
            this.calibration = calibration;
            return JSON.stringify(calibration, null, 2);
        } catch (error) { channel.close(); this.channel = undefined; throw error; }
        finally { signal.removeEventListener('abort', abort); }
    }

    async autoCalibrate(signal: AbortSignal, progress?: (stage: string) => void): Promise<SkillCalibrationPreview> {
        this.calibrationGeneration++;
        this.channel?.close(); this.channel = undefined; this.calibration = undefined;
        const channel = this.makeChannel(); this.channel = channel;
        const abort = () => channel.close(); signal.addEventListener('abort', abort, { once: true });
        let stage = 'overlay-identity';
        let requested = false;
        try {
            progress?.('Connecting to relay');
            const overlayId = await waitForScannerOverlayId(signal, this.overlayID, this.preflight.waitMs, this.preflight.intervalMs);
            stage = 'scanner-connection';
            progress?.('Connecting to relay');
            await channel.open(signal);
            signal.throwIfAborted();
            stage = 'detection-request';
            requested = true;
            await saveScannerClientStage('detection-request');
            let previous: unknown;
            try { previous = JSON.parse(await (this.preflight.loadCalibration ?? (() => Neutralino.storage.getData(SAVED_DETECTION_KEY)))()); } catch { /* First detection has no saved calibration. */ }
            const result = await channel.request('auto-calibrate', { delayMs: 5000, overlayId, ...(previous ? { calibration: previous } : {}) }, progress) as { calibration?: SkillCalibration; preview?: unknown; diagnostic?: unknown };
            stage = 'detection-result-received';
            await saveScannerClientStage(stage);
            signal.throwIfAborted();
            if (!result?.calibration?.input?.window || !validPreview(result.preview)) throw new Error('The detection result is incomplete or invalid.');
            try { await (this.preflight.saveCalibration ?? (value => Neutralino.storage.setData(SAVED_DETECTION_KEY, value)))(JSON.stringify(result.calibration)); }
            catch { throw new Error('Could not save the detected layout. Check client storage and try detection again.'); }
            this.calibration = result.calibration;
            await saveScannerClientStage('calibration-saved');
            return typeof result.diagnostic === 'string' ? { ...result.preview, diagnostic: result.diagnostic } : result.preview;
        } catch (error) {
            await saveScannerClientStage(`${stage}-failed`);
            channel.close();
            if (this.channel === channel) this.channel = undefined;
            this.calibration = undefined;
            const message = error instanceof Error ? error.message : signal.aborted ? 'Detection cancelled' : 'Scanner connection failed';
            const disconnected = /^Scanner connection (?:is unavailable|closed)/.test(message);
            if (!requested || disconnected) {
                const reason = signal.aborted ? 'cancelled' : stage === 'overlay-identity' ? 'overlay-not-connected' : 'scanner-connection-failed';
                let diagnostic: string;
                const connection = stage === 'overlay-identity' ? (this.preflight.connectionDiagnostic ?? getOverlayConnectionDiagnostic)() : undefined;
                try { diagnostic = await (this.preflight.saveFailure ?? saveScannerPreflightFailure)(stage, reason, connection); }
                catch { diagnostic = 'Diagnostic could not be saved'; }
                const detail = connection?.failure ? ` Connection issue: ${connection.failure}. Restart the client and try again.` : '';
                throw new Error(`${message.replace(/[.\s]+$/, '')}.${detail} ${diagnostic}`);
            }
            throw error;
        } finally { signal.removeEventListener('abort', abort); }
    }

    async scan(signal: AbortSignal, onRow: (row: SkillScanRow) => void, onPage: (page: number) => void, onDiagnostic?: (message: string) => void, onState?: (state: 'running' | 'paused' | 'resuming') => void, onStep?: (step: string) => void): Promise<void> {
        void saveScannerClientStage('scan-starting');
        if (this.layoutWorkflow) {
            const workflow = this.layoutWorkflow;
            const overlayId = await waitForScannerOverlayId(signal, this.overlayID, this.preflight.waitMs, this.preflight.intervalMs);
            const channel = this.makeChannel();
            this.channel = channel;
            try {
                let page = 0;
                const pause = () => new Promise<void>((resolve, reject) => {
                    onState?.('paused');
                    const cleanup = () => { signal.removeEventListener('abort', abort); this.workflowContinue = undefined; };
                    const abort = () => { cleanup(); reject(signal.reason); };
                    this.workflowContinue = () => { cleanup(); onState?.('resuming'); resolve(); };
                    signal.addEventListener('abort', abort, { once: true });
                    if (signal.aborted) abort();
                });
                await runWindowsSkillWorkflow(channel, overlayId, workflow.source, signal, workflow.evaluate,
                    row => { onRow(row); void saveScannerClientStage('scan-running', `Page ${page}: recorded ${row.name}`); },
                    value => { page = value; onPage(value); void saveScannerClientStage('scan-running', `Page ${value}`); },
                    step => { onStep?.(step); void saveScannerClientStage('scan-running', `Page ${page}: ${step}`); },
                    onDiagnostic, pause, () => onState?.('running'), true);
                void saveScannerClientStage('scan-completed');
            } catch (error) {
                void saveScannerClientStage('scan-failed', error instanceof Error ? error.message : String(error));
                throw error;
            } finally { this.workflowContinue = undefined; if (this.channel === channel) this.channel = undefined; }
            return;
        }
        const calibration = this.calibration;
        if (!calibration) { void saveScannerClientStage('scan-failed', 'Detect the game window first.'); throw new Error('Detect the game window first.'); }
        let channel = this.channel;
        let overlayId: string | undefined;
        if (!channel) {
            overlayId = await waitForScannerOverlayId(signal, this.overlayID, this.preflight.waitMs, this.preflight.intervalMs);
            channel = this.makeChannel();
            this.channel = channel;
            try { await channel.open(signal); }
            catch (error) { channel.close(); this.channel = undefined; throw error; }
        }
        const scanId = this.uuid();
        this.activeScan = { channel, id: scanId };
        let prior: SkillScanRow[] = [], page = 0;
        let priorState = '', priorStep = '';
        let draining: Promise<void> | undefined;
        const accept = (status: { state?: unknown; stage?: unknown; page?: unknown; rows?: unknown; error?: unknown; diagnostic?: unknown }) => {
            if (!status || !['running', 'paused', 'resuming', 'completed', 'stopped'].includes(String(status.state)) || !Number.isInteger(status.page) || (status.page as number) < 0 || (status.page as number) > 7 || !Array.isArray(status.rows)) throw new Error('Invalid scan status.');
            if (!signal.aborted && status.state !== priorState && ['running', 'paused', 'resuming'].includes(String(status.state))) { priorState = String(status.state); onState?.(status.state as 'running' | 'paused' | 'resuming'); }
            if (!signal.aborted && typeof status.stage === 'string' && status.stage && status.stage !== priorStep) { priorStep = status.stage; onStep?.(status.stage); void saveScannerClientStage('scan-running', `Page ${status.page}: ${status.stage}`); }
            if (typeof status.diagnostic === 'string' && status.diagnostic) onDiagnostic?.(status.diagnostic);
            const rows = status.rows as SkillScanRow[];
            if (rows.length < prior.length || prior.some((row, index) => JSON.stringify(row) !== JSON.stringify(rows[index])) || rows.some(row => !row || typeof row.name !== 'string' || typeof row.points !== 'string' || typeof row.maximum !== 'string' || !Number.isInteger(row.page) || row.page < 1 || row.page > 7)) throw new Error('Inconsistent scan results.');
            if (!signal.aborted && status.page !== page && status.page !== 0) { page = status.page as number; onPage(page); }
            rows.slice(prior.length).forEach(onRow); prior = rows;
        };
        const abort = () => {
            const drain = (async () => {
                try {
                    await channel.request('cancel', { scanId });
                    while (true) {
                        const status = await channel.request('status', { scanId }) as { state?: unknown; page?: unknown; rows?: unknown; error?: unknown; diagnostic?: unknown };
                        accept(status);
                        if (status.state === 'completed' || status.state === 'stopped') return;
                        await new Promise(resolve => setTimeout(resolve, 100));
                    }
                } catch { /* Disconnect is the safety fallback. */ }
            })();
            draining = Promise.race([drain, new Promise<void>(resolve => setTimeout(resolve, 2000))]).finally(() => channel.close());
        };
        signal.addEventListener('abort', abort, { once: true });
        try {
            signal.throwIfAborted();
            const started = await channel.request('start', { scanId, delayMs: 0, calibration, ...(overlayId ? { overlayId } : {}) }) as { scanId?: unknown };
            signal.throwIfAborted();
            if (started?.scanId !== scanId) throw new Error('Invalid scan start response.');
            void saveScannerClientStage('scan-accepted');
            for (;;) {
                const status = await channel.request('status', { scanId }) as { state?: unknown; page?: unknown; rows?: unknown; error?: unknown; diagnostic?: unknown };
                signal.throwIfAborted();
                accept(status);
                if (status.state === 'completed') return;
                if (status.state === 'stopped') throw new Error(typeof status.error === 'string' && status.error ? status.error : 'Scan stopped.');
                await new Promise<void>((resolve, reject) => {
                    const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, 1000);
                    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
                    signal.addEventListener('abort', cancel, { once: true });
                    if (signal.aborted) cancel();
                });
            }
        } catch (error) {
            void saveScannerClientStage('scan-failed', error instanceof Error ? error.message : 'Scan cancelled or failed');
            if (signal.aborted && draining) await draining;
            channel.close(); this.channel = undefined;
            if (!signal.aborted && error instanceof Error && /saved detection verification failed/i.test(error.message)) {
                this.calibrationGeneration++;
                this.calibration = undefined;
                try { await (this.preflight.saveCalibration ?? (value => Neutralino.storage.setData(SAVED_DETECTION_KEY, value)))(''); }
                catch { throw new Error(`${error.message.replace(/[.\s]+$/, '')}. Could not clear the saved detection; check client storage.`); }
            }
            throw error;
        } finally { signal.removeEventListener('abort', abort); if (this.activeScan?.id === scanId) this.activeScan = undefined; }
    }
}
