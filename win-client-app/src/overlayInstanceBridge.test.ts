import { describe, expect, it } from 'bun:test';
import { requestOverlayResult, type OverlayRequestTransport } from './overlayInstanceBridge';
import { OverlayCommandQueue } from '../../chrome-extension/src/stream/overlayCommandQueue';

describe('overlay request acknowledgement', () => {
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
