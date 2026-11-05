import { describe, expect, it } from 'bun:test';
import { StandaloneRefresh } from './standaloneRefresh';
import { StandaloneAlarm } from './standaloneAlarm';
import { ERROR_425, STRING_PLEASE_LOG_IN } from '../../chrome-extension/src/common/const';
import type { Inventory } from '../../chrome-extension/src/common/state';

function fixture(initialDeadline: number | undefined = 60_000) {
    let time = 0;
    let deadline: number | undefined = initialDeadline;
    const scheduled: number[] = [];
    const saved: Inventory[] = [];
    const statuses: string[] = [];
    const alarm = {
        listen: (_callback: () => Promise<boolean>) => {},
        start: async (seconds: number) => { scheduled.push(seconds); },
        end: async () => true,
        getTimeLeft: async () => undefined,
        isActive: async () => true,
    };
    return {
        saved, statuses, scheduled,
        advance: (seconds: number) => { time += seconds * 1000; },
        make: (request: (signal: AbortSignal) => Promise<Inventory>) => new StandaloneRefresh({
            alarm, request, now: () => time,
            save: async inventory => { saved.push(inventory); },
            onStatus: status => { statuses.push(status); },
            loadDeadline: async () => deadline,
            saveDeadline: async value => { deadline = value; },
        }),
    };
}

describe('standalone inventory refresh', () => {
    it('automatically requests the first inventory when the initial timer expires', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let time = 0;
        let fire!: () => void;
        let timerCount = 0;
        let scheduledAgain!: () => void;
        const rescheduled = new Promise<void>(resolve => { scheduledAgain = resolve; });
        const alarm = new StandaloneAlarm({
            now: () => time,
            setTimeout: callback => {
                fire = callback;
                if (++timerCount === 2) scheduledAgain();
                return timerCount as unknown as ReturnType<typeof setTimeout>;
            },
            clearTimeout: () => {},
        });
        const saved: Inventory[] = [];
        const statuses: string[] = [];
        const refresh = new StandaloneRefresh({
            alarm, now: () => time,
            request: async () => ({ itemlist: [], meta: { date: 1 } }),
            save: async inventory => { saved.push(inventory); },
            onStatus: status => { statuses.push(status); },
            loadDeadline: async () => 60_000,
        });
        await refresh.start(60);

        // ============================================================================
        // ACT
        // ============================================================================
        time += 60_000;
        fire();
        await rescheduled;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved).toHaveLength(1);
        expect(statuses).toContain('refreshing');
        expect(statuses.at(-1)).toBe('connected');
        await refresh.stop();
    });

    it('refreshes immediately after startup when no prior deadline applies', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture(0);
        let calls = 0;
        const refresh = f.make(async () => { calls++; return { itemlist: [], meta: { date: 1 } }; });

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.start(60);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(1);
        expect(f.saved).toHaveLength(1);
        expect(f.statuses).toContain('refreshing');
        expect(f.scheduled.at(-1)).toBe(60);
        await refresh.stop();
    });

    it('reports only an actual scheduled deadline and clears it while paused', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let now = 1_000;
        const events: Array<{ status: string; next?: number }> = [];
        const alarm = { listen: () => {}, start: async () => {}, end: async () => true, getTimeLeft: async () => undefined, isActive: async () => true };
        const refresh = new StandaloneRefresh({ alarm, now: () => now, loadDeadline: async () => 10_000,
            request: async () => ({ itemlist: [], meta: { date: now } }), save: async () => {},
            onStatus: (status, _message, next) => events.push({ status, next }) });

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.start(60);
        const waiting = events.at(-1);
        now = 10_000;
        await refresh.refresh();
        const connected = events.at(-1);
        await refresh.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(waiting).toEqual({ status: 'waiting', next: 10_000 });
        expect(connected).toEqual({ status: 'connected', next: 70_000 });
        expect(events.at(-1)).toEqual({ status: 'paused', next: undefined });
    });

    it('persists the minimum wait before the first request so interruption cannot bypass it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture(0);
        let finish!: (inventory: Inventory) => void;
        let started!: () => void;
        const requestStarted = new Promise<void>(resolve => { started = resolve; });
        const first = f.make(() => { started(); return new Promise(resolve => { finish = resolve; }); });

        // ============================================================================
        // ACT
        // ============================================================================
        const starting = first.start(60);
        await requestStarted;
        const stopping = first.stop();
        finish({ itemlist: [], meta: { date: 1 } });
        await Promise.all([starting, stopping]);
        let calls = 0;
        const restarted = f.make(async () => { calls++; return { itemlist: [], meta: { date: 2 } }; });
        await restarted.start(60);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(0);
        expect(f.scheduled.at(-1)).toBe(60);
        await restarted.stop();
    });

    it('does not schedule or display a countdown after authentication expires', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: Array<{ status: string; next?: number }> = [];
        const alarm = { listen: () => {}, start: async () => {}, end: async () => true, getTimeLeft: async () => undefined, isActive: async () => false };
        const refresh = new StandaloneRefresh({ alarm, now: () => 0,
            request: async () => ({ log: { class: 'error', message: STRING_PLEASE_LOG_IN }, meta: { date: 1 } }),
            save: async () => {}, onStatus: (status, _message, next) => events.push({ status, next }) });

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.start(60);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events.at(-1)).toEqual({ status: 'sign-in-required', next: undefined });
        await refresh.stop();
    });

    it('retains the access-blocked error without scheduling another refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture(0);
        const refresh = f.make(async () => ({ log: { class: 'error', message: ERROR_425 }, meta: { date: 1 }, waitSeconds: 31536000 }));

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.start(60);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(f.statuses.at(-1)).toBe('error');
        expect(f.scheduled).toHaveLength(0);
        await refresh.stop();
    });

    it('does not make a request when the initial wait cannot be saved', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let calls = 0; const events: Array<{ status: string; next?: number }> = [];
        const alarm = { listen: () => {}, start: async () => {}, end: async () => true, getTimeLeft: async () => undefined, isActive: async () => false };
        const refresh = new StandaloneRefresh({ alarm, now: () => 0, saveDeadline: async () => { throw new Error('Storage failed'); },
            request: async () => { calls++; return { itemlist: [], meta: { date: 1 } }; }, save: async () => {},
            onStatus: (status, _message, next) => events.push({ status, next }) });

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.start(60);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(0);
        expect(events.at(-1)).toEqual({ status: 'error', next: undefined });
    });

    it('does not restart monitoring when paused during deadline loading', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let finish!: (deadline: number | undefined) => void;
        let started!: () => void;
        const loading = new Promise<void>(resolve => { started = resolve; });
        let calls = 0;
        const alarm = { listen: () => {}, start: async () => {}, end: async () => true, getTimeLeft: async () => undefined, isActive: async () => false };
        const refresh = new StandaloneRefresh({ alarm, now: () => 0, loadDeadline: () => { started(); return new Promise(resolve => { finish = resolve; }); },
            request: async () => { calls++; return { itemlist: [], meta: { date: 1 } }; }, save: async () => {}, onStatus: () => {} });

        // ============================================================================
        // ACT
        // ============================================================================
        const starting = refresh.start(60);
        await loading;
        await refresh.stop();
        finish(undefined);
        await starting;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(0);
    });

    it('does not start a refresh when paused while startup is stopping the previous alarm', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void; let entered!: () => void; let ends = 0; let calls = 0;
        const enteredEnd = new Promise<void>(resolve => { entered = resolve; });
        const pendingEnd = new Promise<void>(resolve => { release = resolve; });
        const alarm = { listen: () => {}, start: async () => {}, end: async () => { if (++ends === 1) { entered(); await pendingEnd; } return true; }, getTimeLeft: async () => undefined, isActive: async () => false };
        const refresh = new StandaloneRefresh({ alarm, now: () => 0, request: async () => { calls++; return { itemlist: [], meta: { date: 1 } }; }, save: async () => {}, onStatus: () => {} });

        // ============================================================================
        // ACT
        // ============================================================================
        const starting = refresh.start(60);
        await enteredEnd;
        await refresh.stop();
        release(); await starting;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(0);
    });

    it('retains a server backoff after the refresh service is recreated', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const first = f.make(async () => ({ log: { class: 'error', message: 'Too many requests' }, meta: { date: 1 }, waitSeconds: 3600 }));
        await first.start(60);
        f.advance(60);
        await first.refresh();
        await first.stop();
        f.advance(60);
        let calls = 0;
        const restarted = f.make(async () => { calls++; return { itemlist: [], meta: { date: 1 } }; });

        // ============================================================================
        // ACT
        // ============================================================================
        await restarted.start(60);
        await restarted.refresh();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(0);
        expect(f.scheduled.at(-1)).toBe(3540);
    });

    it('waits for the existing minimum before saving a valid refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        let calls = 0;
        const refresh = f.make(async () => { calls++; return { itemlist: [], meta: { date: 1 } }; });

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.start(120);
        await refresh.refresh();
        f.advance(60);
        await refresh.refresh();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(1);
        expect(f.saved).toHaveLength(1);
        expect(f.statuses.at(-1)).toBe('connected');
        expect(f.scheduled.at(-1)).toBe(120);
    });

    it('keeps data intact and applies a longer server backoff', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const refresh = f.make(async () => ({ log: { class: 'error', message: 'Too many requests' }, meta: { date: 1 }, waitSeconds: 3600 }));
        await refresh.start(60);
        f.advance(60);

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.refresh();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(f.saved).toHaveLength(0);
        expect(f.statuses.at(-1)).toBe('error');
        expect(f.scheduled.at(-1)).toBe(3600);
    });

    it('uses the extension manual-refresh wait after a manual request', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const refresh = f.make(async () => ({ itemlist: [], meta: { date: 1 } }));
        await refresh.start(60);
        f.advance(60);

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.refresh(true);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(f.scheduled.at(-1)).toBe(360);
    });

    it('does not bypass a server backoff when monitoring is paused or the interval changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const refresh = f.make(async () => ({ log: { class: 'error', message: 'Too many requests' }, meta: { date: 1 }, waitSeconds: 3600 }));
        await refresh.start(60);
        f.advance(60);
        await refresh.refresh();

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.stop();
        f.advance(60);
        await refresh.start(120);
        await refresh.setInterval(180);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(f.scheduled.at(-1)).toBe(3540);
    });

    it('stops refreshes after a confirmed authentication error', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        let calls = 0;
        const refresh = f.make(async () => { calls++; return { log: { class: 'error', message: STRING_PLEASE_LOG_IN }, meta: { date: 1 } }; });
        await refresh.start(60);
        f.advance(60);

        // ============================================================================
        // ACT
        // ============================================================================
        await refresh.refresh();
        await refresh.refresh();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(1);
        expect(f.saved).toHaveLength(0);
        expect(f.statuses.at(-1)).toBe('sign-in-required');
    });

    it('ignores a late response after stopping', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        let finish!: (inventory: Inventory) => void;
        let signal!: AbortSignal;
        let started!: () => void;
        const requestStarted = new Promise<void>(resolve => { started = resolve; });
        const refresh = f.make(s => { signal = s; started(); return new Promise(resolve => { finish = resolve; }); });
        await refresh.start(60);
        f.advance(60);
        const pending = refresh.refresh();
        await requestStarted;

        // ============================================================================
        // ACT
        // ============================================================================
        const stopping = refresh.stop();
        finish({ itemlist: [], meta: { date: 1 } });
        await Promise.all([pending, stopping]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(signal.aborted).toBe(true);
        expect(f.saved).toHaveLength(0);
        expect(f.statuses.at(-1)).toBe('paused');
    });

    it('shares a single in-flight refresh between callers', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        let calls = 0;
        let finish!: (inventory: Inventory) => void;
        let started!: () => void;
        const requestStarted = new Promise<void>(resolve => { started = resolve; });
        const refresh = f.make(() => { calls++; started(); return new Promise(resolve => { finish = resolve; }); });
        await refresh.start(60);
        f.advance(60);

        // ============================================================================
        // ACT
        // ============================================================================
        const first = refresh.refresh();
        const second = refresh.refresh();
        await requestStarted;
        finish({ itemlist: [], meta: { date: 1 } });
        await Promise.all([first, second]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(1);
        expect(f.saved).toHaveLength(1);
    });
});
