import { describe, expect, it } from 'bun:test';
import { runCraftingReader, type CraftingReading } from './craftingReader';

describe('automatic crafting reader', () => {
    it('detects first, reads sequentially each second, and redetects after failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const controller = new AbortController(), calls: string[] = [], delays: number[] = [], states: boolean[] = [], published: string[] = [];
        const value: CraftingReading = { blueprint: 'Widget Blueprint', results: [] };
        let clock = 0, reads = 0;
        const adapter = { detect: async () => { calls.push('detect'); clock += 200; return value; }, read: async () => { calls.push('read'); clock += 300; if (++reads === 1) throw new Error('moved'); return value; } };
        // ============================================================================
        // ACT
        // ============================================================================
        await runCraftingReader(adapter, controller.signal, async result => { published.push(result.blueprint); }, state => states.push(state), async (_signal, ms) => { delays.push(ms); clock += ms; if (delays.length === 4) controller.abort(); }, () => clock);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toEqual(['detect', 'read', 'detect', 'read']);
        expect(delays).toEqual([800, 700, 800, 700]);
        expect(states).toContain(true);
        expect(states).toContain(false);
        expect(published).toEqual(['Widget Blueprint', 'Widget Blueprint']);
    });
});
