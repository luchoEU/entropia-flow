import { expect, it } from 'bun:test';
import { SkillScannerChannel } from './skillScannerChannel';

it('authenticates before sending a correlated scanner request', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const sent: any[] = [];
    const socket: any = { readyState: 1, send: (data: string) => sent.push(JSON.parse(data)), close: () => { socket.readyState = 3; } };
    let next = 0;
    const channel = new SkillScannerChannel(async () => ({ port: 1234, token: 'secret' }), () => socket, () => `id-${++next}`);
    const opening = channel.open(new AbortController().signal);
    await Promise.resolve();
    // ============================================================================
    // ACT
    // ============================================================================
    socket.onopen();
    socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'overlay-id-1' }) });
    await opening;
    const request = channel.request('status', { scanId: 'scan-1' });
    socket.onmessage({ data: JSON.stringify({ from: 'relay', type: 'skill_scan_response', data: { requestId: 'id-2', result: { state: 'completed' } } }) });
    const result = await request;
    channel.close();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(sent[0]).toEqual({ type: 'auth', token: 'secret', clientId: 'overlay-id-1' });
    expect(sent[1]).toEqual({ type: 'skill_scan_request', to: 'skill-scanner', data: { scanId: 'scan-1', action: 'status', requestId: 'id-2' } });
    expect(result).toEqual({ state: 'completed' });
    expect(socket.readyState).toBe(3);
});

it('fails pending requests when the channel closes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const socket: any = { readyState: 1, send: () => {}, close: () => { socket.readyState = 3; } };
    let next = 0;
    const channel = new SkillScannerChannel(async () => ({ port: 1234, token: 'secret' }), () => socket, () => `id-${++next}`);
    const opening = channel.open(new AbortController().signal); await Promise.resolve();
    socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'overlay-id-1' }) }); await opening;
    const pending = channel.request('start');
    // ============================================================================
    // ACT
    // ============================================================================
    channel.close();
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(pending).rejects.toThrow('Scanner connection closed');
});

it('delivers only correlated relay progress for an active request', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const socket: any = { readyState: 1, send: () => {}, close: () => { socket.readyState = 3; } };
    let id = 0; const stages: string[] = [];
    const channel = new SkillScannerChannel(async () => ({ port: 1234, token: 'secret' }), () => socket, () => `id-${++id}`);
    const opened = channel.open(new AbortController().signal); await Promise.resolve(); socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'overlay-id-1' }) }); await opened;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = channel.request('auto-calibrate', {}, stage => stages.push(stage));
    socket.onmessage({ data: JSON.stringify({ from: 'relay', type: 'skill_scan_progress', data: { requestId: 'id-2', stage: 'Reading text' } }) });
    socket.onmessage({ data: JSON.stringify({ from: 'relay', type: 'skill_scan_progress', data: { requestId: 'other', stage: 'Ignored' } }) });
    socket.onmessage({ data: JSON.stringify({ from: 'relay', type: 'skill_scan_response', data: { requestId: 'id-2', result: true } }) });
    await result; channel.close();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(stages).toEqual(['Reading text']);
});

it('allows the relay detection deadline and cleanup time', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const socket: any = { readyState: 1, send: () => {}, close: () => { socket.readyState = 3; } };
    let id = 0;
    const channel = new SkillScannerChannel(async () => ({ port: 1234, token: 'secret' }), () => socket, () => `id-${++id}`);
    const opened = channel.open(new AbortController().signal); await Promise.resolve(); socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'overlay-id-1' }) }); await opened;
    const original = globalThis.setTimeout;
    let timeout = 0;
    (globalThis as any).setTimeout = (fn: (...args: any[]) => void, ms: number) => { timeout = ms; return original(fn, 300000); };
    try {
        // ========================================================================
        // ACT
        // ========================================================================
        const request = channel.request('auto-calibrate');
        socket.onmessage({ data: JSON.stringify({ from: 'relay', type: 'skill_scan_response', data: { requestId: 'id-2', result: true } }) });
        await request;
        // ========================================================================
        // ASSERT
        // ========================================================================
        expect(timeout).toBe(210000);
    } finally { globalThis.setTimeout = original; channel.close(); }
});

it('allows a mining read time to complete local recognition', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const socket: any = { readyState: 1, send: () => {}, close: () => { socket.readyState = 3; } };
    let id = 0, timeout = 0;
    const channel = new SkillScannerChannel(async () => ({ port: 1234, token: 'secret' }), () => socket, () => `id-${++id}`);
    const opened = channel.open(new AbortController().signal); await Promise.resolve(); socket.onopen(); socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'overlay-id-1' }) }); await opened;
    const original = globalThis.setTimeout;
    (globalThis as any).setTimeout = (fn: (...args: any[]) => void, ms: number) => { timeout = ms; return original(fn, 300000); };
    try {
        // ========================================================================
        // ACT
        // ========================================================================
        const request = channel.request('mining-read');
        socket.onmessage({ data: JSON.stringify({ from: 'relay', type: 'skill_scan_response', data: { requestId: 'id-2', result: true } }) });
        await request;
        // ========================================================================
        // ASSERT
        // ========================================================================
        expect(timeout).toBe(90000);
    } finally { globalThis.setTimeout = original; channel.close(); }
});
