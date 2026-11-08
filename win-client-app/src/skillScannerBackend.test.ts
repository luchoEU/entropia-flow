import { expect, it } from 'bun:test';
import { WindowsSkillScannerBackend } from './skillScannerBackend';
import type { SkillScannerChannel } from './skillScannerChannel';

const regionLabels = ['Grid', 'Skill name', 'Points', 'Page indicator', 'Scrollbar', 'Scroll point', 'Next page', 'Extract button', 'Panel title', 'Increment arrow', 'Maximum value', 'Confirm protected area'];

it('accepts a complete authenticated detection response and retains its calibration', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const actions: string[] = [];
    const calibration = { input: { window: { id: 12 } } };
    const preview = { image: 'data:image/png;base64,AA==', width: 100, height: 100, regions: regionLabels.map(label => ({ label, left: 1, top: 1, right: 5, bottom: 5 })) };
    const channel = { open: async () => {}, request: async (action: string, payload: any) => { actions.push(`${action}:${payload.delayMs}:${payload.overlayId}`); return { calibration, preview }; }, close: () => {} } as unknown as SkillScannerChannel;
    const backend = new WindowsSkillScannerBackend(() => channel, undefined, () => "overlay-test");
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
