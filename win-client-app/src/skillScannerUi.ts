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

function sentence(value: unknown): string {
    const text = (value instanceof Error ? value.message : String(value)).trim();
    return /[.!?]$/.test(text) ? text : `${text}.`;
}

type Download = (name: string, csv: string) => Promise<string | void> | string | void;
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
                this.status = controller.signal.aborted ? 'Calibration stopped.' : `Automatic detection failed during ${stage.toLowerCase()}: ${sentence(error)} Try detection again.`;
                if (backend.restoreLastDetection) {
                    const restored = await backend.restoreLastDetection().catch(() => false);
                    if (restored && backend === this.backend && this.abort === controller) {
                        this.calibration = 'Saved detection';
                        this.status += ' Last successful detection is still available.';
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
        this.abort = controller; this.busy = true; this.rows = []; this.page = 0; this.saveFailed = false; this.scanOutcome = ''; this.paused = false; this.resuming = false;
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
                    if (!this.paused && !this.resuming) this.status = `Scanning page ${this.page} of 7 — ${this.rows.length} skills recorded.`;
                    this.paint();
                }
            }, page => {
                if (!controller.signal.aborted) { this.page = page; if (!this.paused && !this.resuming) this.status = `Scanning page ${page} of 7 — ${this.rows.length} skills recorded.`; this.paint(); }
            }, message => { scanDiagnostic = message; }, state => {
                if (controller.signal.aborted || this.abort !== controller) return;
                this.paused = state === 'paused'; this.resuming = state === 'resuming';
                this.status = state === 'paused' ? 'Scan paused because the pointer moved. Continue when ready.' : state === 'resuming' ? 'Checking the game before continuing…' : `Scanning page ${this.page} of 7 — ${this.rows.length} skills recorded.`;
                this.paint();
            }, step => { if (!controller.signal.aborted && this.abort === controller) { this.scanStep = step; this.paint(); } });
            completed = !controller.signal.aborted;
            this.status = completed ? 'Scan complete.' : `Scan stopped.${this.rows.length ? ' Partial results are available.' : ''}`;
        } catch (error) {
            this.status = `${controller.signal.aborted ? 'Scan stopped.' : `Scan stopped: ${sentence(error)}`}${this.rows.length ? ' Partial results are available.' : ''}`;
            if (!controller.signal.aborted && error instanceof Error && /saved detection verification failed/i.test(error.message)) this.calibration = '';
        } finally {
            clearInterval(timer); updateElapsed(); this.paused = false; this.resuming = false; this.scanStep = '';
            if (this.abort === controller) this.abort = undefined;
            this.scanOutcome = `${this.status}${scanDiagnostic ? ` ${scanDiagnostic}` : ''}`;
            if (completed || this.rows.length > 0) await this.exportResults();
            this.busy = false; this.paint();
        }
    }

    private async resume(): Promise<void> {
        const backend = this.backend;
        if (!this.paused || this.resuming || !backend?.resume || !this.abort || this.abort.signal.aborted) return;
        this.resuming = true; this.status = 'Checking the game before continuing…'; this.paint();
        try { await backend.resume(); }
        catch (error) { if (this.abort && !this.abort.signal.aborted) { this.resuming = false; this.status = `Could not continue: ${sentence(error)}`; this.paint(); } }
    }

    private async exportResults(): Promise<void> {
        if (this.saving) return;
        this.saving = true;
        const priorStatus = this.scanOutcome || this.status;
        try {
            const path = await this.download('skill-extraction.csv', skillScanCsv(this.rows));
            this.saveFailed = false;
            this.status = `${priorStatus} CSV saved${typeof path === 'string' && path ? `: ${path}` : '.'}`;
        } catch (error) {
            this.saveFailed = true;
            this.status = `${priorStatus} CSV could not be saved: ${error instanceof Error ? error.message : String(error)}. Use Retry save to try again.`;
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
