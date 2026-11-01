import { describe, expect, it } from 'bun:test';
import { CloneOutcomeUnknown, OverviewClone } from './overviewClone';

describe('read-only overview cloning', () => {
    it('creates and opens one editable copy despite repeated activation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: string[] = [];
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const controller = new OverviewClone(async () => { calls.push('clone'); await gate; return 'copy'; }, async id => { calls.push(`open:${id}`); }, () => {}, () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        const first = controller.run();
        await controller.run();
        release(); await first;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toEqual(['clone', 'open:copy']);
    });
    it('reports a clone failure and does not open an overview', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        const controller = new OverviewClone(async () => { throw new Error('storage failed'); }, async () => { events.push('open'); }, message => events.push(message), () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        await controller.run();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['Could not clone the layout: storage failed']);
    });
    it('reports that the copy exists if opening it fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        const controller = new OverviewClone(async () => 'copy', async () => { throw new Error('window failed'); }, message => events.push(message), busy => events.push(`busy:${busy}`));
        // ============================================================================
        // ACT
        // ============================================================================
        await controller.run();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['busy:true', 'The copy was created but its overview could not be opened. Open it from layout management. window failed', 'busy:false']);
    });
    it('reports an unconfirmed result without claiming that cloning failed', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const messages: string[] = [];
        const controller = new OverviewClone(async () => { throw new CloneOutcomeUnknown('Check layout management before retrying.'); }, async () => {}, message => messages.push(message), () => {});
        // ============================================================================
        // ACT
        // ============================================================================
        await controller.run();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(messages).toEqual(['Check layout management before retrying.']);
    });
});
