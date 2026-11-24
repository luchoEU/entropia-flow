import { skillScanCsv, type SkillScanRow } from './skillScan';

export interface SkillCalibrationPreview {
    image: string;
    width: number;
    height: number;
    regions: Array<{ label: string; left: number; top: number; right: number; bottom: number }>;
    diagnostic?: string;
}

/** The platform adapter owns calibration, input safety, and scan traversal. */
export interface SkillScannerBackend {
    calibrate(signal: AbortSignal, prompt: (instruction: string) => Promise<void>): Promise<string>;
    autoCalibrate?(signal: AbortSignal, progress?: (stage: string) => void): Promise<SkillCalibrationPreview>;
    restoreLastDetection?(): Promise<boolean>;
    usesLayoutWorkflow?(): boolean;
    scan(signal: AbortSignal, onRow: (row: SkillScanRow) => void, onPage: (page: number) => void, onDiagnostic?: (message: string) => void, onState?: (state: 'running' | 'paused' | 'resuming') => void, onStep?: (step: string) => void): Promise<void>;
    resume?(): Promise<void>;
    dispose?(): void;
}

function scanError(value: unknown): string {
    const text = value instanceof Error ? value.message : String(value);
    if (/saved detection verification failed/i.test(text)) return 'Scan stopped: game changed. Please detect again.';
    if (/panel|confirm/i.test(text)) return 'Scan stopped: extraction panel could not be verified.';
    if (/grid|skill window|window controls/i.test(text)) return 'Scan stopped: skill window could not be identified.';
    if (/permission|accessibility|screen recording/i.test(text)) return 'Scan stopped: check required permissions.';
    if (/obstruct|pointer moved/i.test(text)) return 'Scan stopped: game input was obstructed.';
    if (/skill name is unreadable/i.test(text)) return 'Scan failed: skill name unreadable. See diagnostics for details.';
    const message = text.trim().replace(/[.!?]+$/, '');
    if (/^[a-z ]+$/i.test(message)) {
        const summary = message.split(/\s+/).slice(0, 4).join(' ');
        if (summary) return `Scan failed: ${summary}. See diagnostics for details.`;
    }
    return 'Scan failed. See diagnostics for details.';
}

function diagnosticNotice(value: string): string {
    return `Diagnostics saved: ${value.replace(/^(?:scan\s+)?diagnostics?\s+saved\s*(?:at|:)\s*/i, '')}`;
}

type Download = (name: string, csv: string) => Promise<string | void> | string | void;
type AmbiguityFiles = { writeFile(path: string, value: string): Promise<unknown>; writeBinaryFile(path: string, value: ArrayBuffer): Promise<unknown> };

function encodeAmbiguityImage(value: NonNullable<SkillScanRow['ambiguity']>): ArrayBuffer {
    const { width, height, rgb } = value;
    if (width < 1 || height < 1 || width * height > 1000000) throw new Error('Invalid ambiguity image size');
    const bytes = atob(rgb);
    if (bytes.length !== width * height * 3) throw new Error('Incomplete ambiguity image');
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image encoding is unavailable');
    const pixels = context.createImageData(width, height);
    for (let i = 0; i < width * height; i++) { pixels.data[i * 4] = bytes.charCodeAt(i * 3); pixels.data[i * 4 + 1] = bytes.charCodeAt(i * 3 + 1); pixels.data[i * 4 + 2] = bytes.charCodeAt(i * 3 + 2); pixels.data[i * 4 + 3] = 255; }
    context.putImageData(pixels, 0, 0);
    const png = atob(canvas.toDataURL('image/png').split(',')[1]);
    return Uint8Array.from(png, char => char.charCodeAt(0)).buffer;
}

export async function saveSkillAmbiguities(csvPath: string, rows: SkillScanRow[], files: AmbiguityFiles, encode = encodeAmbiguityImage): Promise<string> {
    const ambiguous = rows.filter(row => row.ambiguity);
    if (!ambiguous.length) return '';
    const stem = csvPath.replace(/\.csv$/i, ''), separator = Math.max(stem.lastIndexOf('/'), stem.lastIndexOf('\\'));
    const base = stem.slice(separator + 1), report = `${stem}-ambiguities.csv`;
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const entries = [['Skill name', 'Recognized values', 'Capture filename']];
    const errors: string[] = [];
    for (let index = 0; index < ambiguous.length; index++) {
        const row = ambiguous[index], filename = `${base}-ambiguity-${index + 1}.png`;
        try { await files.writeBinaryFile(`${stem}-ambiguity-${index + 1}.png`, encode(row.ambiguity!)); }
        catch { errors.push(filename); }
        entries.push([row.name, JSON.stringify(row.ambiguity!.candidates), filename]);
    }
    await files.writeFile(report, entries.map(row => row.map(escape).join(',')).join('\r\n') + '\r\n');
    if (errors.length) throw new Error(`Ambiguity report saved: ${report}. Images could not be saved: ${errors.join(', ')}`);
    return report;
}
const downloadCsv: Download = async (_name, csv) => {
    const separator = typeof NL_OS !== 'undefined' && NL_OS === 'Darwin' ? '/' : '\\';
    const directory = (await Neutralino.os.getPath('downloads')).replace(/[\\/]/g, separator).replace(/[\\/]+$/, '');
    if (!directory) throw new Error('The Downloads folder is unavailable');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const path = `${directory}${separator}skill-extraction-${stamp}-${crypto.randomUUID().slice(0, 8)}.csv`;
    await Neutralino.filesystem.writeFile(path, csv);
    return path;
};

/** State survives layout rerenders; the mounted DOM may be replaced at any time. */
export class SkillScannerUi {
    private backend?: SkillScannerBackend;
    private container?: HTMLElement;
    private abort?: AbortController;
    private calibration = '';
    private restoreGeneration = 0;
    private busy = false;
    private rows: SkillScanRow[] = [];
    private page = 0;
    private status = 'Ready.';
    private scrollTop = 0;
    private saveFailed = false;
    private saving = false;
    private scanOutcome = '';
    private supplementalStatus = '';
    private csvStatus = '';
    private paused = false;
    private resuming = false;
    private elapsedSeconds?: number;
    private scanStep = '';
    private autoStarted = false;
    private readonly rememberScroll = () => { if (this.container) this.scrollTop = this.container.scrollTop; };

    constructor(private readonly download: Download = downloadCsv, private readonly unattended = false) {}

    setBackend(backend?: SkillScannerBackend): void {
        if (this.backend === backend) return;
        this.stop();
        this.backend = backend;
        this.calibration = '';
        this.paint();
        const generation = ++this.restoreGeneration;
        if (backend?.restoreLastDetection) void backend.restoreLastDetection().then(restored => {
            if (restored && this.backend === backend && this.restoreGeneration === generation && !this.busy) {
                this.calibration = 'Saved detection';
                this.status = 'Saved detection ready. It will be checked before scanning.';
                this.paint();
            }
        }).catch(() => {});
    }

    mount(container: HTMLElement): void {
        if (this.container !== container) {
            if (this.container) {
                if (this.container.isConnected) this.scrollTop = this.container.scrollTop;
                this.container.removeEventListener('scroll', this.rememberScroll);
            }
            this.container = container;
            container.addEventListener('scroll', this.rememberScroll);
            this.paint();
            container.scrollTop = this.scrollTop;
            if (this.unattended && this.backend?.autoCalibrate && !this.autoStarted) {
                this.autoStarted = true;
                void this.autoCalibrate();
            }
        } else this.paint();
    }

    stop(): void {
        if (this.abort) {
            this.abort.abort();
            this.paused = false; this.resuming = false;
            this.status = 'Stopping…';
            this.paint();
        }
    }

    dispose(): void {
        this.stop();
        this.autoStarted = false;
        this.backend?.dispose?.();
        this.backend = undefined;
        this.restoreGeneration++;
        this.calibration = '';
        this.paint();
    }

    private async autoCalibrate(): Promise<void> {
        const backend = this.backend;
        if (!backend?.autoCalibrate || this.busy) return;
        if (backend.usesLayoutWorkflow?.()) {
            this.calibration = 'Layout workflow';
            await this.start();
            return;
        }
        this.restoreGeneration++;
        const controller = new AbortController();
        this.abort = controller;
        this.busy = true; this.calibration = '';
        this.supplementalStatus = ''; this.csvStatus = '';
        this.status = 'Detecting the game window. Overlays will hide briefly.';
        this.paint();
        const started = Date.now();
        let stage = 'Connecting to relay';
        const update = () => { if (!controller.signal.aborted && this.abort === controller) { this.status = `${stage}... ${Math.floor((Date.now() - started) / 1000)}s`; this.paint(); } };
        const timer = setInterval(update, 1000);
        let detected = false;
        try {
            const preview = await backend.autoCalibrate(controller.signal, value => { stage = value; update(); });
            if (backend !== this.backend) return;
            controller.signal.throwIfAborted();
            this.calibration = 'Automatic calibration';
            detected = true;
            this.status = `Detection complete. Ready to start scanning.${preview.diagnostic ? ` ${preview.diagnostic}` : ''}`;
        } catch (error) {
            if (backend === this.backend) {
                this.status = controller.signal.aborted ? 'Calibration stopped.' : 'Automatic detection failed. See diagnostics for details.';
                const detail = error instanceof Error ? error.message : String(error);
                const diagnostic = detail.match(/Diagnostic saved at ([^\r\n]+)/i);
                if (diagnostic) this.supplementalStatus = diagnosticNotice(diagnostic[1]);
                if (backend.restoreLastDetection) {
                    const restored = await backend.restoreLastDetection().catch(() => false);
                    if (restored && backend === this.backend && this.abort === controller) {
                        this.calibration = 'Saved detection';
                        this.status = 'Detection failed. Last successful detection remains available.';
                    }
                }
            }
        } finally {
            clearInterval(timer);
            if (this.abort === controller) this.abort = undefined;
            this.busy = false; this.paint();
        }
        if (detected && this.unattended && backend === this.backend && !controller.signal.aborted) await this.start();
    }

    private async start(): Promise<void> {
        const backend = this.backend;
        if (!backend || !this.calibration || this.busy) return;
        const controller = new AbortController();
        this.abort = controller; this.busy = true; this.rows = []; this.page = 0; this.saveFailed = false; this.scanOutcome = ''; this.supplementalStatus = ''; this.csvStatus = ''; this.paused = false; this.resuming = false;
        const started = Date.now();
        this.elapsedSeconds = 0; this.scanStep = '';
        const updateElapsed = () => { this.elapsedSeconds = Math.floor((Date.now() - started) / 1000); this.paint(); };
        const timer = setInterval(updateElapsed, 1000);
        this.status = 'Starting scan…'; this.paint();
        let scanDiagnostic = '', completed = false;
        try {
            await backend.scan(controller.signal, row => {
                if (this.abort === controller) {
                    this.rows.push(row);
                    if (!this.paused && !this.resuming) this.status = `Scanning page ${this.page} — ${this.rows.length} skills recorded.`;
                    this.paint();
                }
            }, page => {
                if (!controller.signal.aborted) { this.page = page; if (!this.paused && !this.resuming) this.status = `Scanning page ${page} — ${this.rows.length} skills recorded.`; this.paint(); }
            }, message => { scanDiagnostic = message; }, state => {
                if (controller.signal.aborted || this.abort !== controller) return;
                this.paused = state === 'paused'; this.resuming = state === 'resuming';
                this.status = state === 'paused' ? 'Scan paused. Check the game and continue when ready.' : state === 'resuming' ? 'Checking the game before continuing…' : `Scanning page ${this.page} — ${this.rows.length} skills recorded.`;
                this.paint();
            }, step => { if (!controller.signal.aborted && this.abort === controller) { this.scanStep = step; this.paint(); } });
            completed = !controller.signal.aborted;
            this.status = completed ? 'Scan complete.' : `Scan stopped.${this.rows.length ? ' Partial results are available.' : ''}`;
        } catch (error) {
            this.status = controller.signal.aborted ? 'Scan stopped.' : scanError(error);
            if (!controller.signal.aborted && error instanceof Error && /saved detection verification failed/i.test(error.message)) this.calibration = '';
        } finally {
            clearInterval(timer); updateElapsed(); this.paused = false; this.resuming = false; this.scanStep = '';
            if (this.abort === controller) this.abort = undefined;
            this.scanOutcome = this.status;
            if (scanDiagnostic) this.supplementalStatus = diagnosticNotice(scanDiagnostic);
            if (completed || this.rows.length > 0) await this.exportResults();
            this.busy = false; this.paint();
        }
    }

    private async resume(): Promise<void> {
        const backend = this.backend;
        if (!this.paused || this.resuming || !backend?.resume || !this.abort || this.abort.signal.aborted) return;
        this.resuming = true; this.status = 'Checking the game before continuing…'; this.paint();
        try { await backend.resume(); }
        catch { if (this.abort && !this.abort.signal.aborted) { this.resuming = false; this.status = 'Could not continue. See diagnostics for details.'; this.paint(); } }
    }

    private async exportResults(): Promise<void> {
        if (this.saving) return;
        this.saving = true;
        const priorStatus = this.scanOutcome || this.status;
        try {
            const path = await this.download('skill-extraction.csv', skillScanCsv(this.rows));
            this.saveFailed = false;
            const saved = `CSV saved${typeof path === 'string' && path ? `: ${path}` : '.'}`;
            if (/^(Scan stopped|Scan failed)/.test(priorStatus)) { this.status = priorStatus; this.csvStatus = saved; }
            else this.status = `${priorStatus} ${saved}`;
            if (this.rows.some(row => row.ambiguity)) {
                try {
                    if (typeof path !== 'string' || !path) throw new Error('CSV path unavailable');
                    const report = await saveSkillAmbiguities(path, this.rows, Neutralino.filesystem);
                    this.supplementalStatus += `${this.supplementalStatus ? '\n' : ''}Ambiguity report saved: ${report}`;
                } catch (error) {
                    this.supplementalStatus += `${this.supplementalStatus ? '\n' : ''}Ambiguity files could not all be saved: ${error instanceof Error ? error.message : String(error)}`;
                }
            }
        } catch (error) {
            this.saveFailed = true;
            this.status = 'CSV could not be saved. Use Retry save.';
        } finally {
            this.saving = false;
        }
        this.paint();
    }

    private paint(): void {
        const root = this.container;
        if (!root) return;
        const scrollTop = root.scrollTop;
        const doc = root.ownerDocument;
        root.replaceChildren();
        const details = doc.createElement('div');
        const status = doc.createElement('p'); status.setAttribute('role', 'status');
        status.textContent = this.backend ? this.status : 'Skill scanning is unavailable on this client.'; details.append(status);
        if (this.supplementalStatus) { const info = doc.createElement('p'); info.dataset.skillDiagnostic = ''; info.textContent = this.supplementalStatus; details.append(info); }
        if (this.csvStatus) { const info = doc.createElement('p'); info.dataset.skillCsv = ''; info.textContent = this.csvStatus; details.append(info); }
        if (this.scanStep) { const step = doc.createElement('p'); step.dataset.scanStep = ''; step.textContent = `Step: ${this.scanStep}`; details.append(step); }
        if (this.elapsedSeconds !== undefined) {
            const elapsed = doc.createElement('p'); elapsed.dataset.scanElapsed = '';
            elapsed.textContent = `Elapsed: ${Math.floor(this.elapsedSeconds / 60)}:${String(this.elapsedSeconds % 60).padStart(2, '0')}`;
            details.append(elapsed);
        }
        const button = (label: string, disabled: boolean, action: () => void) => {
            const element = doc.createElement('button'); element.type = 'button'; element.textContent = label; element.disabled = disabled;
            element.addEventListener('click', action); details.append(element);
        };
        if (this.backend?.usesLayoutWorkflow?.()) button('Detect and scan', this.busy, () => { void this.autoCalibrate(); });
        else {
            button('Detect automatically', !this.backend?.autoCalibrate || this.busy, () => { void this.autoCalibrate(); });
            button('Start scan', !this.backend || !this.calibration || this.busy, () => { void this.start(); });
        }
        if (this.paused && this.backend?.resume) button('Continue', this.resuming, () => { void this.resume(); });
        if (this.abort) button('Stop', false, () => this.stop());
        if (this.saveFailed) button('Retry save', this.busy || this.saving, () => { void this.exportResults(); });
        root.append(details);
        root.scrollTop = scrollTop;
    }
}
