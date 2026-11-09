import { expect, it } from 'bun:test';
import { isDirectOverlayCommand, RoleSwitchDispatcher, WindowDispatchQueue } from './directOverlayCommands';

it('reproduces direct commands waiting behind a slow role switch', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const queue = new WindowDispatchQueue();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let completed = false;
    // ============================================================================
    // ACT
    // ============================================================================
    const first = queue.run(async () => { await gate; });
    const second = queue.run(async () => { completed = true; });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const blocked = !completed;
    release(); await Promise.all([first, second]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(blocked).toBe(true);
});

it('serializes role switches without holding the shared dispatch queue', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const queue = new WindowDispatchQueue(), roles = new RoleSwitchDispatcher();
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    // ============================================================================
    // ACT
    // ============================================================================
    await queue.run(async () => { roles.schedule(async () => { events.push('first-start'); await gate; events.push('first-end'); }); });
    await queue.run(async () => { roles.schedule(async () => { events.push('second'); }); });
    await queue.run(async () => { events.push('direct'); });
    const before = [...events];
    release(); await roles.settled();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(before).toEqual(['first-start', 'direct']);
    expect(events).toEqual(['first-start', 'direct', 'first-end', 'second']);
});

it('continues to a later role request after a failed switch', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const roles = new RoleSwitchDispatcher();
    const events: string[] = [];
    const previousError = console.error;
    console.error = () => {};
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        roles.schedule(async () => { events.push('failed'); throw new Error('failed'); });
        roles.schedule(async () => { events.push('next'); });
        await roles.settled();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['failed', 'next']);
    } finally { console.error = previousError; }
});

it('allows supported overlay commands while keeping privileged or special polling paths separate', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const cases: Array<[unknown, unknown, boolean]> = [
        ['change-state', 'chrome-extension', true], ['dispatch', 'chrome-extension', true],
        ['hunter-item-action-request', 'entropia-flow-client', true], ['overlay-instance-request', 'entropia-flow-client', true],
        ['ocr_request', 'ocr', true], ['overview-data', 'entropia-flow-client', false],
        ['set-settings', 'entropia-flow-client', false], ['anything', 'server-node', false],
        ['INVALID', 'chrome-extension', false], [null, 'chrome-extension', false],
    ];
    // ============================================================================
    // ACT
    // ============================================================================
    const results = cases.map(([type, destination]) => isDirectOverlayCommand(type, destination));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(results).toEqual(cases.map(([, , expected]) => expected));
});

it('serializes direct and storage work and continues after a failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const queue = new WindowDispatchQueue(), events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    // ============================================================================
    // ACT
    // ============================================================================
    const first = queue.run(async () => { events.push('storage-start'); await gate; events.push('storage-end'); throw new Error('failed'); });
    const second = queue.run(async () => { events.push('direct'); });
    await Promise.resolve(); await Promise.resolve();
    const beforeRelease = [...events];
    release();
    const results = await Promise.allSettled([first, second]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeRelease).toEqual(['storage-start']);
    expect(events).toEqual(['storage-start', 'storage-end', 'direct']);
    expect(results.map(value => value.status)).toEqual(['rejected', 'fulfilled']);
});
