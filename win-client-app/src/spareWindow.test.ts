import { describe, expect, it } from 'bun:test';
import { SpareWindow, parseMacMemory, parseWindowsMemory, spareWanted, type MemoryReading } from './spareWindow';

function setup(memory: MemoryReading | undefined = { available: 50, critical: false }) {
    const state = { memory, signature: 'a', alive: true, answers: true, openFails: false, now: 0, ids: 0 };
    const opened: string[] = [], killed: number[] = [], shown: number[] = [], published: string[][] = [], prepared: string[] = [], released: string[] = [];
    const spare = new SpareWindow({
        memory: async () => { if (!state.memory) throw new Error('unavailable'); return state.memory; },
        signature: async () => state.signature,
        open: async id => { if (state.openFails) throw new Error('no window'); opened.push(id); },
        publish: async ids => { published.push(ids); },
        prepare: async id => { prepared.push(id); },
        release: id => { released.push(id); },
        show: async pid => { shown.push(pid); },
        waitShown: async () => state.answers,
        alive: async () => state.alive,
        kill: async pid => { killed.push(pid); },
        newId: () => `spare-${++state.ids}`,
        now: () => state.now,
        later: () => {},
        log: () => {},
    });
    const ready = async (pid = 10) => { await spare.check(); spare.identify(pid, opened.at(-1)!); };
    return { spare, state, opened, killed, shown, published, prepared, released, ready };
}

describe('spare window memory rule', () => {
    for (const [available, critical, creates, keeps] of [[25, false, true, true], [24, false, false, true], [15, false, false, true], [14, false, false, false], [80, true, false, false]] as const) {
        it(`with ${available}% available${critical ? ' and critical pressure' : ''}: creates ${creates}, keeps ${keeps}`, async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const empty = setup({ available, critical });
            const existing = setup();
            await existing.ready();
            existing.state.memory = { available, critical };

            // ============================================================================
            // ACT
            // ============================================================================
            await empty.spare.check();
            await existing.spare.check();

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(empty.opened.length).toBe(creates ? 1 : 0);
            expect(existing.killed).toEqual(keeps ? [] : [10]);
        });
    }

    it('closes the spare when the memory check fails', async () => {
        // ARRANGE
        const test = setup();
        await test.ready();
        test.state.memory = undefined;

        // ACT
        await test.spare.check();

        // ASSERT
        expect(test.killed).toEqual([10]);
        expect(test.opened.length).toBe(1);
    });

    it('reads the platform memory reports', () => {
        // ARRANGE
        const mac = '33\n4\n';
        const windows = '4194304 16777216\r\n';

        // ACT
        const readings = [parseMacMemory(mac), parseWindowsMemory(windows)];

        // ASSERT
        expect(readings).toEqual([{ available: 33, critical: true }, { available: 25, critical: false }]);
        expect(() => parseMacMemory('')).toThrow();
        expect(() => parseWindowsMemory('error')).toThrow();
    });
});

describe('hidden spare lifetime', () => {
    it('stays only while the main client keeps listing it', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const record = JSON.stringify({ time: 100000, launchIds: ['spare-1'] });

        // ============================================================================
        // ACT
        // ============================================================================
        const results = [spareWanted(record, 'spare-1', 100000), spareWanted(record, 'spare-2', 100000), spareWanted(record, 'spare-1', 141000)];

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual([true, false, false]);
    });
});

describe('spare window use', () => {
    it('shows a ready spare once, so a repeated activation opens normally', async () => {
        // ARRANGE
        const test = setup();
        await test.ready();

        // ACT
        const results = await Promise.all([test.spare.activate(), test.spare.activate()]);

        // ASSERT
        expect(results).toEqual([true, false]);
        expect(test.shown).toEqual([10]);
        expect(test.killed).toEqual([]);
    });

    it('does not use a spare that has not identified itself', async () => {
        // ARRANGE
        const test = setup();
        await test.spare.check();

        // ACT
        const used = await test.spare.activate();

        // ASSERT
        expect(used).toBe(false);
        expect(test.shown).toEqual([]);
    });

    it('discards a spare that does not appear, so only the fallback window opens', async () => {
        // ARRANGE
        const test = setup();
        await test.ready();
        test.state.answers = false;

        // ACT
        const used = await test.spare.activate();

        // ASSERT
        expect(used).toBe(false);
        expect(test.killed).toEqual([10]);
    });

    it('replaces a spare when a creation setting changes', async () => {
        // ARRANGE
        const test = setup();
        await test.ready();
        test.state.signature = 'b';

        // ACT
        await test.spare.check();

        // ASSERT
        expect(test.killed).toEqual([10]);
        expect(test.opened.length).toBe(2);
    });

    it('gives up after three failures in a row', async () => {
        // ARRANGE
        const test = setup();
        test.state.openFails = true;
        for (let i = 0; i < 3; i++) await test.spare.check();
        test.state.openFails = false;

        // ACT
        await test.spare.check();

        // ASSERT
        expect(test.opened).toEqual([]);
    });

    it('discards a spare that never identifies or whose process died', async () => {
        // ARRANGE
        const silent = setup(), dead = setup();
        await silent.spare.check();
        silent.state.now = 31000;
        await dead.ready();
        dead.state.alive = false;

        // ACT
        await silent.spare.check();
        await dead.spare.check();

        // ASSERT
        expect(silent.opened.length).toBe(2);
        expect(dead.opened.length).toBe(2);
    });

    it('closes the spare on shutdown and never creates another', async () => {
        // ARRANGE
        const test = setup();
        await test.ready();

        // ACT
        await test.spare.stop();
        await test.spare.check();

        // ASSERT
        expect(test.killed).toEqual([10]);
        expect(test.opened.length).toBe(1);
        expect(test.published.at(-1)).toEqual([]);
    });

    it('claims the identification of a discarded spare and closes it', async () => {
        // ARRANGE
        const test = setup();
        await test.spare.check();
        await test.spare.stop();

        // ACT
        const claimed = test.spare.identify(12, 'spare-1');
        const other = test.spare.identify(13, 'ordinary-launch');

        // ASSERT
        expect(claimed).toBe(true);
        expect(other).toBe(false);
        expect(test.killed).toEqual([12]);
    });
});

describe('spare window menu data', () => {
    it('is prepared for a new spare and kept when the spare is shown', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const test = setup();
        await test.ready();

        // ============================================================================
        // ACT
        // ============================================================================
        await test.spare.activate();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(test.prepared).toEqual(['spare-1']);
        expect(test.released).toEqual([]);
    });

    it('is released when the spare is closed or does not appear', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const closed = setup();
        await closed.ready();
        const silent = setup();
        await silent.ready();
        silent.state.answers = false;

        // ============================================================================
        // ACT
        // ============================================================================
        await closed.spare.stop();
        await silent.spare.activate();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(closed.released).toEqual(['spare-1']);
        expect(silent.released).toEqual(['spare-1']);
    });
});
