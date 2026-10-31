import { describe, expect, it } from 'bun:test';
import { StandaloneRefresh } from './standaloneRefresh';
import { StandaloneAlarm } from './standaloneAlarm';
import { STRING_PLEASE_LOG_IN } from '../../chrome-extension/src/common/const';
import type { Inventory } from '../../chrome-extension/src/common/state';

function fixture() {
    let time = 0;
    let deadline: number | undefined;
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
        const refresh = f.make(s => { signal = s; return new Promise(resolve => { finish = resolve; }); });
        await refresh.start(60);
        f.advance(60);
        const pending = refresh.refresh();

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
        const refresh = f.make(() => { calls++; return new Promise(resolve => { finish = resolve; }); });
        await refresh.start(60);
        f.advance(60);

        // ============================================================================
        // ACT
        // ============================================================================
        const first = refresh.refresh();
        const second = refresh.refresh();
        finish({ itemlist: [], meta: { date: 1 } });
        await Promise.all([first, second]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(1);
        expect(f.saved).toHaveLength(1);
    });
});
