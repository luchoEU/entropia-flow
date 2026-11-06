import { expect, it } from 'bun:test';
import { isDirectOverlayCommand, WindowDispatchQueue } from './directOverlayCommands';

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
