import { expect, it, jest } from 'bun:test';
import { SkillScannerUi, type SkillScannerBackend } from './skillScannerUi';
import { saveSkillAmbiguities } from './skillScannerUi';

it('saves each ambiguous capture and a separate report with its OCR candidates', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const writes: Array<{ path: string; value: string | ArrayBuffer }> = [];
    const rows = [{ name: 'Alertness', points: '3450', maximum: '', page: 5, ambiguity: { candidates: ['441', '', '4141', '741'], rgb: 'YWJj', width: 1, height: 1 } }];
    const files = { writeFile: async (path: string, value: string) => { writes.push({ path, value }); }, writeBinaryFile: async (path: string, value: ArrayBuffer) => { writes.push({ path, value }); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await saveSkillAmbiguities('/Downloads/scan.csv', rows, files, () => new Uint8Array([1, 2]).buffer);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe('/Downloads/scan-ambiguities.csv');
    expect(writes[0].path).toBe('/Downloads/scan-ambiguity-1.png');
    expect(writes[1].value).toContain('Alertness');
    expect(writes[1].value).toContain('4141');
    expect(writes[1].value).toContain('scan-ambiguity-1.png');
});

it('saves the ambiguity report and identifies a capture that could not be saved', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let report = '';
    const rows = [{ name: 'Alertness', points: '3450', maximum: '', page: 5, ambiguity: { candidates: ['441', '741'], rgb: '', width: 1, height: 1 } }];
    const files = { writeFile: async (_path: string, value: string) => { report = value; }, writeBinaryFile: async () => { throw new Error('disk full'); } };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = saveSkillAmbiguities('/Downloads/scan.csv', rows, files, () => new ArrayBuffer(0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('Images could not be saved: scan-ambiguity-1.png');
    expect(report).toContain('Alertness');
    expect(report).toContain('scan-ambiguity-1.png');
});

it('shows a short error without exposing diagnostic coordinates', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const detail = 'Could not safely check for an open extraction panel: could not uniquely identify extraction panel borders (31 candidates: [{-1259 -284 -877 -6}])';
    const ui = new SkillScannerUi();
    ui.setBackend({calibrate:async()=>'',autoCalibrate:async()=>({image:'',width:1,height:1,regions:[]}),usesLayoutWorkflow:()=>true,scan:async()=>{throw new Error(detail);}});
    ui.mount(document.getElementById('root'));
    // ============================================================================
    // ACT
    // ============================================================================
    ([...document.querySelectorAll('button')].find((b:any)=>b.textContent==='Detect and scan') as HTMLButtonElement).click();
    await new Promise(resolve=>setTimeout(resolve,0));
    const status=document.querySelector('[role=status]')!.textContent!.trim();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(status.split(/\s+/).length).toBeLessThanOrEqual(10);
    expect(status).not.toContain('-1259');
    expect(status.toLowerCase()).toContain('panel');
});

it('displays diagnostic and partial CSV locations separately', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const ui = new SkillScannerUi(async () => '/Downloads/partial.csv');
    ui.setBackend({calibrate:async()=>'',autoCalibrate:async()=>({image:'',width:1,height:1,regions:[]}),usesLayoutWorkflow:()=>true,scan:async(_signal,onRow,_page,onDiagnostic)=>{onRow({name:'Aim',points:'12',maximum:'3',page:1});onDiagnostic?.('Scan diagnostic saved at /diagnostics');throw new Error('scroll failed');}});
    ui.mount(document.getElementById('root'));
    // ============================================================================
    // ACT
    // ============================================================================
    ([...document.querySelectorAll('button')].find((b:any)=>b.textContent==='Detect and scan') as HTMLButtonElement).click();
    await new Promise(resolve=>setTimeout(resolve,0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(document.querySelector('[role=status]')!.textContent).toBe('Scan failed: scroll failed. See diagnostics for details.');
    expect(document.querySelector('[data-skill-diagnostic]')!.textContent).toBe('Diagnostics saved: /diagnostics');
    expect(document.querySelector('[data-skill-csv]')!.textContent).toBe('CSV saved: /Downloads/partial.csv');
});

it('enables scanning when a saved detection is restored', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const ui = new SkillScannerUi();
    ui.setBackend({ calibrate: async () => '', restoreLastDetection: async () => true, scan: async () => {} });
    ui.mount(document.getElementById('root'));
    // ============================================================================
    // ACT
    // ============================================================================
    await Promise.resolve(); await Promise.resolve();
    const button = [...document.querySelectorAll('button')].find((b: any) => b.textContent === 'Start scan') as any;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(button.disabled).toBe(false);
});

it('requires a new detection after startup verification fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const ui = new SkillScannerUi(async () => 'saved.csv');
    ui.setBackend({ calibrate: async () => '', restoreLastDetection: async () => true, scan: async () => { throw new Error('Saved detection verification failed: window changed; detect again'); } });
    ui.mount(document.getElementById('root'));
    await Promise.resolve(); await Promise.resolve();
    const button = () => [...document.querySelectorAll('button')].find((b: any) => b.textContent === 'Start scan') as any;
    // ============================================================================
    // ACT
    // ============================================================================
    button().click();
    await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(button().disabled).toBe(true);
    expect(document.querySelector('[role=status]').textContent).toContain('detect again');
});

it('retains the last saved detection when a new detection fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const ui = new SkillScannerUi();
    ui.setBackend({ calibrate: async () => '', restoreLastDetection: async () => true, autoCalibrate: async () => { throw new Error('Detection failed'); }, scan: async () => {} });
    ui.mount(document.getElementById('root'));
    await Promise.resolve(); await Promise.resolve();
    const button = (label: string) => [...document.querySelectorAll('button')].find((b: any) => b.textContent === label) as any;
    // ============================================================================
    // ACT
    // ============================================================================
    button('Detect automatically').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(button('Start scan').disabled).toBe(false);
    expect(document.querySelector('[role=status]').textContent).toContain('Last successful detection');
});

it('keeps scanning unavailable without a platform backend', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const ui = new SkillScannerUi();
    // ============================================================================
    // ACT
    // ============================================================================
    ui.mount(document.getElementById('root'));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(document.querySelector('[role=status]').textContent).toContain('unavailable');
    expect([...document.querySelectorAll('button')].find((b: any) => b.textContent === 'Start scan').disabled).toBe(true);
});

it('automatically scans only after successful unattended detection', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const steps: string[] = [];
    const ui = new SkillScannerUi(() => { steps.push('save'); }, true);
    ui.setBackend({ calibrate: async () => '', autoCalibrate: async () => { steps.push('detect'); return { image: '', width: 1, height: 1, regions: [] }; }, scan: async () => { steps.push('scan'); } });
    // ============================================================================
    // ACT
    // ============================================================================
    ui.mount(document.getElementById('root'));
    await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(steps).toEqual(['detect', 'scan', 'save']);
    ui.dispose();
});

it('does not scan when unattended detection fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    let scanned = false;
    const ui = new SkillScannerUi(() => {}, true);
    ui.setBackend({ calibrate: async () => '', autoCalibrate: async () => { throw new Error('failed'); }, scan: async () => { scanned = true; } });
    // ============================================================================
    // ACT
    // ============================================================================
    ui.mount(document.getElementById('root'));
    await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(scanned).toBe(false);
    expect(document.querySelector('[role=status]').textContent).toContain('detection failed');
    ui.dispose();
});

it('shows controls directly and automatically exports completed scan results', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const saved: string[] = [];
    const ui = new SkillScannerUi((_name, csv) => { saved.push(csv); return 'Downloads/skills.csv'; });
    ui.setBackend({ calibrate: async () => 'Ready', autoCalibrate: async () => ({ image: '', width: 1, height: 1, regions: [] }), scan: async (_signal, onRow) => { onRow({ name: 'Skill', points: '12', maximum: '3', page: 1 }); } });
    ui.mount(document.getElementById('root'));
    const click = (text: string) => [...document.querySelectorAll('button')].find((button: any) => button.textContent === text).click();
    // ============================================================================
    // ACT
    // ============================================================================
    click('Detect automatically'); await Promise.resolve(); await Promise.resolve();
    click('Start scan'); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(document.querySelector('summary')).toBeNull();
    expect(document.querySelector('table')).toBeNull();
    expect(document.querySelector('[data-skill-diagnostic]')).toBeNull();
    expect([...document.querySelectorAll('button')].some((button: any) => button.textContent === 'Export CSV')).toBe(false);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toContain('"Skill","12","3"');
    expect(document.querySelector('[role=status]')!.textContent).toContain('Downloads/skills.csv');
});

it('exports partial rows and permits retry when saving fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const attempts: string[] = [];
    const ui = new SkillScannerUi((_name, csv) => { attempts.push(csv); if (attempts.length === 1) throw new Error('disk unavailable'); return 'Downloads/retry.csv'; });
    ui.setBackend({ calibrate: async () => 'Ready', autoCalibrate: async () => ({ image: '', width: 1, height: 1, regions: [] }), scan: async (_signal, onRow) => { onRow({ name: 'Skill', points: '12', maximum: '3', page: 1 }); throw new Error('scan failed'); } });
    ui.mount(document.getElementById('root'));
    const button = (text: string): any => [...document.querySelectorAll('button')].find((b: any) => b.textContent === text);
    button('Detect automatically').click(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ACT
    // ============================================================================
    button('Start scan').click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const failed = document.querySelector('[role=status]')!.textContent!;
    button('Retry save').click(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toContain('"Skill name","Skill points","Maximum extraction"');
    expect(attempts[0]).toContain('"Skill","12","3"');
    expect(failed).toBe('CSV could not be saved. Use Retry save.');
    expect(document.querySelector('[data-skill-csv]')!.textContent).toContain('Downloads/retry.csv');
});

it('does not save or advertise partial results when a scan fails before any rows', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const saved: string[] = [];
    const ui = new SkillScannerUi((_name, csv) => { saved.push(csv); });
    ui.setBackend({ calibrate: async () => 'Ready', autoCalibrate: async () => ({ image: '', width: 1, height: 1, regions: [] }), scan: async () => { throw new Error('scan failed'); } });
    ui.mount(document.getElementById('root'));
    const button = (text: string): any => [...document.querySelectorAll('button')].find((b: any) => b.textContent === text);
    button('Detect automatically').click(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ACT
    // ============================================================================
    button('Start scan').click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved).toHaveLength(0);
    expect(document.querySelector('[role=status]')!.textContent).toContain('Scan failed');
    expect(document.querySelector('[role=status]')!.textContent).not.toContain('Partial results are available');
    expect(button('Retry save')).toBeUndefined();
});

it('does not save an empty partial scan when stopped', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const saved: string[] = [];
    const ui = new SkillScannerUi((_name, csv) => { saved.push(csv); });
    ui.setBackend({ calibrate: async () => 'Ready', autoCalibrate: async () => ({ image: '', width: 1, height: 1, regions: [] }), scan: async signal => { await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true })); } });
    ui.mount(document.getElementById('root'));
    const button = (text: string): any => [...document.querySelectorAll('button')].find((b: any) => b.textContent === text);
    button('Detect automatically').click(); await Promise.resolve(); await Promise.resolve();
    button('Start scan').click();
    // ============================================================================
    // ACT
    // ============================================================================
    button('Stop').click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved).toHaveLength(0);
    expect(document.querySelector('[role=status]')!.textContent).not.toContain('Partial results are available');
});

it('still saves the CSV header for a completed scan with no rows', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const saved: string[] = [];
    const ui = new SkillScannerUi((_name, csv) => { saved.push(csv); });
    ui.setBackend({ calibrate: async () => 'Ready', autoCalibrate: async () => ({ image: '', width: 1, height: 1, regions: [] }), scan: async () => {} });
    ui.mount(document.getElementById('root'));
    const button = (text: string): any => [...document.querySelectorAll('button')].find((b: any) => b.textContent === text);
    button('Detect automatically').click(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ACT
    // ============================================================================
    button('Start scan').click(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saved).toHaveLength(1);
    expect(saved[0]).toContain('"Skill name","Skill points","Maximum extraction"');
});

it('saves completed results to the Windows Downloads folder', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const previous = (globalThis as any).Neutralino;
    const writes: Array<{ path: string; csv: string }> = [];
    (globalThis as any).Neutralino = { os: { getPath: async () => 'C:/Users/Tester/Downloads' }, filesystem: { writeFile: async (path: string, csv: string) => { writes.push({ path, csv }); } } };
    try {
        const ui = new SkillScannerUi();
        ui.setBackend({ calibrate: async () => 'Ready', autoCalibrate: async () => ({ image: '', width: 1, height: 1, regions: [] }), scan: async (_signal, onRow) => { onRow({ name: 'Skill', points: '12', maximum: '3', page: 1 }); } });
        ui.mount(document.getElementById('root'));
        const click = (text: string) => [...document.querySelectorAll('button')].find((button: any) => button.textContent === text).click();
        click('Detect automatically'); await Promise.resolve(); await Promise.resolve();
        // ============================================================================
        // ACT
        // ============================================================================
        click('Start scan'); await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(writes).toHaveLength(1);
        expect(writes[0].path).toStartWith('C:\\Users\\Tester\\Downloads\\skill-extraction-');
        expect(writes[0].path).toEndWith('.csv');
        expect(writes[0].csv).toContain('"Skill","12","3"');
    } finally { (globalThis as any).Neutralino = previous; }
});

it('saves completed results to the Mac Downloads folder', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const previous = (globalThis as any).Neutralino, previousOS = (globalThis as any).NL_OS;
    const writes: string[] = [];
    (globalThis as any).NL_OS = 'Darwin';
    (globalThis as any).Neutralino = { os: { getPath: async () => '/Users/Tester/Downloads' }, filesystem: { writeFile: async (path: string) => { writes.push(path); } } };
    try {
        const ui = new SkillScannerUi();
        ui.setBackend({ calibrate: async () => 'Ready', autoCalibrate: async () => ({ image: '', width: 1, height: 1, regions: [] }), scan: async (_signal, onRow) => { onRow({ name: 'Skill', points: '12', maximum: '3', page: 1 }); } });
        ui.mount(document.getElementById('root'));
        const click = (text: string) => [...document.querySelectorAll('button')].find((button: any) => button.textContent === text).click();
        click('Detect automatically'); await Promise.resolve(); await Promise.resolve();
        // ============================================================================
        // ACT
        // ============================================================================
        click('Start scan'); await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(writes).toHaveLength(1);
        expect(writes[0]).toStartWith('/Users/Tester/Downloads/skill-extraction-');
    } finally { (globalThis as any).Neutralino = previous; (globalThis as any).NL_OS = previousOS; }
});

it('does not display a capture or manual calibration after detection', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const ui = new SkillScannerUi();
    ui.setBackend({ calibrate: async () => 'unused', autoCalibrate: async () => ({ image: 'data:image/png;base64,AA==', width: 1, height: 1, regions: [], diagnostic: 'Diagnostic saved' }), scan: async () => {} });
    ui.mount(document.getElementById('root'));
    // ============================================================================
    // ACT
    // ============================================================================
    [...document.querySelectorAll('button')].find((button: any) => button.textContent === 'Detect automatically').click();
    await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(document.querySelector('img')).toBeNull();
    expect([...document.querySelectorAll('button')].some((button: any) => button.textContent === 'Calibrate')).toBe(false);
    expect(document.querySelector('[role=status]').textContent).toContain('Diagnostic saved');
    expect(document.querySelector('[data-calibration-confirm]')).toBeNull();
    expect([...document.querySelectorAll('button')].find((button: any) => button.textContent === 'Start scan').disabled).toBe(false);
    expect([...document.querySelectorAll('button')].some((button: any) => button.textContent === 'Stop')).toBe(false);
});

it('shows the saved diagnostic location on detection failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const ui = new SkillScannerUi();
    ui.setBackend({ autoCalibrate: async () => { throw new Error('Header not found. Diagnostic saved at C:\\Documents\\diagnostics'); }, calibrate: async () => 'Manual', scan: async () => {} });
    ui.mount(document.getElementById('root'));
    const button = () => [...document.querySelectorAll('button')].find((b: any) => b.textContent === 'Detect automatically');
    // ============================================================================
    // ACT
    // ============================================================================
    button().click(); await Promise.resolve(); await Promise.resolve();
    const message = document.querySelector('[role=status]')!.textContent!;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(document.querySelector('[data-skill-diagnostic]')!.textContent).toContain('Diagnostics saved: C:\\Documents\\diagnostics');
    expect(message.split(/\s+/).length).toBeLessThanOrEqual(10);
});

it('ignores a detection result that arrives after Stop', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    let finish!: (preview: any) => void;
    const ui = new SkillScannerUi();
    ui.setBackend({ autoCalibrate: () => new Promise(resolve => { finish = resolve; }), calibrate: async () => 'Manual', scan: async () => {} });
    ui.mount(document.getElementById('root'));
    const button = (text: string): any => [...document.querySelectorAll('button')].find((b: any) => b.textContent === text);
    // ============================================================================
    // ACT
    // ============================================================================
    button('Detect automatically').click(); button('Stop').click();
    finish({ image: 'data:image/png;base64,AA==', width: 100, height: 100, regions: [] });
    await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(document.querySelector('figure')).toBeNull();
    expect(document.querySelector('[data-calibration-confirm]')).toBeNull();
    expect(button('Start scan').disabled).toBe(true);
    expect(document.querySelector('[role=status]')!.textContent).toBe('Calibration stopped.');
});

it('enables scanning after detection and retains partial results after stop and remount', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div><div id="replacement"></div>').window.document;
    const downloads: string[] = [];
    const backend: SkillScannerBackend = {
        calibrate: async () => 'Window and controls located',
        autoCalibrate: async () => ({ image: '', width: 1, height: 1, regions: [] }),
        scan: async (signal, onRow, onPage) => {
            onPage(1); onRow({ name: 'Skill', points: '1,234.50', maximum: '16', page: 1 });
            await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
            onRow({ name: 'Final skill', points: '22', maximum: '3', page: 1 });
        },
    };
    const ui = new SkillScannerUi((_name, csv) => { downloads.push(csv); });
    ui.setBackend(backend); ui.mount(document.getElementById('root'));
    const click = (text: string) => [...document.querySelectorAll('button')].find((b: any) => b.textContent === text).click();
    // ============================================================================
    // ACT
    // ============================================================================
    click('Detect automatically'); await Promise.resolve(); await Promise.resolve();
    const beforeConfirmation = [...document.querySelectorAll('button')].find((b: any) => b.textContent === 'Start scan').disabled;
    click('Start scan');
    ui.mount(document.getElementById('replacement'));
    const replacement = document.getElementById('replacement');
    [...replacement.querySelectorAll('button')].find((b: any) => b.textContent === 'Stop').click();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeConfirmation).toBe(false);
    expect(replacement.querySelector('table')).toBeNull();
    expect(replacement.querySelector('[role=status]').textContent).toContain('stopped');
    expect(downloads[0]).toContain('"Skill","1,234.50","16"');
    expect(downloads[0]).toContain('"Final skill","22","3"');
});

it('shows the actual automatic detection stage and elapsed time', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    const ui = new SkillScannerUi();
    let finish!: (value: any) => void;
    ui.setBackend({ autoCalibrate: (_signal, progress) => { progress?.('Reading text'); return new Promise(resolve => { finish = resolve; }); }, calibrate: async () => 'Manual', scan: async () => {} });
    ui.mount(document.getElementById('root'));
    // ============================================================================
    // ACT
    // ============================================================================
    ([...document.querySelectorAll('button')].find(button => button.textContent === 'Detect automatically') as HTMLButtonElement).click();
    const status = document.querySelector('[role=status]')?.textContent;
    finish({ image: 'data:image/png;base64,AA==', width: 10, height: 10, regions: [] });
    await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(status).toContain('Reading text'); expect(status).toContain('0s');
});

it('allows detection retry and avoids double punctuation after an identification error', async () => {
    // ==========================================================================
    // ARRANGE
    // ==========================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    let calls = 0;
    const ui = new SkillScannerUi();
    ui.setBackend({ calibrate: async () => '', autoCalibrate: async () => { calls++; if (calls === 1) throw new Error('Could not identify the Skill Scanner window.'); return { image: '', width: 1, height: 1, regions: [] }; }, scan: async () => {} });
    ui.mount(document.getElementById('root'));
    const detect = () => [...document.querySelectorAll('button')].find((b: any) => b.textContent === 'Detect automatically') as HTMLButtonElement;
    // ==========================================================================
    // ACT
    // ==========================================================================
    detect().click(); await new Promise(resolve => setTimeout(resolve, 0));
    const message = document.querySelector('[role=status]')!.textContent!;
    const enabled = !detect().disabled;
    detect().click(); await new Promise(resolve => setTimeout(resolve, 0));
    // ==========================================================================
    // ASSERT
    // ==========================================================================
    expect(enabled).toBe(true); expect(message).not.toContain('..'); expect(calls).toBe(2);
    expect(document.querySelector('[role=status]')!.textContent).toContain('Detection complete');
});

it('shows elapsed time and continues a paused scan without losing rows', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    let complete!: () => void, state!: (value: 'running' | 'paused' | 'resuming') => void, resumes = 0;
    const exports: string[] = [];
    const backend: SkillScannerBackend = {
        calibrate: async () => '', autoCalibrate: async () => ({ image: '', width: 1, height: 1, regions: [] }),
        scan: async (_signal, onRow, onPage, _diagnostic, onState, onStep) => {
            onPage(1); onRow({ name: 'Aim', points: '1', maximum: '2', page: 1 }); onStep?.('Reading maximum value'); state = onState!; state('paused');
            await new Promise<void>(resolve => { complete = resolve; });
        },
        resume: async () => { resumes++; state('resuming'); state('running'); },
    };
    const ui = new SkillScannerUi((_name, csv) => { exports.push(csv); return 'saved.csv'; });
    ui.setBackend(backend); ui.mount(document.getElementById('root'));
    const button = (label: string) => [...document.querySelectorAll('button')].find((item: any) => item.textContent === label) as any;
    button('Detect automatically').click(); await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ACT
    // ============================================================================
    button('Start scan').click();
    const paused = document.querySelector('[role=status]').textContent;
    const step = document.querySelector('[data-scan-step]').textContent;
    const hasStop = !!button('Stop'); button('Continue').click(); await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 1100));
    const ticking = document.querySelector('[data-scan-elapsed]').textContent;
    complete(); await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(paused).toContain('paused'); expect(hasStop).toBe(true); expect(resumes).toBe(1);
    expect(step).toBe('Step: Reading maximum value'); expect(document.querySelector('[data-scan-step]')).toBeNull();
    expect(ticking).toMatch(/^Elapsed: [0-9]+:[0-9]{2}$/);
    expect(ticking).not.toBe('Elapsed: 0:00');
    expect(document.querySelector('[data-scan-elapsed]').textContent).toBe(ticking);
    expect(exports).toHaveLength(1); expect(exports[0]).toContain('"Aim","1","2"');
    expect(button('Continue')).toBeUndefined();
});

it('starts the layout-controlled workflow and saves its results', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    let scanned = 0, saved = '';
    const ui = new SkillScannerUi(async (_name, csv) => { saved = csv; return 'saved.csv'; });
    const backend: SkillScannerBackend = {
        calibrate: async () => '', autoCalibrate: async () => { throw new Error('legacy detection must not run'); },
        usesLayoutWorkflow: () => true,
        scan: async (_signal, onRow, onPage) => { scanned++; onPage(1); onRow({ name: 'Aim', points: '12', maximum: '3', page: 1 }); },
    };
    ui.setBackend(backend);
    // ============================================================================
    // ACT
    // ============================================================================
    ui.mount(document.getElementById('root'));
    expect(scanned).toBe(0);
    const start = Array.from(document.querySelectorAll('button')).find((button: any) => button.textContent === 'Detect and scan') as any;
    start.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(scanned).toBe(1);
    expect(saved).toContain('"Aim","12","3"');
    expect(document.querySelector('[role=status]').textContent).toContain('saved.csv');
});

it('starts the layout-controlled workflow without a click in unattended mode', async () => {
    // ARRANGE
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    let scans = 0;
    const ui = new SkillScannerUi(() => {}, true);
    ui.setBackend({ calibrate: async () => '', autoCalibrate: async () => { throw new Error('legacy detection'); }, usesLayoutWorkflow: () => true, scan: async () => { scans++; } });
    // ACT
    ui.mount(document.getElementById('root'));
    await new Promise(resolve => setTimeout(resolve, 0));
    // ASSERT
    expect(scans).toBe(1);
});

it('does not impose a one-minute scan limit', async () => {
    // ARRANGE
    const { JSDOM } = require('../../chrome-extension/node_modules/jsdom');
    const document = new JSDOM('<div id="root"></div>').window.document;
    let limitInstalled = false, aborted = false;
    const original = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: (...args: any[]) => void, ms?: number, ...args: any[]) => {
        if (ms === 60000) { limitInstalled = true; return 0 as any; }
        return original(fn, ms, ...args);
    }) as typeof setTimeout;
    try {
        const ui = new SkillScannerUi(() => 'saved.csv');
        ui.setBackend({ calibrate: async () => '', autoCalibrate: async () => { throw new Error('unexpected'); }, usesLayoutWorkflow: () => true,
            scan: signal => new Promise<void>((_resolve, reject) => { signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); }, { once: true }); }) });
        ui.mount(document.getElementById('root'));
        // ACT
        (Array.from(document.querySelectorAll('button')).find((button: any) => button.textContent === 'Detect and scan') as any).click();
        // ASSERT
        expect(limitInstalled).toBe(false);
        expect(aborted).toBe(false);
        ui.stop();
        await new Promise(resolve => original(resolve, 0));
    } finally { globalThis.setTimeout = original; }
});
