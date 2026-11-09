import { expect, it } from 'bun:test';
import { WindowsSkillScannerBackend, saveScannerPreflightFailure, waitForScannerOverlayId } from './skillScannerBackend';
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
    const preview = { image: 'data:image/png;base64,AA==', width: 100, height: 100, regions: regionLabels.map(label => ({ label, left: 1, top: 1, right: 5, bottom: 5 })) };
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
