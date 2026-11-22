import { DEFAULT_SKILL_SCANNER_WORKFLOW, SKILL_READ_VIEW_WORKFLOW } from './skillScan';
import { executeLayoutJavaScript } from '../../chrome-extension/src/background/client/formulaJavaScript';
import { expect, it } from 'bun:test';
import { WindowsSkillScannerBackend, withScannerPrimitives, runWindowsSkillWorkflow, saveScannerPreflightFailure, waitForScannerOverlayId } from './skillScannerBackend';
import type { SkillScannerChannel } from './skillScannerChannel';
import type { SkillScanRow } from './skillScan';

const regionLabels = ['Grid', 'Skill name', 'Points', 'Page indicator', 'Scrollbar', 'Scroll point', 'Next page', 'Extract button', 'Panel title', 'Increment arrow', 'Maximum value', 'Confirm protected area'];

it('persists and restores the last successful detection', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let saved = '';
    const persistence = { loadCalibration: async () => saved, saveCalibration: async (value: string) => { saved = value; } };
    const calibration = { input: { window: { id: 12 } }, verification: [{ name: 'skill header' }, { name: 'points header' }, { name: 'page control' }, { name: 'extraction panel' }] };
    const preview = { image: 'data:image/png;base64,AA==', width: 100, height: 100, regions: regionLabels.map(label => ({ label, left: 1, top: 1, right: 5, bottom: 5 })) };
    const channel = { open: async () => {}, request: async () => ({ calibration, preview }), close: () => {} } as unknown as SkillScannerChannel;
    const first = new WindowsSkillScannerBackend(() => channel, undefined, () => 'overlay-test', persistence);
    // ============================================================================
    // ACT
    // ============================================================================
    await first.autoCalibrate(new AbortController().signal);
    first.dispose();
    const second = new WindowsSkillScannerBackend(() => channel, undefined, () => 'overlay-test', persistence);
    const restored = await second.restoreLastDetection();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(restored).toBe(true);
    expect((second as any).calibration).toEqual(calibration);
});

it('reconnects a restored detection and sends the scanner identity for verification', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const calibration = { input: { window: { id: 12 } }, verification: [{}, {}, {}, {}] };
    let opened = false, startPayload: any;
    const channel = { open: async () => { opened = true; }, request: async (action: string, payload: any) => {
        if (action === 'start') { startPayload = payload; return { scanId: 'scan-1' }; }
        return { state: 'completed', page: 7, rows: [] };
    }, close: () => {} } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, () => 'scan-1', () => 'overlay-restored', { loadCalibration: async () => JSON.stringify(calibration) });
    await backend.restoreLastDetection();
    // ============================================================================
    // ACT
    // ============================================================================
    await backend.scan(new AbortController().signal, () => {}, () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(opened).toBe(true);
    expect(startPayload.overlayId).toBe('overlay-restored');
    expect(startPayload.calibration).toEqual(calibration);
});

it('clears a saved detection when startup verification fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let saved = 'old';
    const channel = { request: async (action: string) => action === 'start' ? { scanId: 'scan-1' } : { state: 'stopped', page: 0, rows: [], error: 'Saved detection verification failed: window moved; detect again' }, close: () => {} } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, () => 'scan-1', () => 'overlay-test', { saveCalibration: async value => { saved = value; } });
    (backend as any).channel = channel; (backend as any).calibration = {};
    // ============================================================================
    // ACT
    // ============================================================================
    const result = backend.scan(new AbortController().signal, () => {}, () => {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('verification failed');
    expect(saved).toBe('');
    expect((backend as any).calibration).toBeUndefined();
});

it('saves the connection category when the overlay identity times out', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const saved: unknown[] = [];
    const channel = { close: () => {} } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, undefined, () => undefined, {
        waitMs: 1, intervalMs: 1,
        connectionDiagnostic: () => ({ step: 'credentials', failure: 'credentials-unavailable' }),
        saveFailure: async (...args) => { saved.push(args); return 'Diagnostic saved'; },
    });
    // ============================================================================
    // ACT
    // ============================================================================
    const result = backend.autoCalibrate(new AbortController().signal);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('credentials-unavailable');
    expect(saved).toEqual([['overlay-identity', 'overlay-not-connected', { step: 'credentials', failure: 'credentials-unavailable' }]]);
});

it('accepts a complete authenticated detection response and retains its calibration', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    const calibration = { input: { window: { id: 12 } } };
    const preview = { image: 'data:image/png;base64,AA==', width: 100, height: 100, regions: [...regionLabels, 'Panel close'].map(label => ({ label, left: 1, top: 1, right: 5, bottom: 5 })) };
    const channel = { open: async () => {}, request: async (action: string, payload: any) => { actions.push(`${action}:${payload.delayMs}:${payload.overlayId}`); return { calibration, preview }; }, close: () => {} } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, undefined, () => "overlay-test", { saveCalibration: async () => {} });
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await backend.autoCalibrate(new AbortController().signal);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(actions).toEqual(['auto-calibrate:5000:overlay-test']);
    expect(result).toEqual(preview);
    expect((backend as any).calibration).toEqual(calibration);
});

it('rejects an incomplete detection and closes the channel', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let closed = false;
    const channel = { open: async () => {}, request: async () => ({ calibration: { input: { window: { id: 12 } } }, preview: { image: 'data:image/png;base64,AA==', width: 100, height: 100, regions: [] } }), close: () => { closed = true; } } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, undefined, () => "overlay-test");
    // ============================================================================
    // ACT
    // ============================================================================
    const result = backend.autoCalibrate(new AbortController().signal);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('incomplete or invalid');
    expect(closed).toBe(true);
    expect((backend as any).calibration).toBeUndefined();
});

it('publishes the final result snapshot and page from the authenticated channel', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const requests: string[] = [], rows: unknown[] = [], pages: number[] = [];
    let startDelay: unknown;
    const channel = { request: async (action: string, payload: any) => {
        requests.push(action);
        if (action === 'start') startDelay = payload.delayMs;
        return action === 'start' ? { scanId: 'scan-1' } : { state: 'completed', page: 7, rows: [{ name: 'Skill', points: '1,234.50', maximum: '16', page: 7 }] };
    }, close: () => {} } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, () => 'scan-1');
    (backend as any).channel = channel; (backend as any).calibration = {};
    // ============================================================================
    // ACT
    // ============================================================================
    await backend.scan(new AbortController().signal, row => rows.push(row), page => pages.push(page));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(requests).toEqual(['start', 'status']);
    expect(startDelay).toBe(0);
    expect(pages).toEqual([7]);
    expect(rows).toEqual([{ name: 'Skill', points: '1,234.50', maximum: '16', page: 7 }]);
});

it('cancels and preserves the final snapshot when a scan is stopped', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController();
    let closed = false, fail!: (error: Error) => void;
    const rows: unknown[] = [], actions: string[] = [];
    const channel = {
        request: (action: string) => {
            actions.push(action);
            if (action === 'cancel') return Promise.resolve({});
            if (action === 'status') return Promise.resolve({ state: 'stopped', page: 1, rows: [{ name: 'Skill', points: '1', maximum: '2', page: 1 }] });
            return new Promise((_resolve, reject) => { fail = reject; });
        },
        close: () => { closed = true; fail(new Error('closed')); },
    } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, () => 'scan-1');
    (backend as any).channel = channel; (backend as any).calibration = {};
    const scan = backend.scan(controller.signal, row => rows.push(row), () => {});
    // ============================================================================
    // ACT
    // ============================================================================
    controller.abort();
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow();
    expect(actions).toEqual(['start', 'cancel', 'status']);
    expect(rows).toEqual([{ name: 'Skill', points: '1', maximum: '2', page: 1 }]);
    expect(closed).toBe(true);
});

it('reports the saved scan diagnostic when the page indicator cannot be read', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const diagnostics: string[] = [];
    const channel = { request: async (action: string) => action === 'start'
        ? { scanId: 'scan-1' }
        : { state: 'stopped', page: 1, rows: [], error: 'could not read page indicator', diagnostic: 'Scan diagnostic saved at C:\\diagnostics\\skill-scan' }, close: () => {} } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, () => 'scan-1');
    (backend as any).channel = channel; (backend as any).calibration = {};
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = backend.scan(new AbortController().signal, () => {}, () => {}, message => diagnostics.push(message));
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(scan).rejects.toThrow('could not read page indicator');
    expect(diagnostics).toEqual(['Scan diagnostic saved at C:\\diagnostics\\skill-scan']);
});

it('waits for the overlay identity before starting detection', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let reads = 0, selected = '';
    const calibration = { input: { window: { id: 12 } } };
    const preview = { image: 'data:image/png;base64,AA==', width: 100, height: 100, regions: regionLabels.map(label => ({ label, left: 1, top: 1, right: 5, bottom: 5 })) };
    const channel = { open: async () => {}, request: async (_action: string, data: any) => { selected = data.overlayId; return { calibration, preview }; }, close: () => {} } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, undefined, () => ++reads > 1 ? 'overlay-ready' : undefined, { waitMs: 1000, intervalMs: 1, saveCalibration: async () => {} });
    // ============================================================================
    // ACT
    // ============================================================================
    await backend.autoCalibrate(new AbortController().signal);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(selected).toBe('overlay-ready'); expect(reads).toBeGreaterThan(1);
});

it('saves an identity failure and permits a subsequent detection', async () => {
    // ==========================================================================
    // ARRANGE
    // ==========================================================================
    let available = false, closed = 0, saved = 0;
    const calibration = { input: { window: { id: 12 } } };
    const preview = { image: 'data:image/png;base64,AA==', width: 100, height: 100, regions: regionLabels.map(label => ({ label, left: 1, top: 1, right: 5, bottom: 5 })) };
    const makeChannel = () => ({ open: async () => {}, request: async () => ({ calibration, preview }), close: () => { closed++; } } as unknown as SkillScannerChannel);
    const backend = new WindowsSkillScannerBackend(makeChannel, undefined, () => available ? 'overlay-ready' : undefined, { waitMs: 5, intervalMs: 1, saveFailure: async () => { saved++; return 'Diagnostic saved: test'; }, saveCalibration: async () => {} });
    // ==========================================================================
    // ACT
    // ==========================================================================
    const failed = backend.autoCalibrate(new AbortController().signal);
    await expect(failed).rejects.toThrow('Diagnostic saved: test');
    available = true;
    const retried = await backend.autoCalibrate(new AbortController().signal);
    // ==========================================================================
    // ASSERT
    // ==========================================================================
    expect(saved).toBe(1); expect(closed).toBeGreaterThan(0); expect(retried).toEqual(preview);
});


it('saves the pre-request failure locally and reports write failures', async () => {
    // ==========================================================================
    // ARRANGE
    // ==========================================================================
    const previous = (globalThis as any).Neutralino;
    const writes: Array<{ path: string; value: string }> = [];
    (globalThis as any).Neutralino = { os: { getPath: async () => 'C:/Users/Tester/Documents' }, filesystem: { createDirectory: async () => {}, writeFile: async (path: string, value: string) => { writes.push({ path, value }); } } };
    try {
        // ======================================================================
        // ACT
        // ======================================================================
        const saved = await saveScannerPreflightFailure('overlay-identity', 'overlay-not-connected');
        (globalThis as any).Neutralino.filesystem.writeFile = async () => { throw new Error('disk unavailable'); };
        const failed = await saveScannerPreflightFailure('overlay-identity', 'overlay-not-connected');
        // ======================================================================
        // ASSERT
        // ======================================================================
        expect(saved).toContain('client-failure.json'); expect(writes).toHaveLength(1);
        expect(JSON.parse(writes[0].value)).toMatchObject({ stage: 'overlay-identity', reason: 'overlay-not-connected' });
        expect(failed).toContain('could not be saved');
    } finally { (globalThis as any).Neutralino = previous; }
});

it('stops waiting for an overlay identity when detection is cancelled', async () => {
    // ==========================================================================
    // ARRANGE
    // ==========================================================================
    const controller = new AbortController();
    // ==========================================================================
    // ACT
    // ==========================================================================
    const waiting = waitForScannerOverlayId(controller.signal, () => undefined, 10000, 100);
    controller.abort();
    // ==========================================================================
    // ASSERT
    // ==========================================================================
    await expect(waiting).rejects.toBeDefined();
});

it('continues a paused relay scan without starting a new scan or duplicating rows', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [], rows: SkillScanRow[] = [], states: string[] = [], steps: string[] = [];
    let continued = false, notifyPaused!: () => void;
    const paused = new Promise<void>(resolve => { notifyPaused = resolve; });
    const row = { name: 'Aim', points: '1', maximum: '2', page: 1 };
    const channel = { request: async (action: string, data: any) => {
        actions.push(`${action}:${data.scanId}`);
        if (action === 'start') return { scanId: 'scan-1' };
        if (action === 'continue') { continued = true; return { scanId: 'scan-1' }; }
        return { state: continued ? 'completed' : 'paused', stage: 'Reading maximum value', page: 1, rows: [row] };
    }, close: () => {} } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, () => 'scan-1');
    (backend as any).channel = channel; (backend as any).calibration = {};
    // ============================================================================
    // ACT
    // ============================================================================
    const scan = backend.scan(new AbortController().signal, value => rows.push(value), () => {}, undefined, value => { states.push(value); if (value === 'paused') notifyPaused(); }, value => steps.push(value));
    await paused; await backend.resume(); await scan;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(states).toContain('paused'); expect(rows).toEqual([row]);
    expect(steps).toEqual(['Reading maximum value']);
    expect(actions.filter(action => action === 'start:scan-1')).toHaveLength(1);
    expect(actions).toContain('continue:scan-1');
    await expect(backend.resume()).rejects.toThrow('No scan is paused');
});


it('keeps a primitive session open for the workflow and restores overlays on failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    const channel = {
        async open() { actions.push('open'); },
        async request(action: string) { actions.push(action); return action === 'primitive-hide-overlays' ? { window: { id: 1 } } : { image: 'capture' }; },
        close() { actions.push('close'); },
    } as unknown as SkillScannerChannel;
    // ============================================================================
    // ACT
    // ============================================================================
    const run = withScannerPrimitives(channel, 'overlay-1', new AbortController().signal, async (_window, primitives) => {
        await primitives.hideOverlays(null, new AbortController().signal);
        await primitives.capture({ left: 1, top: 1, right: 3, bottom: 3 }, new AbortController().signal);
        throw new Error('workflow failed');
    });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow('workflow failed');
    expect(actions).toEqual(['open', 'primitive-hide-overlays', 'primitive-capture', 'primitive-restore-overlays', 'close']);
});

it('passes full scanner failure details to diagnostics', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const detail='Ambiguous panel borders: [{-1259 -284 -877 -6}, {-878 -288 -431 -2}]';
    let savedOutcome='';
    const channel={open:async()=>{},close:()=>{},request:async(action:string,data:any)=>{if(action==='primitive-hide-overlays')return {window:{id:1}};if(action==='primitive-restore-overlays')savedOutcome=data.outcome;return {};}} as unknown as SkillScannerChannel;
    // ============================================================================
    // ACT
    // ============================================================================
    const run=withScannerPrimitives(channel,'overlay',new AbortController().signal,async(_window,primitives)=>{await primitives.hideOverlays(null,new AbortController().signal);throw new Error(detail);});
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(run).rejects.toThrow(detail);
    expect(savedOutcome).toBe(detail);
});


it('runs a layout workflow through the authenticated primitive session', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [], timings: Array<{ action: string; durationMs?: number; parts?: Record<string, number> }> = [];
    const channel = {
        async open() {},
        async request(action: string) { actions.push(action); return action === 'primitive-hide-overlays' ? { window: { id: 1 } } : { value: 7, timings: { captureMs: 12 } }; },
        close() {},
    } as unknown as SkillScannerChannel;
    const script = `if (!workflowState.step) return { action: 'hideOverlays', state: { step: 1 } }; if (workflowState.step === 1) return { action: 'capture', state: { step: 2 } }; return { done: true, result: workflowResult.value };`;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runWindowsSkillWorkflow(channel, 'overlay-1', script, new AbortController().signal, executeLayoutJavaScript, undefined, undefined, undefined, undefined, undefined, undefined, true, event => timings.push(event));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe(7);
    expect(actions).toEqual(['primitive-hide-overlays', 'primitive-capture', 'primitive-restore-overlays']);
    expect(timings.map(item => [item.action, item.durationMs === undefined])).toEqual([['hideOverlays', true], ['hideOverlays', false], ['capture', true], ['capture', false]]);
    expect(timings[3].parts).toEqual({ captureMs: 12 });
});

it('accepts verified scan pages beyond seven', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const channel = { open: async () => {}, request: async () => ({}), close: () => {} } as unknown as SkillScannerChannel;
    const script = `if (!workflowState.step) return {action:'page',args:8,state:{step:1}}; if (workflowState.step===1) return {action:'record',args:{name:'Aim',points:'10',maximum:'8',page:8},state:{step:2}}; return {done:true,result:true};`;
    const pages: number[] = [], rows: SkillScanRow[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runWindowsSkillWorkflow(channel, 'overlay-1', script, new AbortController().signal, executeLayoutJavaScript, row => rows.push(row), page => pages.push(page));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe(true);
    expect(pages).toEqual([8]);
    expect(rows[0].page).toBe(8);
});

it('reads a captured frame after restoring overlays', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    const channel = { open: async () => {}, close: () => {}, request: async (action: string) => { actions.push(action); if (action === 'primitive-hide-overlays') return {window: {id: 1}}; if (action === 'primitive-capture-frame') return {snapshotId: 1}; if (action === 'primitive-ocr-frame') return {lines: [{text: 'Aim'}]}; return {}; } } as unknown as SkillScannerChannel;
    const source = `if(!workflowState.step)return {action:'hideOverlays',state:{step:1}}; if(workflowState.step===1)return {action:'captureFrame',args:{region:{left:1,top:1,right:10,bottom:10}},state:{step:2}}; if(workflowState.step===2)return {action:'restoreOverlays',state:{step:3,id:workflowResult.snapshotId}}; if(workflowState.step===3)return {action:'componentsFrame',args:{snapshotId:workflowState.id,region:{left:1,top:1,right:10,bottom:10},colorFilter:{minRed:65}},state:{step:4,id:workflowState.id}}; if(workflowState.step===4)return {action:'ocrFrame',args:{snapshotId:workflowState.id,region:{left:1,top:1,right:10,bottom:10}},state:{step:5}}; return {done:true,result:workflowResult.lines[0].text};`;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe('Aim');
    expect(actions).toEqual(['primitive-hide-overlays', 'primitive-capture-frame', 'primitive-restore-overlays', 'primitive-components-frame', 'primitive-ocr-frame']);
});

it('runs queued frame OCR without delaying overlay restoration', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const channel = { open: async () => {}, close: () => {}, request: async (action: string) => { actions.push(action); if (action === 'primitive-hide-overlays') return {window: {id: 1}}; if (action === 'primitive-ocr-frame') { await gate; return {text: '123'}; } if (action === 'primitive-restore-overlays') release?.(); return {}; } } as unknown as SkillScannerChannel;
    const task = `if(!workflowState.step)return {action:'ocr',args:{region:{left:1,top:1,right:5,bottom:5},numeric:true},state:{step:1}}; return {done:true,result:workflowResult.text};`;
    const source = `if(!workflowState.step)return {action:'hideOverlays',state:{step:1}}; if(workflowState.step===1)return {action:'queueFrameWorkflow',args:{snapshotId:1,source:${JSON.stringify(task)},state:{}},state:{step:2}}; if(workflowState.step===2)return {action:'restoreOverlays',state:{step:3,id:workflowResult.taskId}}; if(workflowState.step===3)return {action:'waitFrameWorkflow',args:{taskId:workflowState.id},state:{step:4}}; return {done:true,result:workflowResult};`;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe('123');
    expect(actions).toContain('primitive-ocr-frame');
    expect(actions).toContain('primitive-restore-overlays');
});

it('reads skill names and points from a queued captured frame', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const requests: string[] = [];
    const channel = {open: async () => {}, close: () => {}, request: async (action: string) => {requests.push(action); return action === 'primitive-ocr-frame' ? {text:'92.50'} : {};}} as unknown as SkillScannerChannel;
    const state = {rows:[{nameRegion:{left:0,top:0,right:50,bottom:20},pointsRegion:{left:60,top:0,right:100,bottom:20},position:{x:10,y:10}}], catalog:[{name:'Aim',normalized:'aim'}], batch:[{text:'Aim',bounds:{left:1,top:1,right:20,bottom:15}}], previousPoints:[], seen:[]};
    const source = `if(!workflowState.step)return {action:'queueFrameWorkflow',args:{snapshotId:1,source:${JSON.stringify(SKILL_READ_VIEW_WORKFLOW)},state:${JSON.stringify(state)}},state:{step:1}}; if(workflowState.step===1)return {action:'waitFrameWorkflow',args:{taskId:workflowResult.taskId},state:{step:2}}; return {done:true,result:workflowResult};`;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual([{name:'Aim',points:'92.50',position:{x:10,y:10}}]);
    expect(requests).toEqual(['primitive-ocr-frame']);
});

it('reuses overlapping names when reading the next captured frame', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const requests: string[] = [];
    const channel = {open: async () => {}, close: () => {}, request: async (action: string) => {requests.push(action); return action === 'primitive-ocr-frame' ? {text:'92.50'} : {};}} as unknown as SkillScannerChannel;
    const state = {rows:[{nameRegion:{left:0,top:0,right:50,bottom:20},pointsRegion:{left:60,top:0,right:100,bottom:20},position:{x:10,y:10}}], catalog:[{name:'Aim',normalized:'aim'}], batch:[{text:'Aim',bounds:{left:1,top:1,right:20,bottom:15}}], previousPoints:[], seen:[]};
    const source = `if(!workflowState.step)return {action:'queueFrameWorkflow',args:{snapshotId:1,source:${JSON.stringify(SKILL_READ_VIEW_WORKFLOW)},state:${JSON.stringify(state)}},state:{step:1}}; if(workflowState.step===1)return {action:'queueFrameWorkflow',args:{snapshotId:2,previousTaskId:workflowResult.taskId,source:${JSON.stringify(SKILL_READ_VIEW_WORKFLOW)},state:${JSON.stringify(state)}},state:{step:2}}; if(workflowState.step===2)return {action:'waitFrameWorkflow',args:{taskId:workflowResult.taskId},state:{step:3}}; return {done:true,result:workflowResult};`;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual([{name:'Aim',position:{x:10,y:10}}]);
    expect(requests).toEqual(['primitive-ocr-frame']);
});

it('closes a panel before ending a failed workflow', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    const channel = {
        async open() {},
        async request(action: string) { actions.push(action); return action === 'primitive-hide-overlays' ? { window: { id: 1 } } : action === 'primitive-open-panel' ? { available: true } : {}; },
        close() { actions.push('close'); },
    } as unknown as SkillScannerChannel;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = withScannerPrimitives(channel, 'overlay-1', new AbortController().signal, async (_window, primitives) => {
        await primitives.hideOverlays(null, new AbortController().signal);
        await primitives.openPanel(null, new AbortController().signal);
        throw new Error('workflow failed');
    });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('workflow failed');
    expect(actions).toEqual(['primitive-hide-overlays', 'primitive-open-panel', 'primitive-close-panel', 'primitive-restore-overlays', 'close']);
});

it('rechecks the game after the user continues a pointer interruption', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    let attempts = 0;
    const channel = {
        async open() {},
        async request(action: string) {
            actions.push(action);
            if (action === 'primitive-hide-overlays') return { window: { id: 1 } };
            if (action === 'primitive-scroll' && attempts++ === 0) throw new Error('pointer moved during scan');
            return {};
        },
        close() {},
    } as unknown as SkillScannerChannel;
    // ============================================================================
    // ACT
    // ============================================================================
    await withScannerPrimitives(channel, 'overlay-1', new AbortController().signal, async (_window, primitives) => {
        await primitives.hideOverlays(null, new AbortController().signal);
        await primitives.legacyScroll(null, new AbortController().signal);
    }, () => {}, async () => { actions.push('continue'); }, () => actions.push('resumed'));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(actions).toEqual(['primitive-hide-overlays', 'primitive-scroll', 'continue', 'primitive-rearm', 'resumed', 'primitive-scroll', 'primitive-restore-overlays']);
});


it('runs the seven-page layout workflow through primitive messages', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let page = 1, value = 1, increments = 0;
    const rows: SkillScanRow[] = [], actions: string[] = [];
    const channel = {
        async open() {},
        async request(action: string) {
            actions.push(action);
            switch (action) {
                case 'primitive-hide-overlays': return { window: { id: 1 } };
                case 'primitive-read-rows': return { page, atTop: true, atBottom: true, rows: [{ name: `Skill${page}`, points: '10', page }] };
                case 'primitive-verify-selected': return { matches: true };
                case 'primitive-open-panel': value = 1; return { available: true };
                case 'primitive-find-panel': return { found: true };
                case 'primitive-read-value': return { value: String(value) };
                case 'primitive-increment': increments++; value = 2; return {};
                case 'primitive-next-page': page++; return {};
                default: return {};
            }
        }, close() {},
    } as unknown as SkillScannerChannel;
    // ============================================================================
    // ACT
    // ============================================================================
    const output = await runWindowsSkillWorkflow(channel, 'overlay-1', DEFAULT_SKILL_SCANNER_WORKFLOW, new AbortController().signal, executeLayoutJavaScript, row => rows.push(row), undefined, undefined, undefined, undefined, undefined, false);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(rows).toHaveLength(7);
    expect(rows.map(row => row.page)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(increments).toBe(70);
    expect(actions.filter(action => action === 'primitive-next-page')).toHaveLength(6);
    expect(output).toEqual(rows);
});

it('passes layout-selected pixel and component parameters to the relay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const calls: Array<{ action: string; data: unknown }> = [];
    const channel = {
        async open() {},
        async request(action: string, data: unknown) { calls.push({ action, data }); return action === 'primitive-hide-overlays' ? { window: { id: 1 } } : {}; },
        close() {},
    } as unknown as SkillScannerChannel;
    const region = { left: 1, top: 2, right: 21, bottom: 22 };
    // ============================================================================
    // ACT
    // ============================================================================
    await withScannerPrimitives(channel, 'overlay-1', new AbortController().signal, async (_window, primitives) => {
        await primitives.hideOverlays(null, new AbortController().signal);
        await primitives.sample({ region, stride: 2 }, new AbortController().signal);
        await primitives.components({ region, colorFilter: { minRed: 35, minBlue: 24 } }, new AbortController().signal);
        await primitives.ocr({ region, engine: 'tesseract' }, new AbortController().signal);
        await primitives.edges({ region, axis: 'vertical', threshold: 15, coverage: 90, offset: 2 }, new AbortController().signal);
        await primitives.ocr({ region, engine: 'tesseract', numeric: true, singleCharacter: true }, new AbortController().signal);
        await primitives.ocr({ region, engine: 'rapid', numeric: true, scale: 2 }, new AbortController().signal);
        await primitives.ocr({ region, engine: 'tesseract', numeric: true, scale: 2 }, new AbortController().signal);
    });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calls[1]).toEqual({ action: 'primitive-sample', data: { region, stride: 2 } });
    expect(calls[2]).toEqual({ action: 'primitive-components', data: { region, colorFilter: { minRed: 35, minBlue: 24 } } });
    expect(calls[3]).toEqual({ action: 'primitive-ocr', data: { region, numeric: false, engine: 'tesseract' } });
    expect(calls[4]).toEqual({ action: 'primitive-edges', data: { region, axis: 'vertical', threshold: 15, coverage: 90, offset: 2 } });
    expect(calls[5]).toEqual({ action: 'primitive-ocr', data: { region, numeric: true, engine: 'tesseract', singleCharacter: true } });
    expect(calls[6]).toEqual({ action: 'primitive-ocr', data: { region, numeric: true, engine: 'rapid', scale: 2 } });
    expect(calls[7]).toEqual({ action: 'primitive-ocr', data: { region, numeric: true, engine: 'tesseract', scale: 2 } });
});

it('exposes generic input and explicit overlay visibility to the layout', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    let clickData: unknown;
    const channel = {
        async open() {},
        async request(action: string, data: unknown) { actions.push(action); if (action === 'primitive-click') clickData = data; return action === 'primitive-hide-overlays' ? { window: { id: 1 } } : { ok: true }; },
        close() {},
    } as unknown as SkillScannerChannel;
    const signal = new AbortController().signal;
    const target = { point: { x: 12, y: 12 }, proofRegion: { left: 10, top: 10, right: 15, bottom: 15 }, proof: 'AAAA', forbidden: { left: 80, top: 60, right: 99, bottom: 79 }, safetyRegion: { left: 0, top: 0, right: 100, bottom: 80 }, reference: { left: 0, top: 0, right: 100, bottom: 80 }, anchor: { left: 70, top: 50, right: 80, bottom: 60 } };
    // ============================================================================
    // ACT
    // ============================================================================
    await withScannerPrimitives(channel, 'overlay-1', signal, async (_window, primitives) => {
        await primitives.hideOverlays(null, signal);
        await primitives.click(target, signal);
        await primitives.scroll({ ...target, delta: -120 }, signal);
        await primitives.saveDiagnostic({ outcome: 'test', page: 1 }, signal);
        await primitives.restoreOverlays(null, signal);
    });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(actions).toEqual(['primitive-hide-overlays', 'primitive-click', 'primitive-scroll-at', 'primitive-save-diagnostic', 'primitive-restore-overlays']);
    expect((clickData as { safetyRegion: unknown }).safetyRegion).toEqual(target.safetyRegion);
    expect((clickData as { reference: unknown }).reference).toEqual(target.reference);
    expect((clickData as { anchor: unknown }).anchor).toEqual(target.anchor);
});

it('lets the layout decide how to recheck after a pointer interruption', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    let clicks = 0;
    const channel = {
        async open() {},
        async request(action: string) {
            actions.push(action);
            if (action === 'primitive-hide-overlays') return { window: { id: 1 } };
            if (action === 'primitive-click' && clicks++ === 0) throw new Error('pointer moved during scan');
            return { ok: true };
        }, close() {},
    } as unknown as SkillScannerChannel;
    const signal = new AbortController().signal;
    const target = { point: { x: 12, y: 12 }, proofRegion: { left: 10, top: 10, right: 15, bottom: 15 }, proof: 'AAAA', forbidden: { left: 80, top: 60, right: 99, bottom: 79 }, screenState: 'grid' };
    // ============================================================================
    // ACT
    // ============================================================================
    await withScannerPrimitives(channel, 'overlay-1', signal, async (_window, primitives) => {
        await primitives.hideOverlays(null, signal);
        const first = await primitives.click(target, signal) as { ok: boolean; reason: string };
        expect(first).toEqual({ ok: false, reason: 'pointer-moved' });
        await expect(primitives.click({ ...target, resumePointer: true }, signal)).rejects.toThrow('Continue is required');
        await primitives.waitForContinue(null, signal);
        await primitives.ocr({ left: 0, top: 0, right: 100, bottom: 80 }, signal);
        await primitives.click({ ...target, resumePointer: true }, signal);
        await expect(primitives.click({ ...target, resumePointer: true }, signal)).rejects.toThrow('Continue is required');
        await primitives.restoreOverlays(null, signal);
    }, () => {}, async () => { actions.push('continue'); }, () => { actions.push('resumed'); });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(actions).toEqual(['primitive-hide-overlays', 'primitive-click', 'continue', 'primitive-reactivate', 'primitive-ocr', 'primitive-click', 'resumed', 'primitive-restore-overlays']);
});

it('exposes only generic relay operations to an editable workflow', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    const channel = {
        async open() {},
        async request(action: string) { actions.push(action); return action === 'primitive-hide-overlays' ? { window: { id: 1 } } : {}; },
        close() {},
    } as unknown as SkillScannerChannel;
    const source = `if (!workflowState.step) return { action: 'hideOverlays', state: { step: 1 } }; return { action: 'findGrid', state: { step: 2 } };`;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript, undefined, undefined, undefined, undefined, undefined, undefined, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('Unknown scanner workflow action');
    expect(actions).toEqual(['primitive-hide-overlays', 'primitive-restore-overlays']);
});

it('shares a capture within a step and starts a new step after waiting or input', async () => {
    // ARRANGE
    const frames: Array<{ action: string; frame: unknown }> = [], steps: string[] = [];
    const channel = { async open() {}, async request(action: string, data: any) { if (action === 'primitive-hide-overlays') return { window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } } }; if (['primitive-components', 'primitive-ocr', 'primitive-sample', 'primitive-click'].includes(action)) frames.push({ action, frame: data.frameId }); return { ok: true, lines: [], rgb: 'pixels', components: [] }; }, close() {} } as unknown as SkillScannerChannel;
    const source = `var n=workflowState.n||0; var r={left:0,top:0,right:10,bottom:10}; if(n===0)return {action:'hideOverlays',state:{n:1}}; if(n===1)return {action:'step',args:'Checking grid',state:{n:2}}; if(n===2)return {action:'components',args:{region:r,colorFilter:{}},state:{n:3}}; if(n===3)return {action:'ocr',args:{region:r},state:{n:4}}; if(n===4)return {action:'wait',args:1,state:{n:5}}; if(n===5)return {action:'sample',args:{region:r,stride:1},state:{n:6}}; if(n===6)return {action:'click',args:{point:{x:2,y:2},proofRegion:r,proof:'x',forbidden:r},state:{n:7}}; if(n===7)return {action:'sample',args:{region:r,stride:1},state:{n:8}}; return {done:true};`;
    // ACT
    await runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript, undefined, undefined, step => steps.push(step));
    // ASSERT
    expect(frames.map(item => item.frame)).toEqual([1, 1, 1, 1, 2]);
    expect(steps).toEqual(['Checking grid', 'Checking grid — waiting', 'Waiting for game response']);
});

it('shares an unchanged capture across read-only steps and waits', async () => {
    // ARRANGE
    const frames: unknown[] = [], steps: string[] = [];
    const channel = { async open() {}, async request(action: string, data: any) { if (action === 'primitive-hide-overlays') return { window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } } }; if (action === 'primitive-ocr') frames.push(data.frameId); return { lines: [] }; }, close() {} } as unknown as SkillScannerChannel;
    const source = `var n=workflowState.n||0; var r={left:0,top:0,right:10,bottom:10}; if(n===0)return {action:'hideOverlays',state:{n:1}}; if(n===1)return {action:'step',args:'Detecting rows',state:{n:2}}; if(n===2)return {action:'ocr',args:{region:r},state:{n:3}}; if(n===3)return {action:'step',args:{label:'Reading row 1',reuseFrame:true},state:{n:4}}; if(n===4)return {action:'ocr',args:{region:r},state:{n:5}}; if(n===5)return {action:'wait',args:1,state:{n:6}}; if(n===6)return {action:'step',args:{label:'Reading row 2',reuseFrame:true},state:{n:7}}; if(n===7)return {action:'ocr',args:{region:r},state:{n:8}}; return {done:true};`;
    // ACT
    await runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript, undefined, undefined, step => steps.push(step));
    // ASSERT
    expect(frames).toEqual([1, 1, 1]);
    expect(steps).toEqual(['Detecting rows', 'Reading row 1', 'Reading row 1 — waiting', 'Reading row 2']);
});

it('shows a layout-provided scan step without sending it to the relay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const steps: string[] = [], actions: string[] = [];
    const channel = { async open() {}, async request(action: string) { actions.push(action); return {}; }, close() {} } as unknown as SkillScannerChannel;
    const source = `if (!workflowState.step) return { action: 'step', args: 'Reading row 2', state: { step: 1 } }; return { done: true };`;
    // ============================================================================
    // ACT
    // ============================================================================
    await runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript, undefined, undefined, step => steps.push(step), undefined, undefined, undefined, true);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(steps).toEqual(['Reading row 2']);
    expect(actions).toEqual([]);
});

it('lets a layout wait without blocking cancellation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const controller = new AbortController();
    const channel = { async open() {}, async request() { return {}; }, close() {} } as unknown as SkillScannerChannel;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = withScannerPrimitives(channel, 'overlay-1', controller.signal, async (_window, primitives) => {
        const pending = primitives.wait(5000, controller.signal);
        controller.abort(new Error('cancelled'));
        await pending;
    });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('cancelled');
});

it('records scrollbar geometry and scroll direction without unrelated components', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { scannerTimingObservation } = await import('./skillScannerBackend');
    const region = { left: 100, top: 20, right: 130, bottom: 300 };
    const scrollbar = { bounds: { left: 110, top: 24, right: 120, bottom: 150 }, pixels: 1000 };
    const noise = { bounds: { left: 101, top: 30, right: 104, bottom: 32 }, pixels: 6 };
    // ============================================================================
    // ACT
    // ============================================================================
    const components = scannerTimingObservation('components', { region, colorFilter: { maxSpread: 35 } }, { components: [noise, scrollbar] });
    const scroll = scannerTimingObservation('scroll', { point: { x: 200, y: 300 }, delta: 120 }, {});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(components).toEqual({ region, scrollbarCandidates: [scrollbar] });
    expect(scroll).toEqual({ point: { x: 200, y: 300 }, delta: 120 });
});

it('includes scrollbar and scroll observations in workflow timings', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const observations: any[] = [];
    const region = { left: 100, top: 20, right: 130, bottom: 300 };
    const scrollbar = { bounds: { left: 110, top: 24, right: 120, bottom: 150 }, pixels: 1000 };
    const channel = { open: async () => {}, close: () => {}, request: async (action: string) => action === 'primitive-hide-overlays' ? { window: { id: 1 } } : action === 'primitive-components' ? { components: [scrollbar] } : { ok: true } } as unknown as SkillScannerChannel;
    const script = `if (!workflowState.step) return {action:'hideOverlays',state:{step:1}}; if (workflowState.step===1) return {action:'components',args:{region:{left:100,top:20,right:130,bottom:300},colorFilter:{maxSpread:35}},state:{step:2}}; if (workflowState.step===2) return {action:'scroll',args:{point:{x:200,y:300},delta:120},state:{step:3}}; return {done:true,result:null};`;
    // ============================================================================
    // ACT
    // ============================================================================
    await runWindowsSkillWorkflow(channel, 'overlay-1', script, new AbortController().signal, executeLayoutJavaScript, undefined, undefined, undefined, undefined, undefined, undefined, true, event => { if (event.durationMs !== undefined && event.observation) observations.push(event.observation); });
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(observations).toEqual([{ region, scrollbarCandidates: [scrollbar] }, { point: { x: 200, y: 300 }, delta: 120, accepted: true }]);
});

it('attributes extraction operations to their workflow phases', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events:any[]=[];
    const channel={open:async()=>{},close:()=>{},request:async(action:string)=>action==='primitive-hide-overlays'?{window:{id:1}}:{ok:true}} as unknown as SkillScannerChannel;
    const script=`if(!workflowState.step)return {action:'wait',args:0,state:{step:1,phase:'responseWait',responseKind:'increase'}}; if(workflowState.step===1)return {action:'wait',args:0,state:{step:2,phase:'valueStableRefresh'}}; return {done:true};`;
    // ============================================================================
    // ACT
    // ============================================================================
    await runWindowsSkillWorkflow(channel,'overlay-1',script,new AbortController().signal,executeLayoutJavaScript,undefined,undefined,undefined,undefined,undefined,undefined,true,event=>{if(event.durationMs!==undefined)events.push(event);});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(events).toContainEqual(expect.objectContaining({action:'wait',extractionPart:'game-response',workflowPhase:'responseWait'}));
    expect(events).toContainEqual(expect.objectContaining({action:'wait',extractionPart:'image-settling',workflowPhase:'valueStableRefresh'}));
});

it('retains extraction timing totals after individual events roll over', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const {scannerTimingRecorder}=await import('./skillScannerBackend');
    const previous=(globalThis as any).Neutralino, writes:string[]=[];
    (globalThis as any).Neutralino={os:{getPath:async()=>'/tmp'},filesystem:{createDirectory:async()=>{},writeFile:async(_path:string,data:string)=>{writes.push(data);}}};
    try {
        const record=scannerTimingRecorder(()=>({page:1,step:'Increasing extraction value'}));
        // ============================================================================
        // ACT
        // ============================================================================
        record({action:'ocr',startedAt:'now',durationMs:25,extractionPart:'value-ocr'} as any);
        for(let i=0;i<205;i++)record({action:'wait',startedAt:'now',durationMs:2,extractionPart:'game-response'} as any);
        await new Promise(resolve=>setTimeout(resolve,0));
        const result=JSON.parse(writes.at(-1)!);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.extractionTimings['value-ocr'].ocr).toEqual({count:1,durationMs:25});
        expect(result.extractionTimings['game-response'].wait).toEqual({count:205,durationMs:410});
    } finally {(globalThis as any).Neutralino=previous;}
});

it('retains grid diagnostics after timing history rolls over and clears them on a new scan', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { scannerTimingRecorder } = await import('./skillScannerBackend');
    const previous=(globalThis as any).Neutralino, writes:string[]=[];
    (globalThis as any).Neutralino={os:{getPath:async()=>'/tmp'},filesystem:{createDirectory:async()=>{},writeFile:async(_path:string,data:string)=>{writes.push(data);}}};
    try {
        const record=scannerTimingRecorder(()=>({page:1,step:'Detecting skill grid'}));
        // ============================================================================
        // ACT
        // ============================================================================
        record({action:'ocr',startedAt:'now',durationMs:1,observation:{kind:'grid-header-ocr',lines:[]}});
        for(let i=0;i<205;i++)record({action:'wait',startedAt:'now',durationMs:0});
        await new Promise(resolve=>setTimeout(resolve,0));
        const first=JSON.parse(writes.at(-1)!);
        const next=scannerTimingRecorder(()=>({page:0,step:'Preparing scan'}));
        next({action:'wait',startedAt:'later',durationMs:0});
        await new Promise(resolve=>setTimeout(resolve,0));
        const second=JSON.parse(writes.at(-1)!);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.events).toHaveLength(200);
        expect(first.gridDetection).toHaveLength(1);
        expect(first.gridDetection[0].observation.kind).toBe('grid-header-ocr');
        expect(second.gridDetection).toEqual([]);
    } finally { (globalThis as any).Neutralino=previous; }
});

it('retains viewport observations for coverage analysis after timing history rolls over', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { scannerTimingRecorder } = await import('./skillScannerBackend');
    const previous = (globalThis as any).Neutralino, writes: string[] = [];
    (globalThis as any).Neutralino = { os: { getPath: async () => '/tmp' }, filesystem: { createDirectory: async () => {}, writeFile: async (_path: string, data: string) => { writes.push(data); } } };
    try {
        const record = scannerTimingRecorder(() => ({ page: 6, step: 'Reading visible rows' }));
        // ============================================================================
        // ACT
        // ============================================================================
        record({ action: 'ocr', startedAt: 'now', durationMs: 1, observation: { kind: 'scroll-overlap', lines: [{ text: 'Analysis' }] } });
        for (let i = 0; i < 205; i++) record({ action: 'wait', startedAt: 'now', durationMs: 0 });
        await new Promise(resolve => setTimeout(resolve, 0));
        const result = JSON.parse(writes.at(-1)!);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.viewportObservations).toHaveLength(1);
        expect(result.viewportObservations[0].observation.lines[0].text).toBe('Analysis');
    } finally { (globalThis as any).Neutralino = previous; }
});

it('records grid header readings and decisions when detection fails', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { GENERIC_SKILL_SCAN_BODY } = await import('./skillScan');
    const region={left:0,top:0,right:80,bottom:50}, line={text:'Rank',bounds:region};
    const channel={open:async()=>{},close:()=>{},request:async(action:string)=>action==='primitive-hide-overlays'?{window:{id:1}}:action==='primitive-ocr'?{lines:[line]}:{}} as unknown as SkillScannerChannel;
    const prefix=`function gridMachine(s){if(!s.step)return {action:'ocr',args:{region:${JSON.stringify(region)}},state:{step:'headers'}};if(s.step==='headers')return {action:'wait',args:0,state:{step:'headersFinalize',names:[],pointsFound:[],pages:[],ranks:[${JSON.stringify(region)}],categories:[]}};throw new Error('Could not uniquely identify grid headers and page');}\nif(!workflowState.phase)return {action:'hideOverlays',state:{phase:'grid',sub:{}}};\n`;
    const source=prefix+GENERIC_SKILL_SCAN_BODY.replace(/CATALOG/g,'[]').replace(/REFERENCE/g,'"reference"');
    const observations:any[]=[];
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runWindowsSkillWorkflow(channel,'overlay-1',source,new AbortController().signal,executeLayoutJavaScript,undefined,undefined,undefined,undefined,undefined,undefined,true,event=>{if(event.observation)observations.push(event.observation);})).rejects.toThrow('Could not uniquely identify grid headers and page');
    expect(observations).toContainEqual(expect.objectContaining({kind:'grid-header-ocr',attempt:'headers',lines:[line]}));
    expect(observations).toContainEqual(expect.objectContaining({kind:'grid-header-candidates',reasons:['names-missing','points-missing','pages-missing']}));
});

it('records bounded row OCR and prior names for scroll overlap diagnosis', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { scannerTimingObservation } = await import('./skillScannerBackend');
    const bounds = { left: 1, top: 2, right: 40, bottom: 20 };
    const args = { diagnostic: 'scroll-overlap', region: bounds, previous: ['Aim', 'Anatomy'], rollback: 1 };
    const result = { lines: [{ text: 'Anatomy', bounds }, { text: 'Athletics', bounds }] };
    // ============================================================================
    // ACT
    // ============================================================================
    const observation = scannerTimingObservation('ocr', args, result);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(observation).toMatchObject({ kind: 'scroll-overlap', previous: ['Aim', 'Anatomy'], rollback: 1, lines: result.lines });
});

it('observes the real grid decision before header rejection', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { SKILL_GRID_DETECTION_WORKFLOW, runSkillLayoutWorkflow } = await import('./skillScan');
    const { scannerGridObservation } = await import('./skillScannerBackend');
    const state={step:'headersPairs',pairI:0,pairJ:0,skillParts:[],nameParts:[],names:[],pointsFound:[],pages:[],ranks:[],categories:[],headerFallback:true};
    const observations:any[]=[];
    // ============================================================================
    // ACT AND ASSERT
    // ============================================================================
    await expect(runSkillLayoutWorkflow(SKILL_GRID_DETECTION_WORKFLOW,{wait:async()=>null},new AbortController().signal,executeLayoutJavaScript,state,undefined,sub=>{const item=scannerGridObservation({phase:'grid',sub});if(item)observations.push(item);})).rejects.toThrow('Could not uniquely identify grid headers and page');
    expect(observations).toContainEqual(expect.objectContaining({stage:'headersDiagnostic',reasons:expect.arrayContaining(['names-missing','points-missing','pages-missing'])}));
});

it('records bounded grid header OCR readings and candidates', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { scannerTimingObservation, scannerGridObservation } = await import('./skillScannerBackend');
    const region={left:1,top:2,right:100,bottom:80};
    const lines=Array.from({length:70},(_,i)=>({text:'x'.repeat(200)+i,bounds:region}));
    const state={phase:'grid',sub:{step:'headersFinalize',names:[region],pointsFound:[],pages:[region,region],ranks:[region],categories:[region]}};
    // ============================================================================
    // ACT
    // ============================================================================
    const ocr=scannerTimingObservation('ocr',{diagnostic:'grid-header',attempt:'headersFallback',engine:'tesseract',region},{lines});
    const grid=scannerGridObservation(state);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(ocr).toMatchObject({kind:'grid-header-ocr',attempt:'headersFallback',engine:'tesseract',region,totalLines:70});
    expect((ocr!.lines as any[])).toHaveLength(64);
    expect(((ocr!.lines as any[])[0].text as string)).toHaveLength(160);
    expect(grid).toMatchObject({kind:'grid-header-candidates',counts:{names:1,points:0,pages:2,ranks:1,categories:1},reasons:['points-missing','pages-ambiguous']});
    expect(scannerGridObservation({phase:'read',sub:state.sub})).toBeUndefined();
});

it('records only tagged selected-skill OCR candidates for diagnosis', async () => {
    // ARRANGE
    const { scannerTimingObservation } = await import('./skillScannerBackend');
    const region = { left: 1, top: 2, right: 30, bottom: 40 };
    const lines = [{ text: 'BLP Weaponry Technology', bounds: region }];
    // ACT
    const selected = scannerTimingObservation('ocr', { region, diagnostic: 'selected-skill', expected: 'BLP Weaponry Technology' }, { lines });
    const untagged = scannerTimingObservation('ocr', { region }, { lines });
    // ASSERT
    expect(selected).toEqual({ region, expected: 'BLP Weaponry Technology', lines });
    expect(untagged).toBeUndefined();
});

it('records the panel name OCR crop for timing diagnostics', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { scannerTimingObservation } = await import('./skillScannerBackend');
    const region = {left:100,top:200,right:400,bottom:220};
    // ============================================================================
    // ACT
    // ============================================================================
    const observation = scannerTimingObservation('ocr', {region,diagnostic:'panel-skill-name'}, {lines:[]});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(observation).toEqual({kind:'panel-skill-name',region});
});

it('passes a generic click count to the relay without intermediate captures', async () => {
    // ARRANGE
    const calls: Array<{ action: string; data: any }> = [];
    const channel = { async open() {}, async request(action: string, data: any) { calls.push({ action, data }); return action === 'primitive-hide-overlays' ? { window: { id: 1 } } : { ok: true }; }, close() {} } as unknown as SkillScannerChannel;
    const signal = new AbortController().signal;
    // ACT
    await withScannerPrimitives(channel, 'overlay-1', signal, async (_window, primitives) => {
        await primitives.hideOverlays(null, signal);
        await primitives.click({ point: { x: 10, y: 10 }, clickCount: 10 }, signal);
    });
    // ASSERT
    expect(calls.filter(call => call.action === 'primitive-click')).toHaveLength(1);
    expect(calls.find(call => call.action === 'primitive-click')?.data.clickCount).toBe(10);
    expect(calls.filter(call => call.action === 'primitive-capture')).toHaveLength(0);
});

it('records the reason and progress of interrupted scanner input', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const {scannerTimingObservation}=await import('./skillScannerBackend');
    const args={point:{x:40,y:50},clickCount:10};
    // ============================================================================
    // ACT
    // ============================================================================
    const result=scannerTimingObservation('click',args,{ok:false,reason:'pointer-moved',completed:3});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual({point:{x:40,y:50},requested:10,accepted:false,reason:'pointer-moved',completed:3});
});

it('pauses an obstructed batch and permits only the remaining clicks after Continue', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const counts:number[]=[]; const actions:string[]=[]; let pauses=0;
    const channel={async open(){},async request(action:string,data:any){actions.push(action);if(action==='primitive-hide-overlays')return {window:{id:1}};if(action==='primitive-click'){counts.push(data.clickCount);return counts.length===1?{ok:false,reason:'obstructed',completed:3}:{ok:true};}return {};},close(){}} as unknown as SkillScannerChannel;
    const signal=new AbortController().signal;
    // ============================================================================
    // ACT
    // ============================================================================
    const result=await withScannerPrimitives(channel,'overlay-1',signal,async(_window,primitives)=>{await primitives.hideOverlays(null,signal);const interrupted=await primitives.click({point:{x:10,y:10},clickCount:10},signal);await primitives.waitForContinue(null,signal);await primitives.click({point:{x:10,y:10},clickCount:7,resumePointer:true},signal);return interrupted;},undefined,async()=>{pauses++;});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toEqual({ok:false,reason:'obstructed',completed:3});
    expect(counts).toEqual([10,7]);
    expect(actions).toContain('primitive-reactivate');
    expect(pauses).toBe(1);
});

it('preserves completed batch clicks when pointer movement pauses input', async () => {
    // ARRANGE
    const counts: number[] = []; let pauses = 0;
    const channel = { async open() {}, async request(action: string, data: any) { if (action === 'primitive-hide-overlays') return { window: { id: 1 } }; if (action === 'primitive-click') { counts.push(data.clickCount); return counts.length === 1 ? { ok: false, reason: 'pointer-moved', completed: 3 } : { ok: true }; } return {}; }, close() {} } as unknown as SkillScannerChannel;
    const signal = new AbortController().signal;
    // ACT
    const results = await withScannerPrimitives(channel, 'overlay-1', signal, async (_window, primitives) => {
        await primitives.hideOverlays(null, signal);
        const interrupted = await primitives.click({ point: { x: 10, y: 10 }, clickCount: 10 }, signal);
        await primitives.waitForContinue(null, signal);
        const resumed = await primitives.click({ point: { x: 10, y: 10 }, clickCount: 7, resumePointer: true }, signal);
        return { interrupted, resumed };
    }, undefined, async () => { pauses++; });
    // ASSERT
    expect(counts).toEqual([10, 7]);
    expect(pauses).toBe(1);
    expect(results.interrupted).toEqual({ ok: false, reason: 'pointer-moved', completed: 3 });
    expect(results.resumed).toEqual({ ok: true });
});

it('allows a stalled scrollbar recovery pause without a pointer interruption', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = []; let pauses = 0;
    const channel = {async open(){},async request(action:string){actions.push(action);return action==='primitive-hide-overlays'?{window:{id:1}}:{};},close(){}} as unknown as SkillScannerChannel;
    const signal = new AbortController().signal;
    // ============================================================================
    // ACT
    // ============================================================================
    await withScannerPrimitives(channel,'overlay-1',signal,async (_window,primitives)=>{await primitives.hideOverlays(null,signal);await primitives.waitForContinue({reason:'scroll-stalled'},signal);},undefined,async()=>{pauses++;});
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pauses).toBe(1);
    expect(actions).toContain('primitive-reactivate');
    expect(actions).toContain('primitive-rearm');
});

it('captures a fresh frame when a response poll starts', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const frames: unknown[] = [];
    const channel = { async open() {}, async request(action: string, data: any) { if (action === 'primitive-hide-overlays') return { window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } } }; if (action === 'primitive-sample') frames.push(data.frameId); return { rgb: 'pixels' }; }, close() {} } as unknown as SkillScannerChannel;
    const source = `var n=workflowState.n||0, r={left:0,top:0,right:10,bottom:10}; if(n===0)return {action:'hideOverlays',state:{n:1}}; if(n===1)return {action:'sample',args:{region:r,stride:1},state:{n:2}}; if(n===2)return {action:'step',args:{label:'Checking response',freshFrame:true},state:{n:3}}; if(n===3)return {action:'sample',args:{region:r,stride:1},state:{n:4}}; return {done:true};`;
    // ============================================================================
    // ACT
    // ============================================================================
    await runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(frames).toEqual([1, 2]);
});

it('records digit counts in scan timing diagnostics', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: any[] = [];
    const channel = { async open() {}, async request(action: string) { if (action === 'primitive-hide-overlays') return { window: { bounds: { left: 0, top: 0, right: 100, bottom: 100 } } }; return {}; }, close() {} } as unknown as SkillScannerChannel;
    const source = `var n=workflowState.n||0; if(n===0)return {action:'hideOverlays',state:{n:1}}; if(n===1)return {action:'step',args:{label:'Rechecking extraction controls',freshFrame:true,digitCounts:{initial:1,final:2,rechecked:2}},state:{n:2}}; return {done:true};`;
    // ============================================================================
    // ACT
    // ============================================================================
    await runWindowsSkillWorkflow(channel, 'overlay-1', source, new AbortController().signal, executeLayoutJavaScript, undefined, undefined, undefined, undefined, undefined, undefined, true, event => events.push(event));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(events.find(event => event.action === 'digit-counts')?.observation).toEqual({ initial: 1, final: 2, rechecked: 2 });
});
