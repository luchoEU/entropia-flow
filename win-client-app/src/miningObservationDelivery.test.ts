import { describe, expect, it } from 'bun:test';
import { MiningObservationDelivery } from './miningObservationDelivery';

describe('mining observation delivery', () => {
    it('waits for persistence acknowledgement and ignores unrelated replies', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const sent: unknown[] = [];
        const delivery = new MiningObservationDelivery((id, attempt) => { sent.push({ id, attempt }); }, () => 'request');
        const attempt = { id: 'drop', startedAt: 1, outcome: 'pending' as const };
        let completed = false;
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = delivery.deliver(attempt).then(() => { completed = true; });
        delivery.acknowledge('other');
        await Promise.resolve();
        const before = completed;
        delivery.acknowledge('request');
        await pending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toBe(false);
        expect(completed).toBe(true);
        expect(sent).toEqual([{ id: 'request', attempt }]);
    });
    it('rejects on disconnect so the observer can retry', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const delivery = new MiningObservationDelivery(() => {}, () => 'request');
        const pending = delivery.deliver({ id: 'drop', startedAt: 1, outcome: 'pending' });
        // ============================================================================
        // ACT
        // ============================================================================
        delivery.disconnect();
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toThrow('disconnected');
    });
    it('reports a rejected persistence request to the retrying observer', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const delivery = new MiningObservationDelivery(() => {}, () => 'request');
        const pending = delivery.deliver({ id: 'drop', startedAt: 1, outcome: 'pending' });
        // ============================================================================
        // ACT
        // ============================================================================
        delivery.acknowledge('request', 'storage failed');
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toThrow('storage failed');
    });

    it('rejects an unconfirmed send so it can be retried', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const delivery = new MiningObservationDelivery(() => {}, () => 'request', 1);
        // ============================================================================
        // ACT
        // ============================================================================
        const pending = delivery.deliver({ id: 'drop', startedAt: 1, outcome: 'pending' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toThrow('did not confirm');
    });

});
