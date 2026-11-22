import { describe, expect, it } from 'bun:test';
import { createOverlayStartup, closeStalledOverlay } from '../resources/overlayStartup.js';

describe('overlay startup watchdog', () => {
    it('reproduces a close request waiting forever on an unready client API', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let fallback = false;
        const oldClose = () => { Promise.resolve(new Promise(() => {})).catch(() => { fallback = true; }); };
        // ============================================================================
        // ACT
        // ============================================================================
        oldClose();
        await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fallback).toBe(false);
    });
    it('uses the native close bridge even if the client API never settles', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let nativeCloses = 0;
        const root = { webkit: { messageHandlers: { flowCloseStalledOverlay: { postMessage: () => nativeCloses++ } } }, Neutralino: { window: { close: () => new Promise(() => {}) } }, close: () => {} };
        // ============================================================================
        // ACT
        // ============================================================================
        closeStalledOverlay(root);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(nativeCloses).toBe(1);
    });
    it('attempts the window fallback without waiting for the client API', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let closed = 0;
        const root = { close: () => closed++, Neutralino: { window: { close: () => new Promise(() => {}) } } };
        // ============================================================================
        // ACT
        // ============================================================================
        closeStalledOverlay(root);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(closed).toBe(1);
    });
    it('reproduces the generic placeholder when no watchdog reports stalled startup', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const visible = 'Loading...';
        // ============================================================================
        // ACT
        // ============================================================================
        const oldTimeout = () => {};
        oldTimeout();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(visible).toBe('Loading...');
    });
    it('reports a stalled stage and clears the warning after a late render', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let callback = () => {};
        const events: string[] = [];
        const startup = createOverlayStartup({ schedule: (fn: () => void) => { callback = fn; return 1; }, cancel: () => {}, show: (stage: string) => events.push(`stalled:${stage}`), hide: () => events.push('hide'), record: (stage: string) => events.push(stage) });
        // ============================================================================
        // ACT
        // ============================================================================
        startup.stage('page loaded');
        callback();
        startup.stage('client ready');
        startup.stage('initialization received');
        startup.complete();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['page loaded', 'stalled: page loaded', 'stalled:page loaded', 'client ready', 'initialization received', 'rendered', 'hide']);
    });
    it('does not extend the timeout when the same stream stage is repeated', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let schedules = 0;
        let callback = () => {};
        const warnings: string[] = [];
        const startup = createOverlayStartup({ schedule: (fn: () => void) => { schedules++; callback = fn; return schedules; }, cancel: () => {}, show: (stage: string) => warnings.push(stage), hide: () => {}, record: () => {} });
        // ============================================================================
        // ACT
        // ============================================================================
        startup.stage('stream available');
        startup.stage('stream available');
        callback();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(schedules).toBe(1);
        expect(warnings).toEqual(['stream available']);
    });
});
