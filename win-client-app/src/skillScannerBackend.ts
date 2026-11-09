import { collectSkillCalibration, type SkillCalibration, type SkillCapture, type SkillWindow } from './skillScannerCalibration';
import { SkillScannerChannel } from './skillScannerChannel';
import { getOverlayConnectionDiagnostic, getOverlayDirectId } from './messages';
import type { SkillCalibrationPreview, SkillScannerBackend } from './skillScannerUi';
import type { SkillScanRow } from './skillScan';
import { clientDataPaths } from './clientDataPaths';

const REQUIRED_PREVIEW_REGIONS = ['Grid', 'Skill name', 'Points', 'Page indicator', 'Scrollbar', 'Scroll point', 'Next page', 'Extract button', 'Panel title', 'Increment arrow', 'Maximum value', 'Confirm protected area'];

function validPreview(value: unknown): value is SkillCalibrationPreview {
    if (!value || typeof value !== 'object') return false;
    const preview = value as SkillCalibrationPreview;
    if (typeof preview.image !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(preview.image) || preview.image.length > 4_000_000 || !Number.isInteger(preview.width) || !Number.isInteger(preview.height) || preview.width < 1 || preview.height < 1 || preview.width > 1200 || preview.height > 4096 || !Array.isArray(preview.regions) || preview.regions.length !== REQUIRED_PREVIEW_REGIONS.length) return false;
    const seen = new Set<string>();
    for (const region of preview.regions) {
        if (!region || !REQUIRED_PREVIEW_REGIONS.includes(region.label) || seen.has(region.label) || ![region.left, region.top, region.right, region.bottom].every(Number.isFinite) || region.left < 0 || region.top < 0 || region.right > preview.width || region.bottom > preview.height || region.right <= region.left || region.bottom <= region.top) return false;
        seen.add(region.label);
    }
    return seen.size === REQUIRED_PREVIEW_REGIONS.length;
}

type ConnectionDiagnostic = { step: string; failure?: string };
type ScannerPreflight = { waitMs?: number; intervalMs?: number; connectionDiagnostic?: () => ConnectionDiagnostic; saveFailure?: (stage: string, reason: string, connection?: ConnectionDiagnostic) => Promise<string>; loadCalibration?: () => Promise<string>; saveCalibration?: (value: string) => Promise<void> };
const SAVED_DETECTION_KEY = 'skill-scanner-last-detection';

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

    constructor(private readonly makeChannel: () => SkillScannerChannel = () => new SkillScannerChannel(), private readonly uuid: () => string = () => crypto.randomUUID(), private readonly overlayID: () => string | undefined = getOverlayDirectId, private readonly preflight: ScannerPreflight = {}) {}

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

    dispose(): void { this.calibrationGeneration++; this.channel?.close(); this.channel = undefined; this.calibration = undefined; this.activeScan = undefined; }

    async resume(): Promise<void> {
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
            const result = await channel.request('auto-calibrate', { delayMs: 5000, overlayId }, progress) as { calibration?: SkillCalibration; preview?: unknown; diagnostic?: unknown };
            signal.throwIfAborted();
            if (!result?.calibration?.input?.window || !validPreview(result.preview)) throw new Error('The detection result is incomplete or invalid.');
            try { await (this.preflight.saveCalibration ?? (value => Neutralino.storage.setData(SAVED_DETECTION_KEY, value)))(JSON.stringify(result.calibration)); }
            catch { throw new Error('Could not save the detected layout. Check client storage and try detection again.'); }
            this.calibration = result.calibration;
            return typeof result.diagnostic === 'string' ? { ...result.preview, diagnostic: result.diagnostic } : result.preview;
        } catch (error) {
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
        const calibration = this.calibration;
        if (!calibration) throw new Error('Detect the game window first.');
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
            if (!signal.aborted && typeof status.stage === 'string' && status.stage && status.stage !== priorStep) { priorStep = status.stage; onStep?.(status.stage); }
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
