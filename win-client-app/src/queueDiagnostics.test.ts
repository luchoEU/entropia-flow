import { describe, expect, it } from 'bun:test';
import { DiagnosticQueue, type QueueRecord } from '../../chrome-extension/src/stream/queueDiagnostics';

describe('backend queue diagnostics', () => {
    it('records a stalled save and the independent registration waiting behind it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records: QueueRecord[] = [];
        let now = 0, release!: () => void, entered!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const ready = new Promise<void>(resolve => { entered = resolve; });
        const queue = new DiagnosticQueue('overlay-mutation', () => record => records.push(record), () => now, 10);
        // ============================================================================
        // ACT
        // ============================================================================
        const save = queue.run('change-state', async step => step('overlay-save', async () => { entered(); await gate; }));
        await ready;
        const registration = queue.run('register', async () => {});
        now = 500;
        await new Promise(resolve => setTimeout(resolve, 20));
        release(); await Promise.all([save, registration]); await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(records.some(record => record.category === 'change-state' && record.state === 'pending' && record.activeStep === 'overlay-save')).toBe(true);
        expect(records.some(record => record.category === 'register' && record.state === 'pending' && record.blockedBy === 'change-state' && record.waitMs === 500)).toBe(true);
        expect(records.some(record => record.category === 'change-state' && record.state === 'complete' && record.steps['overlay-save'] === 500)).toBe(true);
    });

    it('continues after an operation fails without recording its error', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records: QueueRecord[] = [];
        const queue = new DiagnosticQueue('standalone-storage', () => record => records.push(record));
        // ============================================================================
        // ACT
        // ============================================================================
        const failure = queue.run('overlay-save', async () => { throw new Error('private data'); });
        const next = queue.run('register', async () => 42);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(failure).rejects.toThrow('private data');
        expect(await next).toBe(42);
        await Promise.resolve();
        expect(records.some(record => record.state === 'failed')).toBe(true);
        expect(JSON.stringify(records)).not.toContain('private data');
    });
});
