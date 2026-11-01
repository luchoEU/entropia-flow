import { describe, expect, it } from 'bun:test';
import { dispatchMacMenuCommand, menuAvailability } from './macMenu';

describe('Mac menu state', () => {
    it('enables commands only while the main client heartbeat is current', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const now = 10000;
        const signedOut = JSON.stringify({ time: 9000, signIn: true });
        const stale = JSON.stringify({ time: 4000, signIn: true });
        // ============================================================================
        // ACT
        // ============================================================================
        const active = menuAvailability(signedOut, now);
        const disconnected = menuAvailability(stale, now);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(active).toEqual({ available: true, signIn: true });
        expect(disconnected).toEqual({ available: false, signIn: false });
        expect(menuAvailability('{', now)).toEqual({ available: false, signIn: false });
        expect(menuAvailability(JSON.stringify({ time: 10001, signIn: true }), now).available).toBe(false);
    });
    it('routes only known Mac commands to the main client handler', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const received: string[] = [];
        const run = async (command: string) => { received.push(command); };
        // ============================================================================
        // ACT
        // ============================================================================
        for (const command of ['NEW', 'SETTINGS', 'SIGN_IN', 'VERSION', 'QUIT']) await dispatchMacMenuCommand('Darwin', command, run);
        const unknown = await dispatchMacMenuCommand('Darwin', 'DELETE', run);
        const windows = await dispatchMacMenuCommand('Windows', 'QUIT', run);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(received).toEqual(['NEW', 'SETTINGS', 'SIGN_IN', 'VERSION', 'QUIT']);
        expect(unknown).toBe(false);
        expect(windows).toBe(false);
    });
});
