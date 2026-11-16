import { expect, it } from 'bun:test';
import { respondToOverlaySave } from './overlayLifecycle';
import { AdaptiveStoragePoll, WindowStoragePoll, DuplicateStoredMessages, EventLoopDelay, InitializationWakeBurst, compactIdentificationKey, confirmedIdentificationKey, dispatchDirectWindowCommand, isDirectOverlayCommand, RoleSwitchDispatcher, WindowDispatchQueue, WindowMessagePoll, WindowInitializationPoll, drainStoredWindowMessages } from './directOverlayCommands';

it('coalesces and stops short initialization retries after a wake', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const scheduled = new Map<number, () => void>(), delays: number[] = [];
    let next = 0, checks = 0, complete = false;
    const burst = new InitializationWakeBurst(() => complete, () => { checks++; }, (fn, delay) => { delays.push(delay); scheduled.set(++next, fn); return next as any; }, id => { scheduled.delete(id as any); });
    // ============================================================================
    // ACT
    // ============================================================================
    burst.start(); burst.start();
    const first = scheduled.get(1)!; scheduled.delete(1); first();
    const second = scheduled.get(2)!; scheduled.delete(2); second();
    complete = true;
    const third = scheduled.get(3)!; scheduled.delete(3); third();
    burst.start(); burst.stop();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(delays).toEqual([15, 35, 70]);
    expect(checks).toBe(2);
    expect(scheduled.size).toBe(0);
});

it('finds a committed initialization before the normal poll after an early wake', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const scheduled = new Map<number, () => void>(), accepted: string[] = [];
    let next = 0, stored: string | undefined, pending: Promise<void> = Promise.resolve();
    const receiver = new WindowInitializationPoll(async () => { if (stored === undefined) throw new Error('not visible'); return stored; }, async () => { stored = undefined; }, value => accepted.push(value));
    const burst = new InitializationWakeBurst(() => receiver.complete, () => { pending = receiver.pass().catch(() => {}); }, (fn) => { scheduled.set(++next, fn); return next as any; }, id => { scheduled.delete(id as any); });
    // ============================================================================
    // ACT
    // ============================================================================
    await receiver.pass().catch(() => {});
    burst.start();
    scheduled.get(1)!(); await pending;
    stored = 'committed';
    scheduled.get(2)!(); await pending;
    scheduled.get(3)?.(); await pending;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(accepted).toEqual(['committed']);
    expect(receiver.complete).toBe(true);
    burst.stop();
});

it('starts a validated Definition request while an unrelated action holds the dispatcher', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const queue = new WindowDispatchQueue(), events: string[] = [];
    let release!: () => void, started!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const actionStarted = new Promise<void>(resolve => { started = resolve; });
    const action = queue.run(async () => { events.push('action:start'); started(); await gate; events.push('action:end'); });
    await actionStarted;
    const payload = { id: 'target', requestId: '11111111-1111-4111-8111-111111111111' };
    // ============================================================================
    // ACT
    // ============================================================================
    const opening = dispatchDirectWindowCommand(queue, 'edit-layout', 'entropia-flow-client', payload, async () => { events.push('open'); });
    const invalid = dispatchDirectWindowCommand(queue, 'edit-layout', 'entropia-flow-client', { ...payload, requestId: 'invalid' }, async () => { events.push('invalid'); });
    const ordinary = dispatchDirectWindowCommand(queue, 'layout-changed', 'entropia-flow-client', payload, async () => { events.push('ordinary'); });
    await opening;
    const whileBlocked = [...events];
    release(); await Promise.all([action, invalid, ordinary]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(whileBlocked).toEqual(['action:start', 'open']);
    expect(events).toEqual(['action:start', 'open', 'action:end', 'invalid', 'ordinary']);
});

it('skips the read only for a confirmed compact identification without waiting for cleanup', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const launch = '11111111-1111-4111-8111-111111111111';
    const original = 'message-1794810000000-0000000001-123';
    const confirmed = compactIdentificationKey(original, 1, 4242, launch);
    const unconfirmed = compactIdentificationKey('message-1794810000000-0000000002-124', 2, 4243, launch);
    const reads: string[] = [], dispatched: string[] = [];
    const duplicates = new DuplicateStoredMessages();
    let release!: () => void;
    const cleanup = new Promise<void>(resolve => { release = resolve; });
    // ============================================================================
    // ACT
    // ============================================================================
    await drainStoredWindowMessages([confirmed, unconfirmed, original], async key => { reads.push(key); return key; },
        async key => { if (key === confirmed) await cleanup; }, async value => { dispatched.push(value); }, undefined,
        (key, remove) => confirmedIdentificationKey(key, (pid, id) => pid === 4242 && id === launch) && duplicates.discard(key, remove));
    const pending = duplicates.has(confirmed);
    release(); await cleanup;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(confirmed.length).toBeLessThanOrEqual(50);
    expect(pending).toBe(true);
    expect(reads).toEqual([unconfirmed, original]);
    expect(dispatched).toEqual([unconfirmed, original]);
    expect(compactIdentificationKey(original, 1296, 4242, launch)).toBe(original);
    expect(compactIdentificationKey(original, 1, 1679616, launch)).toBe(original);
    expect(compactIdentificationKey(original, 1, 4242, 'bad')).toBe(original);
});

it('records the largest missed event-loop interval during a poll', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const delay = new EventLoopDelay(50, 1000);
    // ============================================================================
    // ACT
    // ============================================================================
    delay.observe(1050);
    delay.observe(1300);
    delay.observe(1370);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(delay.maximumMs).toBe(200);
});

it('does not block ordered messages on cleanup of a confirmed duplicate', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const duplicate = new DuplicateStoredMessages();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const events: string[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    await drainStoredWindowMessages(['duplicate', 'command'], async key => key,
        async key => { events.push(`delete:${key}`); if (key === 'duplicate') await gate; },
        async value => { events.push(`dispatch:${value}`); },
        (value, key, remove) => value === 'duplicate' && duplicate.discard(key, remove));
    const pending = duplicate.has('duplicate');
    release(); await gate; await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pending).toBe(true);
    expect(events).toEqual(['delete:duplicate', 'delete:command', 'dispatch:command']);
    expect(duplicate.has('duplicate')).toBe(false);
});

it('allows a failed duplicate removal to be retried', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const duplicate = new DuplicateStoredMessages();
    let attempts = 0;
    // ============================================================================
    // ACT
    // ============================================================================
    duplicate.discard('key', async () => { attempts++; throw new Error('storage failure'); });
    await new Promise(resolve => setTimeout(resolve, 0));
    const pendingAfterFailure = duplicate.has('key');
    duplicate.discard('key', async () => { attempts++; });
    await new Promise(resolve => setTimeout(resolve, 0));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(pendingAfterFailure).toBe(false);
    expect(attempts).toBe(2);
});

it('reduces fallback checks while connected and restores the short interval on disconnect', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const poll = new AdaptiveStoragePoll();
    // ============================================================================
    // ACT
    // ============================================================================
    const samples = [poll.due(0, true), poll.due(250, true), poll.due(750, true), poll.due(1000, true), poll.due(1250, false), poll.due(1500, false)];
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(samples).toEqual([true, false, false, true, true, true]);
});

it('throttles Mac scans only while the direct relay is connected', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const poll = new WindowStoragePoll();
    // ============================================================================
    // ACT
    // ============================================================================
    const samples = [poll.due(0, 'Darwin', true), poll.due(200, 'Darwin', true), poll.due(400, 'Darwin', false), poll.due(600, 'Darwin', false), poll.due(800, 'Windows', true), poll.due(1000, 'Windows', true)];
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(samples).toEqual([true, false, true, true, true, true]);
});

it('reads stored messages concurrently while deleting and dispatching in order', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [];
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const firstDispatch = new Promise<void>(resolve => { entered = resolve; });
    // ============================================================================
    // ACT
    // ============================================================================
    const operation = drainStoredWindowMessages(['one', 'two'], async key => { events.push(`read:${key}`); return key; }, async key => { events.push(`delete:${key}`); }, async value => { events.push(`dispatch:${value}`); if (value === 'one') { entered(); await gate; } });
    await firstDispatch;
    const beforeRelease = [...events];
    release(); await operation;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeRelease).toEqual(['read:one', 'read:two', 'delete:one', 'dispatch:one']);
    expect(events).toEqual(['read:one', 'read:two', 'delete:one', 'dispatch:one', 'delete:two', 'dispatch:two']);
});

it('does not delete later messages when an earlier stored message fails to dispatch', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const deleted: string[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const operation = drainStoredWindowMessages(['one', 'two'], async key => key, async key => { deleted.push(key); }, async () => { throw new Error('dispatch failed'); });
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(operation).rejects.toThrow('dispatch failed');
    expect(deleted).toEqual(['one']);
});

it('accepts a committed direct initialization once when a storage read is in flight', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let release!: () => void, removed = 0;
    const gate = new Promise<string>(resolve => { release = () => resolve('stored'); });
    const accepted: string[] = [];
    const receiver = new WindowInitializationPoll(() => gate, async () => { removed++; }, value => accepted.push(value));
    // ============================================================================
    // ACT
    // ============================================================================
    const pending = receiver.pass();
    receiver.acceptCommitted('direct');
    receiver.acceptCommitted('duplicate');
    release();
    await pending;
    await receiver.pass();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(accepted).toEqual(['direct']);
    expect(removed).toBe(1);
    expect(receiver.complete).toBe(true);
});

it('accepts an offered initialization once while waiting for a late storage fallback', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const accepted: string[] = [];
    let record: string | undefined, removals = 0;
    const receiver = new WindowInitializationPoll(async () => { if (record === undefined) throw new Error('missing'); return record; }, async () => { removals++; record = undefined; }, value => accepted.push(value));
    // ============================================================================
    // ACT
    // ============================================================================
    const first = receiver.acceptOffered('initial', 'token');
    const duplicate = receiver.acceptOffered('initial', 'token');
    await receiver.pass().catch(() => {});
    const beforeCommit = receiver.complete;
    record = 'initial';
    await receiver.pass();
    receiver.acceptCommitted('initial');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect([first, duplicate, beforeCommit]).toEqual([true, true, false]);
    expect(accepted).toEqual(['initial']);
    expect(removals).toBe(1);
    expect(receiver.complete).toBe(true);
});

it('finishes an acknowledged direct initialization only for its matching token', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const receiver = new WindowInitializationPoll(async () => 'stored', async () => {}, () => {});
    receiver.acceptOffered('initial', 'token');
    // ============================================================================
    // ACT
    // ============================================================================
    const unrelated = receiver.settleOffered('other');
    const matching = receiver.settleOffered('token');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(unrelated).toBe(false);
    expect(matching).toBe(true);
    expect(receiver.complete).toBe(true);
});

it('does not remove a record after direct settlement while an older read is in flight', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let finish!: (value: string) => void, removals = 0;
    const read = new Promise<string>(resolve => { finish = resolve; });
    const accepted: string[] = [];
    const receiver = new WindowInitializationPoll(() => read, async () => { removals++; }, value => accepted.push(value));
    const pending = receiver.pass();
    // ============================================================================
    // ACT
    // ============================================================================
    receiver.acceptOffered('direct', 'token');
    receiver.settleOffered('token');
    finish('stored');
    await pending;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(accepted).toEqual(['direct']);
    expect(removals).toBe(0);
    expect(receiver.complete).toBe(true);
});

it('retries storage cleanup after a direct initialization without reading or replaying it', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let reads = 0, removals = 0;
    const accepted: string[] = [];
    const receiver = new WindowInitializationPoll(async () => { reads++; return 'stored'; }, async () => { if (++removals === 1) throw new Error('temporary failure'); }, value => accepted.push(value));
    // ============================================================================
    // ACT
    // ============================================================================
    receiver.acceptCommitted('direct');
    await expect(receiver.pass()).rejects.toThrow('temporary failure');
    await receiver.pass();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(accepted).toEqual(['direct']);
    expect(reads).toBe(0);
    expect(removals).toBe(2);
    expect(receiver.complete).toBe(true);
});

it('starts initialization before cleanup and retries cleanup without initializing twice', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let release!: () => void, reads = 0, removals = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const accepted: string[] = [];
    const receiver = new WindowInitializationPoll(async () => { reads++; return 'initial data'; }, async () => {
        removals++;
        if (removals === 1) { await gate; throw new Error('cleanup failed'); }
    }, value => accepted.push(value));
    // ============================================================================
    // ACT
    // ============================================================================
    const first = receiver.pass();
    await Promise.resolve();
    const beforeCleanup = [...accepted];
    release();
    await expect(first).rejects.toThrow('cleanup failed');
    const incomplete = receiver.complete;
    await receiver.pass();
    await receiver.pass();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeCleanup).toEqual(['initial data']);
    expect(incomplete).toBe(false);
    expect(receiver.complete).toBe(true);
    expect(accepted).toEqual(['initial data']);
    expect(reads).toBe(1);
    expect(removals).toBe(2);
});

it('does not extend a running message poll on periodic ticks, but honors an explicit wake', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let release!: () => void, count = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const poll = new WindowMessagePoll(async () => { count++; if (count === 1) await gate; });
    // ============================================================================
    // ACT
    // ============================================================================
    const first = poll.request();
    await Promise.resolve();
    poll.periodic(); poll.periodic();
    release(); await first;
    const afterTicks = count;
    await poll.periodic();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(afterTicks).toBe(1);
    expect(count).toBe(2);
});

it('rescans messages when an explicit wake arrives during a poll', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let release!: () => void, count = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const poll = new WindowMessagePoll(async () => { count++; if (count === 1) await gate; });
    // ============================================================================
    // ACT
    // ============================================================================
    const first = poll.request();
    await Promise.resolve();
    const wake = poll.request();
    release(); await Promise.all([first, wake]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(count).toBe(2);
});

it('rechecks a save request when its wake overlaps a stale periodic read', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let release!: () => void, started!: () => void, reads = 0, saves = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const reading = new Promise<void>(resolve => { started = resolve; });
    const data = new Map<string, string>();
    const storage = {
        read: async (key: string) => { if (++reads === 1) { started(); await gate; return undefined; } return data.get(key); },
        write: async (key: string, value: string) => { data.set(key, value); },
        remove: async (key: string) => { data.delete(key); },
    };
    const poll = new WindowMessagePoll(() => respondToOverlaySave('123', storage, async () => { saves++; }));
    // ============================================================================
    // ACT
    // ============================================================================
    const periodic = poll.periodic();
    await reading;
    data.set('overlay-save-123', 'token');
    const wake = poll.request();
    release();
    await Promise.all([periodic, wake]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(saves).toBe(1);
    expect(data.get('overlay-save-123')).toBe('done:token');
});

it('releases each subscription after its requested pass even if a later wake needs another pass', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    let releaseFirst!: () => void, releaseSecond!: () => void, releaseThird!: () => void, startSecond!: () => void, startThird!: () => void, count = 0;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const secondGate = new Promise<void>(resolve => { releaseSecond = resolve; });
    const secondStarted = new Promise<void>(resolve => { startSecond = resolve; });
    const thirdGate = new Promise<void>(resolve => { releaseThird = resolve; });
    const thirdStarted = new Promise<void>(resolve => { startThird = resolve; });
    const poll = new WindowMessagePoll(async () => { count++; if (count === 1) await firstGate; if (count === 2) { startSecond(); await secondGate; } if (count === 3) { startThird(); await thirdGate; } });
    // ============================================================================
    // ACT
    // ============================================================================
    const first = poll.request();
    const barrier = poll.request();
    releaseFirst(); await secondStarted;
    const later = poll.request();
    let released = false;
    void barrier.then(() => { released = true; });
    releaseSecond();
    await thirdStarted; await Promise.resolve(); await Promise.resolve();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(released).toBe(true);
    expect(count).toBe(3);
    releaseThird();
    await Promise.all([first, later]);
});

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
        ['overlay-role-request', 'entropia-flow-client', true],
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
