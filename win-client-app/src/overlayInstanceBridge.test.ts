import { describe, expect, it } from 'bun:test';
import { OverlayResultWake, readOverlayResult, requestOverlayResult, type OverlayRequestTransport } from './overlayInstanceBridge';

it('recognizes an absent acknowledgement after a native file read error', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const failure = { code: 'NE_FS_FILRDER' };
    const storage = { getData: async () => { throw failure; }, getKeys: async () => [] as string[] };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await readOverlayResult('ct-r-request', storage).catch(error => error);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toMatchObject({ code: 'NE_ST_NOSTKEX' });
});

it('preserves a native read failure when the acknowledgement exists', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const failure = { code: 'NE_FS_FILRDER' };
    const storage = { getData: async () => { throw failure; }, getKeys: async () => ['ct-r-request'] };
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await readOverlayResult('ct-r-request', storage).catch(error => error);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result).toBe(failure);
});
import { OverlayCommandQueue } from '../../chrome-extension/src/stream/overlayCommandQueue';

it('identifies a command waiting behind another command for the same overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const previous = (globalThis as any).__flowQueueDiagnostic;
    const records: any[] = [];
    (globalThis as any).__flowQueueDiagnostic = (record: unknown) => records.push(record);
    const queue = new OverlayCommandQueue();
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { entered = resolve; });
    // ============================================================================
    // ACT
    // ============================================================================
    try {
        const first = queue.run('register-overlay', async () => { entered(); await gate; }, 'private-overlay');
        await ready;
        const second = queue.run('change-state', async () => {}, 'private-overlay');
        await new Promise(resolve => setTimeout(resolve, 270));
        release(); await Promise.all([first, second]); await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(records.some(record => record.category === 'change-state' && record.blockedBy === 'register-overlay' && record.waitMs >= 250)).toBe(true);
        expect(JSON.stringify(records)).not.toContain('private-overlay');
    } finally { release(); (globalThis as any).__flowQueueDiagnostic = previous; }
});

it('lets independent overlay state updates proceed while preserving per-overlay and barrier order', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const queue = new OverlayCommandQueue();
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    // ============================================================================
    // ACT
    // ============================================================================
    const first = queue.run('register-overlay', async () => { events.push('a-start'); await gate; events.push('a-end'); }, 'a');
    const same = queue.run('change-state', async () => { events.push('a-state'); }, 'a');
    const other = queue.run('change-state', async () => { events.push('b-state'); }, 'b');
    await other;
    const before = [...events];
    const barrier = queue.run('remember-overlay', async () => { events.push('barrier'); });
    const after = queue.run('change-state', async () => { events.push('b-after'); }, 'b');
    release();
    await Promise.all([first, same, barrier, after]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(before).toEqual(['a-start', 'b-state']);
    expect(events).toEqual(['a-start', 'b-state', 'a-end', 'a-state', 'barrier', 'b-after']);
});

it('waits for earlier overlay commands without blocking later independent work', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const queue = new OverlayCommandQueue();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let drained = false, other = false;
    const first = queue.run('change-state', async () => { await gate; }, 'a');
    // ============================================================================
    // ACT
    // ============================================================================
    const drain = queue.drain().then(() => { drained = true; });
    await queue.run('change-state', async () => { other = true; }, 'b');
    const beforeRelease = [other, drained];
    release(); await Promise.all([first, drain]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(beforeRelease).toEqual([true, false]);
    expect(drained).toBe(true);
});

it('orders initialization after its source while leaving unrelated overlays unblocked', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const queue = new OverlayCommandQueue();
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    // ============================================================================
    // ACT
    // ============================================================================
    const source = queue.run('change-state', async () => { events.push('source-start'); await gate; events.push('source-end'); }, 'source');
    const copy = queue.run('initialize-overlay', async () => { events.push('copy'); }, 'target', ['source']);
    const target = queue.run('change-state', async () => { events.push('target'); }, 'target');
    await queue.run('change-state', async () => { events.push('independent'); }, 'other');
    const before = [...events];
    release(); await Promise.all([source, copy, target]);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(before).toEqual(['source-start', 'independent']);
    expect(events).toEqual(['source-start', 'independent', 'source-end', 'copy', 'target']);
});

describe('overlay request acknowledgement', () => {
    it('wakes every concurrent result waiter and ignores duplicate notifications', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const wake = new OverlayResultWake();
        const version = wake.version;
        const first = wake.wait(10000, version), second = wake.wait(10000, version);
        // ============================================================================
        // ACT
        // ============================================================================
        wake.notify();
        wake.notify();
        await Promise.all([first, second]);
        await wake.wait(10000, version);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(wake.version).toBe(version + 2);
    });
    it('retries a stored response immediately when a wake arrives during the read', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const wake = new OverlayResultWake();
        let release!: () => void, entered!: () => void, reads = 0, sleeps = 0, sends = 0;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const started = new Promise<void>(resolve => { entered = resolve; });
        const transport: OverlayRequestTransport = {
            send: async () => { sends++; },
            read: async () => { if (!reads++) { entered(); await gate; throw { code: 'NE_ST_NOSTKEX' }; } return JSON.stringify({ ok: true, result: 'ready' }); },
            remove: async () => {}, sleep: async () => { sleeps++; }, now: () => 0, uuid: () => 'id',
            wakeVersion: () => wake.version, sleepUntilWake: (ms, version) => wake.wait(ms, version),
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'prepare' }, transport);
        await started;
        wake.notify();
        release();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await result).toBe('ready');
        expect(reads).toBe(2);
        expect(sends).toBe(1);
        expect(sleeps).toBe(0);
    });
    it('waits for a complete close acknowledgement after empty and partial reads', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const responses = ['', '{"pend', '{"pending":0}', '{"ok":true}'];
        let time = 0, sends = 0;
        const transport: OverlayRequestTransport = {
            send: async () => { sends++; }, read: async () => responses.shift()!, remove: async () => {},
            sleep: async ms => { time += ms; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        await requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sends).toBe(1);
        expect(time).toBe(300);
    });
    it('reports an unconfirmed close when acknowledgement reads remain incomplete', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let time = 0;
        const transport: OverlayRequestTransport = {
            send: async () => {}, read: async () => '{', remove: async () => {},
            sleep: async ms => { time += ms; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('Could not confirm saving this layout');
        expect(time).toBe(20000);
    });
    it('waits for reconciliation before sending a close blocked by an earlier unknown outcome', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let time = 0, attempts = 0, delivered = 0;
        const transport: OverlayRequestTransport = {
            send: async () => { attempts++; if (time < 300) throw new Error('A previous direct command has an unknown outcome. Reconnect before making another change.'); delivered++; },
            read: async () => JSON.stringify({ ok: true }), remove: async () => {},
            sleep: async ms => { time += ms; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        await requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(attempts).toBe(4);
        expect(delivered).toBe(1);
    });
    it('keeps the close unsent if reconciliation does not complete', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let time = 0, reads = 0;
        const transport: OverlayRequestTransport = {
            send: async () => { throw new Error('A previous direct command has an unknown outcome. Reconnect before making another change.'); },
            read: async () => { reads++; return ''; }, remove: async () => {},
            sleep: async ms => { time += ms; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('Could not reconnect');
        expect(reads).toBe(0);
        expect(time).toBe(20000);
    });
    it('accepts the original close result after direct delivery becomes uncertain', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let sends = 0;
        const transport: OverlayRequestTransport = {
            send: async () => { sends++; throw new Error('The direct command outcome is unknown.'); },
            read: async () => JSON.stringify({ ok: true }), remove: async () => {}, sleep: async () => {}, now: () => 0, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        await requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sends).toBe(1);
    });
    it('reports an unknown close outcome when no original reply arrives', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let time = 0, sends = 0;
        const transport: OverlayRequestTransport = {
            send: async () => { sends++; throw new Error('The direct command outcome is unknown.'); },
            read: async () => { throw { code: 'NE_ST_NOSTKEX' }; }, remove: async () => {},
            sleep: async () => { time += 10000; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('outcome is unknown');
        expect(sends).toBe(1);
    });
    it('waits for the result and removes the reply after success', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: unknown[] = [];
        const removed: string[] = [];
        let reads = 0;
        const transport: OverlayRequestTransport = {
            send: async (type, payload) => { sent.push({ type, payload }); },
            read: async () => { if (!reads++) throw { code: 'NE_ST_NOSTKEX' }; return JSON.stringify({ ok: true, result: { source: 'open' } }); },
            remove: async key => { removed.push(key); }, sleep: async () => {}, now: () => 0, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await requestOverlayResult('request', 'result', { layoutId: 'layout' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toEqual({ source: 'open' });
        expect(sent).toEqual([{ type: 'request', payload: { layoutId: 'layout', requestId: 'id' } }]);
        expect(removed).toEqual(['result-id']);
    });

    it('reports backend errors and removes the reply', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const removed: string[] = [];
        const transport: OverlayRequestTransport = {
            send: async () => {}, read: async () => JSON.stringify({ error: 'Save failed' }),
            remove: async key => { removed.push(key); }, sleep: async () => {}, now: () => 0, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestOverlayResult('request', 'result', {}, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('Save failed');
        expect(removed).toEqual(['result-id']);
    });

    it('reports an unacknowledged request and cleans up', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const removed: string[] = [];
        let time = 0;
        const transport: OverlayRequestTransport = {
            send: async () => {}, read: async () => { throw { code: 'NE_ST_NOSTKEX' }; },
            remove: async key => { removed.push(key); }, sleep: async () => { time += 10000; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestOverlayResult('request', 'result', {}, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('did not confirm');
        expect(removed).toEqual(['result-id']);
    });

    it('identifies an unconfirmed close and leaves it safe to retry', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let time = 0;
        const transport: OverlayRequestTransport = {
            send: async () => {}, read: async () => { throw { code: 'NE_ST_NOSTKEX' }; },
            remove: async () => {}, sleep: async () => { time += 10000; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('Could not confirm saving this layout before closing. Please try again.');
    });

    it('accepts close progress beyond the normal timeout and completes from the same request', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let time = 0, sends = 0;
        const transport: OverlayRequestTransport = {
            send: async () => { sends++; },
            read: async () => JSON.stringify(time >= 30000 ? { ok: true } : { pending: Math.floor(time / 5000) }),
            remove: async () => {}, sleep: async () => { time += 1000; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        await requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(time).toBe(30000);
        expect(sends).toBe(1);
    });

    it('times out if close progress stops', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let time = 0;
        const transport: OverlayRequestTransport = {
            send: async () => {}, read: async () => JSON.stringify({ pending: 1 }), remove: async () => {},
            sleep: async () => { time += 1000; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('Could not confirm saving this layout');
        expect(time).toBe(20000);
    });

    it('bounds the wait even if the client remains alive without completing the save', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let time = 0;
        const transport: OverlayRequestTransport = {
            send: async () => {}, read: async () => JSON.stringify({ pending: time }), remove: async () => {},
            sleep: async () => { time += 1000; }, now: () => time, uuid: () => 'id',
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = requestOverlayResult('overlay-geometry-request', 'og-r', { action: 'remember' }, transport);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('Could not confirm saving this layout');
        expect(time).toBe(120000);
    });
});

describe('overlay command order', () => {
    it('keeps a delayed state update ahead of a close and continues after errors', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const queue = new OverlayCommandQueue();
        let resume!: () => void;
        const gate = new Promise<void>(resolve => { resume = resolve; });
        let state = 'old';
        let remembered = '';
        // ============================================================================
        // ACT
        // ============================================================================
        const update = queue.run('change-state', async () => { await gate; state = 'new'; });
        const close = queue.run('remember-overlay', async () => { remembered = state; });
        resume();
        await Promise.all([update, close]);
        const failure = queue.run('register-overlay', async () => { throw new Error('failed'); });
        await expect(failure).rejects.toThrow('failed');
        await queue.run('remember-overlay', async () => { remembered += '!'; });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(remembered).toBe('new!');
    });
});
