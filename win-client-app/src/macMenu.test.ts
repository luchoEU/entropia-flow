import { describe, expect, it } from 'bun:test';
import { dispatchMacMenuCommand, menuAvailability, selectWindowMessages, validMenuSession, validOverviewRequest } from './macMenu';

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
    it('prioritizes current menu messages over a bounded legacy refresh backlog', () => {
        // ARRANGE
        const keys = [...Array.from({ length: 2000 }, (_, i) => `message-${String(i).padStart(5, '0')}`), 'mac-command-002', 'mac-command-001', 'overview-request-42'];
        // ACT
        const selected = selectWindowMessages(keys, true);
        // ASSERT
        expect(selected.slice(0, 2)).toEqual(['mac-command-001', 'mac-command-002']);
        expect(selected).toContain('overview-request-42');
        expect(selected.filter(key => key.startsWith('message-'))).toHaveLength(25);
    });
    it('rejects old-session and untagged menu actions', () => {
        // ARRANGE
        const session = 'current';
        // ACT / ASSERT
        expect(validMenuSession('current', session)).toBe(true);
        expect(validMenuSession('old', session)).toBe(false);
        expect(validMenuSession(undefined, session)).toBe(false);
    });

    it('discards expired and previous-session overview refreshes', () => {
        // ARRANGE
        const current = { session: 'current', time: 9000 };
        // ACT / ASSERT
        expect(validOverviewRequest(current, 'current', 10000)).toBe(true);
        expect(validOverviewRequest(current, 'other', 10000)).toBe(false);
        expect(validOverviewRequest(current, 'current', 15001)).toBe(false);
        expect(validOverviewRequest({ ...current, time: 10001 }, 'current', 10000)).toBe(false);
    });

});
