import { describe, expect, it } from 'bun:test';
import { RelayRecovery } from './relayRecovery';

describe('relay recovery', () => {
    it('reproduces the old reconnect loop without a relay restart', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const legacyConnectionFailed = () => false;
        // ============================================================================
        // ACT
        // ============================================================================
        const restarts = Array.from({ length: 6 }, legacyConnectionFailed);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restarts).toEqual([false, false, false, false, false, false]);
    });
    it('restarts after every three consecutive failures', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const recovery = new RelayRecovery();
        // ============================================================================
        // ACT
        // ============================================================================
        const restarts = Array.from({ length: 6 }, () => recovery.connectionFailed());
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restarts).toEqual([false, false, true, false, false, true]);
    });
    it('resets failures on successful connection', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const recovery = new RelayRecovery();
        recovery.connectionFailed();
        recovery.connectionFailed();
        // ============================================================================
        // ACT
        // ============================================================================
        recovery.connected();
        const restarts = Array.from({ length: 3 }, () => recovery.connectionFailed());
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restarts).toEqual([false, false, true]);
    });
});
