import { describe, expect, it } from 'bun:test';
import { NativeStreamRecovery } from './nativeSocketRecovery';

describe('stream recovery after a native interruption', () => {
    it('restarts only a stream that failed during the interruption', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const recovery = new NativeStreamRecovery();
        // ============================================================================
        // ACT
        // ============================================================================
        recovery.disconnected();
        const healthy = recovery.reconnected();
        recovery.failed();
        const unrelated = recovery.reconnected();
        recovery.disconnected(); recovery.failed();
        const interrupted = recovery.reconnected();
        const repeated = recovery.reconnected();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([healthy, unrelated, interrupted, repeated]).toEqual([false, false, true, false]);
    });
});
