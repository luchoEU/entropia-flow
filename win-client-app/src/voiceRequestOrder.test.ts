import { describe, expect, it } from 'bun:test';
import { VoiceRequestOrder } from './voiceRequestOrder';

describe('voice request ordering', () => {
    it('rejects a late edit after cancellation without cancelling a newer edit', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const order = new VoiceRequestOrder();

        // ============================================================================
        // ACT
        // ============================================================================
        const earlyCancel = order.cancel('session', 2);
        const staleEdit = order.begin('session', 1);
        const newerEdit = order.begin('session', 3);
        const oldCancel = order.cancel('session', 2);
        const currentCancel = order.cancel('session', 4);
        const latest = order.begin('session', 7);
        order.finish('session', 7);
        const delayed = order.begin('session', 6);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([earlyCancel, staleEdit, newerEdit, oldCancel, currentCancel, latest, delayed]).toEqual([false, false, true, false, true, true, false]);
    });
});
