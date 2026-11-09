import { describe, expect, it } from 'bun:test';
import { LatestRenderQueue, StreamAvailability, StreamStartup, waitingPresentation, requestedLayoutReady } from './streamAvailability';

const ready = { layouts: { hunt: { name: 'Hunt' } } };
const standaloneSettings = { ws: { port: 1, uri: 'ws://example', clientStatus: 'Connected', extensionStatus: 'Not used in standalone mode' } };

describe('stream window availability', () => {
    it('reproduces a missing restored definition despite another layout being available', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = new StreamAvailability();
        state.onStream({ layouts: { chooser: {} } });
        const layouts: Record<string, { resizeMode?: string }> = { chooser: {} };

        // ============================================================================
        // ACT
        // ============================================================================
        const oldRender = () => layouts.hunt.resizeMode;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(state.waiting).toBe(false);
        expect(oldRender).toThrow();
    });
    it('waits for the requested definition independently for each restored overlay', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const first = { chooser: { resizeMode: 'reflow' } };
        const later = { ...first, hunt: { resizeMode: 'scale' } };

        // ============================================================================
        // ACT
        // ============================================================================
        const initial = requestedLayoutReady(first, 'hunt');
        const other = requestedLayoutReady(first, 'chooser');
        const arrived = requestedLayoutReady(later, 'hunt');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([initial, other, arrived, requestedLayoutReady(later, 'missing')]).toEqual([false, true, true, false]);
    });
    it('does not time out an in-progress startup calculation', async () => {
        // ARRANGE
        const reports: string[] = [];
        const startup = new StreamStartup((stage, failed) => reports.push(`${stage}:${failed}`), 10);
        const attempt = startup.begin('Preparing');
        // ACT
        startup.stage(attempt, 'Calculating', false);
        await new Promise(resolve => setTimeout(resolve, 30));
        startup.finish(attempt);
        // ASSERT
        expect(reports).toEqual(['Preparing:false', 'Calculating:false']);
    });
    it('reports the stalled stage and ignores timers from older attempts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const states: string[] = [];
        const startup = new StreamStartup((stage, failed) => states.push(`${stage}:${failed}`), 15);

        // ============================================================================
        // ACT
        // ============================================================================
        const old = startup.begin('account settings');
        startup.stage(old, 'saved data');
        const current = startup.begin('stream library');
        startup.stage(old, 'obsolete');
        await new Promise(resolve => setTimeout(resolve, 30));
        startup.stage(current, 'late');
        const retry = startup.begin('retrying');
        startup.finish(retry);
        await new Promise(resolve => setTimeout(resolve, 30));
        startup.dispose();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(states).toEqual(['account settings:false', 'saved data:false', 'stream library:false', 'stream library:true', 'retrying:false']);
    });
    it('reproduces the old standalone settings check that returned to loading after the menu appeared', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const waiting = false;

        // ============================================================================
        // ACT
        // ============================================================================
        const oldWouldWait = waiting || standaloneSettings.ws.extensionStatus !== 'Connected';

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(oldWouldWait).toBe(true);
    });

    it('keeps ready standalone data visible across settings updates and late window initialization', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = new StreamAvailability();
        state.setMode(true);

        // ============================================================================
        // ACT
        // ============================================================================
        const initial = state.waiting;
        state.onStream(ready);
        state.onSettings(standaloneSettings);
        const lateInitialization = state.waiting;
        state.onSettings({ ws: { ...standaloneSettings.ws, clientStatus: 'Disconnected' } });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(initial).toBe(true);
        expect(lateInitialization).toBe(false);
        expect(state.waiting).toBe(false);
    });

    it('waits for layouts and returns to waiting on actual extension disconnect or stream reset', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = new StreamAvailability();
        state.setMode(false);
        state.onStream({ commonData: { uri: 'real data' } });
        const incomplete = state.waiting;

        // ============================================================================
        // ACT
        // ============================================================================
        state.onStream(ready);
        const connected = state.waiting;
        state.onSettings({ ws: { port: 1, uri: 'ws://example', clientStatus: 'Connected', extensionStatus: 'Disconnected' } });
        const disconnected = state.waiting;
        state.onStream(ready);
        const recovered = state.waiting;
        state.onStream({});

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect([incomplete, connected, disconnected, recovered, state.waiting]).toEqual([true, false, true, false, true]);
    });

    it('defers connection decisions until operating mode is known', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const state = new StreamAvailability();
        state.onStream(ready);
        const settings = { ws: { port: 1, uri: 'ws://example', clientStatus: 'Disconnected', extensionStatus: 'Unknown' } };

        // ============================================================================
        // ACT
        // ============================================================================
        state.onSettings(settings);
        const beforeMode = state.waiting;
        state.setMode(true);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeMode).toBe(false);
        expect(state.waiting).toBe(false);
    });
    it('distinguishes standalone startup and failure from a missing extension connection', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const uri = 'ws://example:6522';

        // ============================================================================
        // ACT
        // ============================================================================
        const standalone = waitingPresentation(true, uri);
        const failed = waitingPresentation(true, uri, 'Standalone stream could not start.');
        const extension = waitingPresentation(false, uri);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(standalone).toEqual({ message: 'Starting standalone stream…', uri: undefined });
        expect(failed).toEqual({ message: 'Standalone stream could not start.', uri: undefined });
        expect(extension).toEqual({ message: 'Waiting for connection...', uri });
    });
    it('renders the newest state when an update arrives during an active render', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let finish!: () => void;
        const blocked = new Promise<void>(resolve => { finish = resolve; });
        const rendered: string[] = [];
        const queue = new LatestRenderQueue<string>(async value => {
            rendered.push(value);
            if (value === 'loading') await blocked;
        });

        // ============================================================================
        // ACT
        // ============================================================================
        const first = queue.request('loading');
        queue.request('intermediate');
        queue.request('menu');
        finish();
        await first;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(rendered).toEqual(['loading', 'menu']);
    });

});
