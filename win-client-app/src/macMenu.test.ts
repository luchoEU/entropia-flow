import { describe, expect, it } from 'bun:test';
import { dispatchMacMenuCommand, menuAvailability, routeNativeQuit, selectWindowMessages, singleNativeClose, startMacMenuAfterReady, prepareMacMenuStartup, validMenuSession, validOverviewRequest } from './macMenu';
import { compactIdentificationKey } from './directOverlayCommands';

describe('Mac menu state', () => {
    it('reproduces the lost readiness event when preparation precedes menu registration', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let readyListener: (() => void) | undefined;
        let starts = 0;
        const emitReady = () => readyListener?.();
        // ============================================================================
        // ACT
        // ============================================================================
        emitReady();
        startMacMenuAfterReady(callback => { readyListener = callback; }, Promise.resolve(), () => { starts++; });
        await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(starts).toBe(0);
    });
    it('registers menu readiness before preparation and starts only after recovery', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let readyListener: (() => void) | undefined;
        let finishPreparation!: () => void;
        let starts = 0;
        const pending = new Promise<void>(resolve => { finishPreparation = resolve; });
        const initialize = (gate: Promise<void>) => startMacMenuAfterReady(callback => { readyListener = callback; }, gate, () => { starts++; });
        // ============================================================================
        // ACT
        // ============================================================================
        const gate = prepareMacMenuStartup(initialize, async () => { readyListener?.(); await pending; });
        await Promise.resolve();
        const beforeRecovery = starts;
        finishPreparation();
        await gate; await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRecovery).toBe(0);
        expect(starts).toBe(1);
    });
    it('keeps the menu unavailable when storage preparation fails after readiness', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let readyListener: (() => void) | undefined;
        let starts = 0;
        const initialize = (gate: Promise<void>) => startMacMenuAfterReady(callback => { readyListener = callback; }, gate, () => { starts++; });
        // ============================================================================
        // ACT
        // ============================================================================
        const result = prepareMacMenuStartup(initialize, async () => { readyListener?.(); throw new Error('storage unavailable'); });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('storage unavailable');
        expect(starts).toBe(0);
    });
    it('coalesces repeated native close requests while cleanup is running and permits retry', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let calls = 0;
        let finish = () => {};
        const close = singleNativeClose(() => { calls++; return new Promise<void>(resolve => { finish = resolve; }); });
        // ============================================================================
        // ACT
        // ============================================================================
        const first = close();
        const second = close();
        await Promise.resolve();
        finish();
        await Promise.all([first, second]);
        const retry = close();
        await Promise.resolve();
        finish();
        await retry;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first).toBe(second);
        expect(calls).toBe(2);
    });
    it('routes native quit to client shutdown or independent window cleanup', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: string[] = [];
        const quit = () => { calls.push('quit'); };
        const close = async () => { calls.push('close'); };
        // ============================================================================
        // ACT
        // ============================================================================
        await routeNativeQuit(true, true, quit, close);
        await routeNativeQuit(false, false, quit, close);
        const unavailable = routeNativeQuit(true, false, quit, close);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(unavailable).rejects.toThrow('not ready');
        expect(calls).toEqual(['quit', 'close']);
    });
    it('starts the menu after reset when native readiness arrives first', async () => {
        // ARRANGE
        let signalReady = () => {};
        let finishReset = () => {};
        const gate = new Promise<void>(resolve => { finishReset = resolve; });
        let starts = 0;
        startMacMenuAfterReady(callback => { signalReady = callback; }, gate, () => { starts++; });
        // ACT
        signalReady();
        expect(starts).toBe(0);
        finishReset();
        await gate;
        await Promise.resolve();
        // ASSERT
        expect(starts).toBe(1);
        signalReady();
        expect(starts).toBe(1);
    });

    it('starts the menu after native readiness when reset finishes first', async () => {
        // ARRANGE
        let signalReady = () => {};
        let starts = 0;
        const gate = Promise.resolve();
        startMacMenuAfterReady(callback => { signalReady = callback; }, gate, () => { starts++; });
        // ACT
        await gate;
        expect(starts).toBe(0);
        signalReady();
        // ASSERT
        expect(starts).toBe(1);
    });

    it('never starts the menu if reset or recovery fails', async () => {
        // ARRANGE
        let signalReady = () => {};
        let starts = 0;
        const gate = Promise.reject(new Error('reset failed'));
        startMacMenuAfterReady(callback => { signalReady = callback; }, gate, () => { starts++; });
        // ACT
        signalReady();
        await gate.catch(() => {});
        await Promise.resolve();
        // ASSERT
        expect(starts).toBe(0);
    });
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
    it('orders compact and legacy message keys by time and sequence', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const launch = '11111111-1111-4111-8111-111111111111';
        const legacyFirst = 'message-1794810000000-0000000001-100';
        const compact = compactIdentificationKey('message-1794810000000-0000000002-100', 2, 4242, launch);
        const legacyLast = 'message-1794810000000-0000000003-100';
        // ============================================================================
        // ACT
        // ============================================================================
        const selected = selectWindowMessages([legacyLast, compact, legacyFirst], true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(selected).toEqual([legacyFirst, compact, legacyLast]);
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
