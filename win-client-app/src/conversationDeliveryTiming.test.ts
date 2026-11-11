import { describe, expect, it } from 'bun:test';
import { recordConversationDelivery } from './conversationDeliveryTiming';

describe('conversation delivery timing', () => {
    it('records correlated boundaries without conversation text or credentials', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previousNeutralino = (globalThis as any).Neutralino, previousOs = (globalThis as any).NL_OS;
        const records: string[] = [];
        (globalThis as any).NL_OS = 'Linux';
        (globalThis as any).Neutralino = { storage: { getData: async () => undefined, setData: async (_key: string, value: string) => { try { const item = JSON.parse(value); if (item.source === 'conversation delivery' && item.requestId === '11111111-1111-4111-8111-111111111111') records.push(value); } catch {} } } };
        const payload = { id: 'layout', input: 'private message', apiKey: 'secret', timing: { requestId: '11111111-1111-4111-8111-111111111111', submittedAt: 50 } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            recordConversationDelivery(payload, 'sender-queue-start', { at: 100, count: 2 });
            recordConversationDelivery(payload, 'main-read-complete', { at: 200, path: 'storage' });
            for (let i = 0; i < 200 && records.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 2));
            recordConversationDelivery(payload, 'sender-complete', { at: 300, path: 'direct' });
            for (let i = 0; i < 200 && records.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 2));
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(records).toHaveLength(3);
            const data = [JSON.parse(records.find(record => JSON.parse(record).origin === 'main')!), JSON.parse(records.at(-1)!)];
            expect(data).toEqual([{ source: 'conversation delivery', requestId: payload.timing.requestId, origin: 'main', events: { 'main-read-complete': { at: 200, path: 'storage' } } }, { source: 'conversation delivery', requestId: payload.timing.requestId, origin: 'sender', events: { 'sender-queue-start': { at: 100, count: 2 }, 'sender-complete': { at: 300, path: 'direct' } } }]);
            expect(records.join('')).not.toContain('private message'); expect(records.join('')).not.toContain('secret');
        } finally { (globalThis as any).Neutralino = previousNeutralino; (globalThis as any).NL_OS = previousOs; }
    });
});
