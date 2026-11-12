import { describe, expect, it } from 'bun:test';
import { StandaloneAlarm } from './standaloneAlarm';

function makeClock() {
    let time = 0;
    let nextId = 0;
    const timers = new Map<number, { at: number; run: () => void }>();
    return {
        now: () => time,
        setTimeout: (run: () => void, delay: number) => {
            const id = ++nextId;
            timers.set(id, { at: time + delay, run });
            return id as unknown as ReturnType<typeof setTimeout>;
        },
        clearTimeout: (id: ReturnType<typeof setTimeout>) => { timers.delete(id as unknown as number); },
        advance: async (ms: number) => {
            time += ms;
            for (const [id, timer] of [...timers]) {
                if (timer.at <= time) {
                    timers.delete(id);
                    timer.run();
                    await Promise.resolve();
                }
            }
        },
    };
}

describe('standalone alarm', () => {
    it('reschedules only while its callback requests it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const clock = makeClock();
        const alarm = new StandaloneAlarm(clock);
        let calls = 0;
        alarm.listen(async () => ++calls < 2);

        // ============================================================================
        // ACT
        // ============================================================================
        await alarm.start(60);
        await clock.advance(60_000);
        const activeAfterFirst = await alarm.isActive();
        await clock.advance(60_000);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(2);
        expect(activeAfterFirst).toBe(true);
        expect(await alarm.isActive()).toBe(false);
    });

    it('does not fire early for backoffs longer than the platform timer limit', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const clock = makeClock();
        const alarm = new StandaloneAlarm(clock);
        let calls = 0;
        alarm.listen(async () => { calls++; return false; });
        await alarm.start(365 * 24 * 60 * 60);

        // ============================================================================
        // ACT
        // ============================================================================
        await clock.advance(2_147_483_647);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toBe(0);
        expect(await alarm.isActive()).toBe(true);
    });

    it('does not restart after cancellation while a callback is pending', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const clock = makeClock();
        const alarm = new StandaloneAlarm(clock);
        let finish!: (repeat: boolean) => void;
        alarm.listen(() => new Promise(resolve => { finish = resolve; }));
        await alarm.start(1);
        await clock.advance(1000);

        // ============================================================================
        // ACT
        // ============================================================================
        await alarm.end();
        finish(true);
        await Promise.resolve();
        await clock.advance(1000);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(await alarm.isActive()).toBe(false);
    });
});

it('reports the scheduled timestamp and clears it on cancellation', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const clock = makeClock();
    const alarm = new StandaloneAlarm(clock);
    // ============================================================================
    // ACT
    // ============================================================================
    await alarm.start(60);
    const scheduled = await alarm.getScheduledTime();
    await alarm.end();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(scheduled).toBe(60000);
    expect(await alarm.getScheduledTime()).toBeUndefined();
});
