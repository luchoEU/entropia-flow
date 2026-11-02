import { describe, expect, it } from 'bun:test';
import { CloneOutcomeUnknown, OverviewClone, decideOverlayCloneSwitch, overlayCloneSwitchKey } from './overviewClone';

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
        expect(events).toEqual(['busy:true', 'The copy was created but its Definition could not be opened. Open it from layout management. window failed', 'busy:false']);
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
    it('switches the associated overlay and closes the original only after the copy is ready', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        const controller = new OverviewClone(async () => { events.push('clone'); return 'copy'; }, async id => { events.push(`open:${id}`); }, message => events.push(message), () => {}, async id => { events.push(`select:${id}`); }, async () => { events.push('close'); });
        // ============================================================================
        // ACT
        // ============================================================================
        await controller.run();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['clone', 'open:copy', 'select:copy', 'close']);
    });
    it('keeps the original open and reports the existing copy when selection fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        const controller = new OverviewClone(async () => 'copy', async () => {}, message => events.push(message), () => {}, async () => { throw new Error('overlay unavailable'); }, async () => { events.push('close'); });
        // ============================================================================
        // ACT
        // ============================================================================
        await controller.run();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toHaveLength(1);
        expect(events[0]).toContain('copy');
        expect(events[0]).toContain('overlay unavailable');
    });

    it('targets only the associated overlay and never replaces a changed selection', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const request = { sourceId: 'original', id: 'copy' };
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = decideOverlayCloneSwitch(request, 'original', false);
        const ready = decideOverlayCloneSwitch(request, 'original', true);
        const changed = decideOverlayCloneSwitch(request, 'different', true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(pending).toBe('pending'); expect(ready).toBe('select'); expect(changed).toBe('changed');
        expect(overlayCloneSwitchKey(100)).not.toBe(overlayCloneSwitchKey(101));
    });

});
