import refinedFixture from '../../chrome-extension/src/stream/fixtures/refined-calculator.fixture.json';
import { exportToSavedLayout } from '../../chrome-extension/src/stream/data.convert';
import { STORAGE_VIEW_STREAM } from '../../chrome-extension/src/common/const';
import InventoryManager from '../../chrome-extension/src/background/inventory/inventory';
import InventoryStorage from '../../chrome-extension/src/background/inventory/inventoryStorage';
import { describe, expect, it, mock } from 'bun:test';
import { StandaloneStreamRuntime } from './standaloneStreamRuntime';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { StandaloneStorage } from './standaloneStorage';
import { OverlayDesignSystems } from './overlayDesignSystems';
import { StandaloneBackend } from './standaloneBackend';
import { URL_MY_ITEMS_DATA } from '../../chrome-extension/src/common/const';
import { emptyGameLogData } from '../../chrome-extension/src/background/client/gameLogData';
import { DirectRelayMain } from './directRelayMain';
import { StreamPublicationAuthority, StreamPublicationTicker, WindowDataPublisher, publishContinuousStream } from './windowDataPublisher';

it('waits for a runtime that has not yet been constructed and resumes queued commands', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { StandaloneRuntimeGate } = await import('./standaloneStreamRuntime');
    const gate = new StandaloneRuntimeGate<{ command(): Promise<void> }>();
    const events: string[] = [];
    // ============================================================================
    // ACT
    // ============================================================================
    const pending = gate.wait().then(runtime => runtime?.command());
    await Promise.resolve();
    const before = [...events];
    gate.available({ command: async () => { events.push('command'); } });
    await pending;
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(before).toEqual([]);
    expect(events).toEqual(['command']);
});

it('releases waiters on startup failure and accepts a later retry', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { StandaloneRuntimeGate } = await import('./standaloneStreamRuntime');
    const gate = new StandaloneRuntimeGate<string>();
    const first = gate.wait();
    // ============================================================================
    // ACT
    // ============================================================================
    gate.fail();
    const failed = await first;
    gate.begin();
    const retry = gate.wait();
    gate.available('ready');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(failed).toBeUndefined();
    expect(await retry).toBe('ready');
});
import { applyDelta } from '../../chrome-extension/src/stream/delta';
import { setItemActionTimingSink } from '../../chrome-extension/src/stream/itemActionTiming';

mock.module('../../chrome-extension/src/stream/backgroundGetLogo', () => ({ getLogoUrl: () => '/logo.svg' }));
const { createStandaloneStream } = await import('../../chrome-extension/src/stream/standaloneStream');

it('calculates a prepared standalone stream without persistent storage access', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const records = new Map<string, string>();
    const accesses: string[] = [];
    const storage = {
        getKeys: async () => { accesses.push('list'); return [...records.keys()]; },
        getData: async (key: string) => { accesses.push('read'); const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
        setData: async (key: string, value: string | null) => { accesses.push('write'); if (value === null) records.delete(key); else records.set(key, value); },
    };
    const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
    const publisher = createStandaloneStream(api, new StandaloneStorage(storage, 'source'), async () => {}, undefined, undefined, undefined, undefined, undefined, true);
    await publisher.initialize();
    publisher.setUsedLayouts(['entropiaflow.globals']);
    await publisher.registerOverlay('storage-boundary', 'entropiaflow.globals');
    const builder = (publisher as any).builder;
    await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.globals']));
    accesses.length = 0;
    // ============================================================================
    // ACT
    // ============================================================================
    const result = await builder.getVariablesAndData(undefined, undefined, new Set(['entropiaflow.globals']));
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(result.renderData.layoutData['overlay:storage-boundary']).toBeDefined();
    expect(accesses).toEqual([]);
});

it('correlates state persistence and refresh to the initiating editor click', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const events: string[] = [], ticks: any[] = [], applied: any[] = [];
    const timing = { id: '11111111-1111-4111-8111-111111111111', origin: '22222222-2222-4222-8222-222222222222', startedAt: Date.now() };
    const publisher = { initialize: async () => {}, tick: async (_now?: number, trace?: unknown) => { ticks.push(trace); return true; }, registerOverlay: async () => {}, changeOverlayState: async (_id: string, _key: unknown, _value: unknown, trace: unknown) => { applied.push(trace); } };
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async () => {});
    await runtime.start();
    setItemActionTimingSink(value => events.push(value));
    // ============================================================================
    // ACT
    // ============================================================================
    try { await runtime.command('change-state', { overlayId: 'overlay', layoutId: 'trader', key: { ownedEditField: 'row:private item' }, timing }); }
    finally { setItemActionTimingSink(); await runtime.stop(); }
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(ticks).toContainEqual({ ...timing, editorTarget: { overlayId: 'overlay', field: 'row:private item' } });
    expect(applied).toEqual([timing]);
    expect(events.map(value => JSON.parse(value.replace('Item action timing: ', '')).stage)).toEqual(['delivery', 'refresh-start', 'publication']);
    expect(events.join(' ')).not.toContain('private item');
});

describe('standalone stream runtime', () => {
    it('acknowledges saved overlay initialization without waiting for its refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let save!: () => void, saved!: () => void, refresh!: () => void, refreshing!: () => void;
        const saveGate = new Promise<void>(resolve => { save = resolve; });
        const saveStarted = new Promise<void>(resolve => { saved = resolve; });
        const refreshGate = new Promise<void>(resolve => { refresh = resolve; });
        const refreshStarted = new Promise<void>(resolve => { refreshing = resolve; });
        const publisher = { initializeOverlay: async () => { saved(); await saveGate; }, tick: async () => { refreshing(); await refreshGate; return true; } };
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), {} as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = publisher;
        let complete = false;
        // ============================================================================
        // ACT
        // ============================================================================
        const command = runtime.command('initialize-overlay', { overlayId: 'overlay', layoutId: 'layout' }).then(value => { complete = true; return value; });
        await saveStarted;
        const beforeSave = complete;
        save();
        await refreshStarted;
        for (let i = 0; i < 10; i++) await Promise.resolve();
        const beforeRefresh = complete;
        refresh();
        const result = await command;
        await (runtime as any).refreshPending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeSave).toBe(false);
        expect(beforeRefresh).toBe(true);
        expect(result).toBe(true);
    });
    it('reports an initialization save failure without scheduling its refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const failure = new Error('save failed');
        const tick = mock(async () => true);
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), {} as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = { initializeOverlay: async () => { throw failure; }, tick };
        // ============================================================================
        // ACT
        // ============================================================================
        const command = runtime.command('initialize-overlay', { overlayId: 'overlay', layoutId: 'layout' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(command).rejects.toBe(failure);
        expect(tick).not.toHaveBeenCalled();
    });
    it('refreshes the selected layout after an overlapping initialization refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, entered!: () => void, selected = '';
        const gate = new Promise<void>(resolve => { release = resolve; });
        const started = new Promise<void>(resolve => { entered = resolve; });
        const published: string[] = [];
        const publisher = {
            initializeOverlay: async () => {},
            setUsedLayouts: (layouts: string[]) => { selected = layouts[0]; },
            tick: async () => { const value = selected; if (!published.length) { entered(); await gate; } published.push(value); return true; },
        };
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), {} as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = publisher;
        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('initialize-overlay', { overlayId: 'overlay', layoutId: 'layout' });
        await started;
        await runtime.command('used-layouts', ['layout']);
        release();
        await (runtime as any).refreshPending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(published).toEqual(['', 'layout']);
    });
    it('defers restored overlay registration and state until initialization completes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, entered!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const ready = new Promise<void>(resolve => { entered = resolve; });
        const events: string[] = [];
        const publisher = { initialize: async () => { entered(); await gate; events.push('initialized'); }, tick: async () => true, registerOverlay: async () => { events.push('register'); }, changeOverlayState: async () => { events.push('state'); } };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async () => {});
        const startup = runtime.start();
        await ready;
        // ============================================================================
        // ACT
        // ============================================================================
        const registration = runtime.command('register-overlay', { overlayId: 'overlay', layoutId: 'layout' });
        const update = runtime.command('change-state', { overlayId: 'overlay', layoutId: 'layout', key: { layoutSnapshotIds: 'target' } });
        await Promise.resolve();
        const before = [...events];
        release();
        await Promise.all([startup, registration, update]);
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toEqual([]);
        expect(events[0]).toBe('initialized');
        expect(events).toContain('register');
        expect(events).toContain('state');
    });
    it('does not apply a queued overlay update after initialization fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let fail!: (error: Error) => void, entered!: () => void;
        const gate = new Promise<void>((_, reject) => { fail = reject; });
        const ready = new Promise<void>(resolve => { entered = resolve; });
        const register = mock(async () => {});
        const publisher = { initialize: async () => { entered(); await gate; }, registerOverlay: register };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), {} as any, {} as any, async () => {});
        const startup = runtime.start();
        await ready;
        // ============================================================================
        // ACT
        // ============================================================================
        const command = runtime.command('register-overlay', { overlayId: 'overlay', layoutId: 'layout' });
        fail(new Error('storage unavailable'));
        const results = await Promise.allSettled([startup, command]);
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results[0].status).toBe('rejected');
        expect(results[1]).toEqual({ status: 'fulfilled', value: false });
        expect(register).not.toHaveBeenCalled();
    });
    it('waits for stream initialization before synchronizing an overlay role', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, entered!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const ready = new Promise<void>(resolve => { entered = resolve; });
        const events: string[] = [];
        const publisher = { initialize: async () => { entered(); await gate; events.push('initialized'); }, tick: async () => true, registerOverlay: async () => { events.push('register'); }, changeOverlayState: async () => { events.push('role'); } };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async () => {});
        const startup = runtime.start();
        await ready;
        // ============================================================================
        // ACT
        // ============================================================================
        const command = runtime.command('change-state', { overlayId: 'overlay', layoutId: 'layout', key: 'activeOverlayRole', value: 'all' });
        await Promise.resolve();
        const before = [...events];
        release();
        await Promise.all([startup, command]);
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toEqual([]);
        expect(events).toEqual(['initialized', 'register', 'role']);
    });
    it('routes action busy updates to transient overlay state while persisting ordinary changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: unknown[] = [];
        const publisher = { registerOverlay: async () => {}, setOverlayActionBusy: (id: string, busy: boolean) => events.push(['busy', id, busy]), changeOverlayState: async (id: string, key: string, value: unknown) => { events.push(['saved', id, key, value]); }, tick: async () => true };
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), {} as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = publisher;
        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('change-state', { overlayId: 'one', layoutId: 'layout', key: 'layoutActionBusy', value: '1', transient: true });
        await runtime.command('change-state', { overlayId: 'one', layoutId: 'layout', key: 'other', value: 'saved', transient: true });
        await runtime.command('change-state', { overlayId: 'one', layoutId: 'layout', key: 'layoutActionBusy', value: '', transient: true });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual([['busy', 'one', true], ['saved', 'one', 'other', 'saved'], ['busy', 'one', false]]);
        await runtime.stop();
    });
    it('defers calculations during a role transition while persisting state, then resumes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saves = 0, calculations = 0;
        const publisher = { registerOverlay: async () => {}, changeOverlayState: async () => { saves++; }, tick: async () => { calculations++; return true; } };
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), {} as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = publisher;
        const release = runtime.deferCalculations();
        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('change-state', { overlayId: 'one', layoutId: 'layout', key: 'x', value: 1 });
        for (let i = 0; i < 8; i++) await Promise.resolve();
        const during = { saves, calculations };
        release();
        await (runtime as any).refreshPending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(during).toEqual({ saves: 1, calculations: 0 });
        expect(calculations).toBeGreaterThan(0);
    });
    it('acknowledges registration without waiting for an in-progress refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const publisher = { registerOverlay: async () => {} };
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), {} as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = publisher;
        (runtime as any).tick = async () => gate;
        // ============================================================================
        // ACT
        // ============================================================================
        let completed = false;
        const command = runtime.command('register-overlay', { overlayId: 'one', layoutId: 'layout' }).then(() => { completed = true; });
        for (let i = 0; i < 8; i++) await Promise.resolve();
        const beforeRelease = completed;
        release(); await command;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRelease).toBe(true);
    });
    it('coalesces overlapping changes and publishes the newest state after the running refresh', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void, entered!: () => void, state = 0;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const started = new Promise<void>(resolve => { entered = resolve; });
        const published: number[] = [];
        const publisher = { registerOverlay: async () => {}, changeOverlayState: async (_id: string, _key: string, value: number) => { state = value; }, tick: async () => { const snapshot = state; if (!published.length) { entered(); await gate; } published.push(snapshot); return true; } };
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), {} as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = publisher;
        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('change-state', { overlayId: 'one', layoutId: 'layout', key: 'count', value: 1 });
        await started;
        await runtime.command('change-state', { overlayId: 'one', layoutId: 'layout', key: 'count', value: 2 });
        await runtime.command('change-state', { overlayId: 'one', layoutId: 'layout', key: 'count', value: 3 });
        release(); await (runtime as any).refreshPending;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(published).toEqual([1, 3]);
    });
    it('does not acknowledge an overlay state change when its durable save fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const publisher = { registerOverlay: async () => {}, changeOverlayState: async () => { throw new Error('save failed'); }, tick: async () => true };
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), {} as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = publisher;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = runtime.command('change-state', { overlayId: 'one', layoutId: 'layout', key: 'count', value: 1 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('save failed');
        await (runtime as any).refreshPending;
        (runtime as any).active = false;
    });
    it('clears a previous conversation error without resetting an active update', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let status: any = { state: 'error', detail: 'Previous failure' };
        let conversation = ['message'];
        const api = {
            saveLayoutConversation: async (_id: string, messages: string[]) => { conversation = messages; },
            loadLayoutAgentStatus: async () => status,
            setLayoutAgentStatus: async (_id: string, value: any) => { status = value; },
        };
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), api as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = {}; (runtime as any).tick = async () => {};
        // ============================================================================
        // ACT
        // ============================================================================
        const host = globalThis as any, previous = host.Neutralino, previousOs = host.NL_OS;
        host.NL_OS = 'Linux';
        host.Neutralino = { storage: { setData: async () => {}, getKeys: async () => [] } };
        let clearedStatus: any;
        try {
            await runtime.command('clear-layout-conversation', { id: 'layout' });
            clearedStatus = status;
            status = { state: 'updating' };
            await runtime.command('clear-layout-conversation', { id: 'layout' });
        } finally { host.Neutralino = previous; host.NL_OS = previousOs; }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(conversation).toEqual([]);
        expect(clearedStatus).toEqual({ state: 'ready' });
        expect(status).toEqual({ state: 'updating' });
    });
    it('confirms an editable conversation target only after the overlay save succeeds', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const writes: unknown[][] = [];
        const publisher = { confirmOverlayState: async (...args: unknown[]) => { writes.push(args); await gate; } };
        const api = { loadStream: async () => ({ layouts: { editable: { name: 'Editable' }, locked: { name: 'Locked', readonly: true } } }) };
        const runtime = new StandaloneStreamRuntime(async () => ({} as any), api as any, {} as any, async () => {});
        (runtime as any).active = true; (runtime as any).publisher = publisher; (runtime as any).tick = async () => {};
        // ============================================================================
        // ACT
        // ============================================================================
        let completed = false;
        const save = runtime.command('select-conversation-target', { overlayId: 'one', layoutId: 'conversation', target: 'editable' }).then(() => { completed = true; });
        await Promise.resolve(); await Promise.resolve();
        const beforeRelease = completed;
        release(); await save;
        const rejected = runtime.command('select-conversation-target', { overlayId: 'one', layoutId: 'conversation', target: 'locked' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRelease).toBe(false);
        expect(completed).toBe(true);
        expect(writes).toEqual([['one', 'conversation', 'conversationTarget', 'editable']]);
        await expect(rejected).rejects.toThrow('read-only');
        await runtime.command('select-conversation-target', { overlayId: 'one', layoutId: 'conversation', target: 'locked', allowReadonly: true });
        expect(writes.at(-1)).toEqual(['one', 'conversation', 'conversationTarget', 'locked']);
    });
    it('waits for pending overlay saves on normal stop', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void;
        const pending = new Promise<void>(resolve => { release = resolve; });
        const publisher = { initialize: async () => {}, tick: async () => true, flushOverlayWrites: () => pending };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async () => {});
        await runtime.start();
        // ============================================================================
        // ACT
        // ============================================================================
        let stopped = false;
        const stopping = runtime.stop().then(() => { stopped = true; });
        await Promise.resolve();
        const waited = !stopped;
        release();
        await stopping;
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(waited).toBe(true);
        expect(stopped).toBe(true);
    });
    it('retains failed pending saves for another stop attempt', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let fail = true, attempts = 0;
        const warnings: string[] = [];
        const publisher = { initialize: async () => {}, tick: async () => true, flushOverlayWrites: async () => { attempts++; if (fail) throw new Error('storage failed'); } };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async () => {}, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, diagnostic => warnings.push(diagnostic));
        await runtime.start();
        // ============================================================================
        // ACT
        // ============================================================================
        await expect(runtime.stop()).rejects.toThrow('storage failed');
        fail = false;
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(attempts).toBe(2);
        expect(warnings).toHaveLength(1);
    });
    it('reports a sanitized cause when a later calculation fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let calls = 0;
        const failures: unknown[][] = [];
        const publisher = { initialize: async () => {}, tick: async () => { if (++calls > 1) throw new TypeError('Converting circular structure to JSON: private value'); return true; } };
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api, {} as any, async () => {}, undefined, undefined, undefined, undefined, undefined, undefined, (...args) => failures.push(args));
        await runtime.start();
        // ============================================================================
        // ACT
        // ============================================================================
        await (runtime as any).tick();
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(failures).toEqual([['Stream calculation failed', 'TypeError: circular data']]);
        expect(JSON.stringify(failures)).not.toContain('private value');
    });
    it('finishes an in-flight calculation and combines events into one subsequent calculation', async () => {
        // ARRANGE
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        let calculations = 0;
        let total = 0;
        const snapshots: number[] = [];
        const publisher = {
            initialize: async () => {},
            onGameLog: async (value: string) => { total += Number(value); return true; },
            tick: async () => { calculations++; const value = total; if (calculations === 2) await gate; snapshots.push(value); return true; },
        };
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api, {} as any, async () => {});
        await runtime.start();
        const running = (runtime as any).tick();
        // ACT
        const events = [1, 2, 3].map(value => runtime.command('log', String(value)));
        await Promise.resolve(); await Promise.resolve();
        release();
        await Promise.all([running, ...events]);
        await runtime.stop();
        // ASSERT
        expect(snapshots).toEqual([0, 0, 6]);
        expect(calculations).toBe(3);
    });
    it('runs another calculation when an event arrives during the combined follow-up', async () => {
        // ARRANGE
        let release!: () => void;
        let entered!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const calculating = new Promise<void>(resolve => { entered = resolve; });
        let total = 0;
        const snapshots: number[] = [];
        const publisher = {
            initialize: async () => {},
            onGameLog: async (value: string) => { total += Number(value); return true; },
            tick: async () => { const value = total; if (value === 1) { entered(); await gate; } snapshots.push(value); return true; },
        };
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api, {} as any, async () => {});
        await runtime.start();
        const first = runtime.command('log', '1');
        await calculating;
        // ACT
        const second = runtime.command('log', '2');
        await Promise.resolve(); await Promise.resolve();
        release();
        await Promise.all([first, second]);
        await runtime.stop();
        // ASSERT
        expect(snapshots).toEqual([0, 1, 3]);
    });
    it('finishes a calculation that exceeds the responsiveness target', async () => {
        // ARRANGE
        let completed = false;
        const failures: string[] = [];
        let ticks = 0;
        const publisher = { initialize: async () => {}, tick: async () => { if (++ticks > 1) { await new Promise(resolve => setTimeout(resolve, 220)); completed = true; } return true; } };
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api, {} as any, async () => {}, undefined, undefined, undefined, undefined, undefined, undefined, error => failures.push(error));
        await runtime.start();
        // ACT
        await (runtime as any).tick();
        await runtime.stop();
        // ASSERT
        expect(completed).toBe(true);
        expect(failures).toEqual([]);
    });
    it('attaches processed event timing to a later calculation publication', async () => {
        // ARRANGE
        const sent: any[] = [];
        let publish!: (data: unknown) => Promise<void>;
        const publisher = {
            initialize: async () => {},
            onGameLog: async (_message: string, receivedAt?: number) => { expect(receivedAt).toBe(1234); return true; },
            tick: async () => { await publish({ commonData: { total: 7 } }); return true; },
        };
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: (_a: unknown, _b: unknown, callback: typeof publish) => { publish = callback; return publisher; } } as any), api, {} as any, async (delta, events) => { sent.push({ delta, events }); });
        await runtime.start();
        // ACT
        await runtime.command('log', 'synthetic event', 1234);
        await runtime.stop();
        // ASSERT
        expect(sent.at(-1).events).toEqual([{ id: 1, receivedAt: 1234 }]);
        expect(sent.at(-1).delta.commonData.total).toBe(7);
        expect(JSON.stringify(sent.at(-1).events)).not.toContain('synthetic');
    });
    it('retains the newest account state while the stream library is loading', async () => {
        // ARRANGE
        let release!: (value: any) => void;
        const loading = new Promise<any>(resolve => { release = resolve; });
        const states: any[] = [];
        const publisher = { initialize: async () => {}, tick: async () => true, setAccountState: (state: any) => states.push(state) };
        const runtime = new StandaloneStreamRuntime(() => loading, { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async () => {});
        runtime.setAccountState({ status: 'signing-in', monitoring: true });
        const starting = runtime.start();
        // ACT
        runtime.setAccountState({ status: 'waiting', monitoring: true, avatar: 'Full Avatar', nextRefreshAt: 123 });
        release({ createStandaloneStream: () => publisher });
        await starting;
        await runtime.stop();
        // ASSERT
        expect(states.at(-1)).toMatchObject({ status: 'waiting', avatar: 'Full Avatar', nextRefreshAt: 123 });
    });

    it('publishes account status through a real standalone stream and clears it on sign-out', async () => {
        // ARRANGE
        const records = new Map<string, string>();
        const native = { getKeys: async () => [...records.keys()], getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; }, setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); } };
        const api = new StandaloneStreamStorage(new StandaloneStorage(native, 'stream'));
        let published: any = {};
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api, new StandaloneStorage(native, 'signed-out'), async delta => { published = applyDelta(published, delta); });
        runtime.setAccountState({ status: 'waiting', monitoring: true, avatar: 'Full Avatar', nextRefreshAt: Date.now() + 60000 });
        await runtime.start();
        // ACT
        await runtime.command('used-layouts', ['entropiaflow.default']);
        for (let i = 0; i < 40 && !published.commonData?.accountStatus?.statusMessage?.includes('Next refresh'); i++) await new Promise(resolve => setTimeout(resolve, 25));
        const countdown = published.commonData?.accountStatus?.statusMessage;
        runtime.setAccountState({ status: 'signed-out', monitoring: true });
        for (let i = 0; i < 40 && !published.commonData?.accountStatus?.statusMessage?.includes('Sign in'); i++) await new Promise(resolve => setTimeout(resolve, 25));
        const signedOut = published.commonData?.accountStatus?.statusMessage;
        await runtime.stop();
        // ASSERT
        expect(countdown).toMatch(/^Next refresh in /);
        expect(signedOut).toContain('Sign in');
    });
    it('allows a command calculation to start while startup is preparing', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let releaseStartup!: () => void;
        const startupGate = new Promise<void>(resolve => { releaseStartup = resolve; });
        let releaseTick!: () => void;
        const tickGate = new Promise<void>(resolve => { releaseTick = resolve; });
        let ticks = 0;
        let ready!: () => void;
        const initialized = new Promise<void>(resolve => { ready = resolve; });
        const api = { loadStream: async () => { ready(); await startupGate; return { layouts: {} }; } } as any;
        const publisher = { initialize: async () => {}, onGameLog: async () => {}, tick: async () => { ticks++; await tickGate; return true; } };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api, {} as any, async () => {});
        const starting = runtime.start();
        await initialized;

        // ============================================================================
        // ACT
        // ============================================================================
        const command = runtime.command('log', '');
        await Promise.resolve();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ticks).toBe(1);
        await runtime.stop();
        releaseTick(); releaseStartup();
        await Promise.all([starting, command]);
    });

    it('accepts a concurrent first publication without waiting for another calculation', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let releaseStartup!: () => void;
        const startupGate = new Promise<void>(resolve => { releaseStartup = resolve; });
        let releaseTick!: () => void;
        const tickGate = new Promise<void>(resolve => { releaseTick = resolve; });
        let initialized!: () => void;
        const ready = new Promise<void>(resolve => { initialized = resolve; });
        let ticks = 0;
        const sent: unknown[] = [];
        const api = { loadStream: async () => { initialized(); await startupGate; return { layouts: {} }; } } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: (_api: unknown, _inventory: unknown, publish: (data: unknown) => Promise<void>) => ({
            initialize: async () => {}, onGameLog: async () => {}, tick: async () => { ticks++; await tickGate; await publish({ ready: true }); return true; },
        }) } as any), api, {} as any, async data => { sent.push(data); });
        const starting = runtime.start();
        await ready;
        const command = runtime.command('log', '');
        await Promise.resolve();
        releaseStartup();
        await new Promise(resolve => setTimeout(resolve, 0));

        // ============================================================================
        // ACT
        // ============================================================================
        releaseTick();
        await Promise.all([starting, command]);
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent).toEqual([{ ready: true }]);
        expect(ticks).toBe(1);
    });
    it('cancels the publisher when the stream stops', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let signal: AbortSignal | undefined;
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: (...args: any[]) => { signal = args[7]; return { initialize: async () => {}, tick: async () => true }; } } as any), api, {} as any, async () => {});
        await runtime.start();

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(signal?.aborted).toBe(true);
    });
    it('records sanitized calculation operations through publication', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = { getKeys: async () => [...records.keys()], getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; }, setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); } };
        const trace: string[] = [];
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream')), new StandaloneStorage(storage, 'signed-out'), async () => {}, undefined, undefined, undefined, undefined, undefined, undefined, undefined, (stage, event, index) => trace.push(`${stage}:${event}:${index}`));

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.start();
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(trace).toContain('builder:start:0');
        expect(trace).toContain('builder:complete:0');
        expect(trace).toContain('publish:start:0');
        expect(trace).toContain('publish:complete:0');
    });
    it('reports completed initialization stages and propagates an initial calculation failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const stages: string[] = [];
        const publisher = { initialize: async () => {}, tick: async () => { throw new Error('calculation failed'); } };
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api, {} as any, async () => {}, undefined, undefined, undefined, undefined, undefined, stage => stages.push(stage));

        // ============================================================================
        // ACT
        // ============================================================================
        const result = runtime.start();

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('calculation failed');
        expect(stages).toEqual(['Loading stream library', 'Loading saved layouts, favorites, and game log', 'Preparing layout styles', 'Calculating and publishing stream data']);
        await runtime.stop();
    });
    it('stops promptly when an obsolete calculation never completes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let ticks = 0;
        const publisher = { initialize: async () => {}, tick: async () => { if (++ticks > 1) await new Promise(() => {}); return true; } };
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api, {} as any, async () => {});
        await runtime.start();
        void (runtime as any).tick();

        // ============================================================================
        // ACT
        // ============================================================================
        const stopped = await Promise.race([runtime.stop().then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 100))]);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stopped).toBe(true);
    });
    it('discards a late publication from a stopped runtime', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        let ticks = 0;
        const sent: unknown[] = [];
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: (_api: unknown, _inventory: unknown, publish: (data: unknown) => Promise<void>) => ({
            initialize: async () => {}, tick: async () => { if (++ticks > 1) { await gate; await publish({ late: true }); } return true; },
        }) } as any), api, {} as any, async data => { sent.push(data); });
        await runtime.start();
        const pending = (runtime as any).tick();

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.stop();
        release();
        await pending;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent).toEqual([]);
    });
    it('changes the background of the client-provided Mining Resources overlay', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const native = { getKeys: async () => [...records.keys()], getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; }, setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); } };
        const api = new StandaloneStreamStorage(new StandaloneStorage(native, 'stream'));
        let published: any = {};
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api, new StandaloneStorage(native, 'signed-out'), async delta => { published = applyDelta(published, delta); });
        await runtime.start();
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await runtime.command('used-layouts', ['entropiaflow.client.mining-resources']);
            await runtime.command('set-background', { overlayId: 'resources', layoutId: 'entropiaflow.client.mining-resources', backgroundType: 1 });

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect((await api.loadOverlay('resources'))?.backgroundType).toBe(1);
            expect(published.layoutData['overlay:resources'].__backgroundType).toBe(1);
        } finally { await runtime.stop(); }
    });
    it('publishes independent calculated data for two overlays of one definition', async () => {
        // ARRANGE
        const records = new Map<string, string>();
        const native = { getKeys: async () => [...records.keys()], getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; }, setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); } };
        const api = new StandaloneStreamStorage(new StandaloneStorage(native, 'stream'));
        let published: any = {};
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api, new StandaloneStorage(native, 'signed-out'), async delta => { published = applyDelta(published, delta); });
        await runtime.start();
        // ACT
        try {
            await runtime.command('used-layouts', ['entropiaflow.globals']);
            await runtime.command('register-overlay', { overlayId: 'first', layoutId: 'entropiaflow.globals' });
            await runtime.command('register-overlay', { overlayId: 'second', layoutId: 'entropiaflow.globals' });
            await runtime.command('change-state', { overlayId: 'first', layoutId: 'entropiaflow.globals', key: { viewMode: 'mine' } });
            await runtime.command('set-background', { overlayId: 'first', layoutId: 'entropiaflow.globals', backgroundType: 1 });
            const first = await api.loadOverlay('first');
            const second = await api.loadOverlay('second');
            // ASSERT
            expect(first?.state.viewMode).toBe('mine');
            expect(second?.state.viewMode).toBeUndefined();
            expect(first?.backgroundType).toBe(1);
            expect(second?.backgroundType).toBe(0);
            expect(published.layoutData['overlay:first'].__backgroundType).toBe(1);
            expect(published.layoutData['overlay:first'].isMine).toBe(true);
            expect(published.layoutData['overlay:second'].isAll).toBe(true);
        } finally { await runtime.stop(); }
    });
    it('provides live layout-specific overview data without an open overlay', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
        };
        const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api, new StandaloneStorage(storage, 'signed-out'), async () => {});
        await runtime.start();
        // ============================================================================
        // ACT
        // ============================================================================
        const beforeRequest = (runtime as any).overviewData('entropiaflow.globals', 123);
        await runtime.command('change-state', { layoutId: 'entropiaflow.globals', key: { viewMode: 'mine' } });
        const first = (runtime as any).overviewData('entropiaflow.globals', 123);
        await runtime.command('change-state', { layoutId: 'entropiaflow.globals', key: { viewMode: 'all' } });
        const second = (runtime as any).overviewData('entropiaflow.globals', 123);
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beforeRequest).toBeUndefined();
        expect(first?.isMine).toBe(true);
        expect(second?.isAll).toBe(true);
        expect(second?.isMine).toBe(false);
    });
    it('keeps a layout requested until its last overview closes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const requests: string[][] = [];
        const publisher = { initialize: async () => {}, tick: async () => true, overviewData: () => ({}), setOverviewLayouts: (ids: string[]) => requests.push(ids) };
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api, {} as any, async () => {});
        await runtime.start();

        // ============================================================================
        // ACT
        // ============================================================================
        runtime.overviewData('one', 101);
        runtime.overviewData('one', 102);
        runtime.overviewData('two', 103);
        runtime.closeOverview(101);
        runtime.closeOverview(102);
        runtime.closeOverview(103);
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(requests).toEqual([['one'], ['one'], ['one', 'two'], ['one', 'two'], ['two'], []]);
    });
    it('recalculates a changed layout after an already running update finishes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let release!: () => void;
        const slow = new Promise<void>(resolve => { release = resolve; });
        let ticks = 0;
        const publisher = { initialize: async () => {}, tick: async () => { ticks++; if (ticks === 2) await slow; return true; },
            changeState: async () => {}, setLayoutStyles: () => {}, setUsedLayouts: () => {} };
        const api = { loadStream: async () => ({ layouts: {} }) } as any;
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api, {} as any, async () => {});
        await runtime.start();
        const running = (runtime as any).tick();

        // ============================================================================
        // ACT
        // ============================================================================
        const action = runtime.command('change-state', { layoutId: 'globals', key: { viewMode: 'all' } });
        release(); await Promise.all([running, action]);
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(ticks).toBe(3);
    });
    it('persists the latest rapid Globals selection and publishes its result', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
        };
        const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
        const sent: any[] = [];
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
            new StandaloneStorage(storage, 'signed-out'), async delta => { sent.push(delta); });
        await runtime.start();
        await runtime.command('used-layouts', ['entropiaflow.globals']);
        await runtime.command('register-overlay', { overlayId: 'rapid', layoutId: 'entropiaflow.globals' });

        // ============================================================================
        // ACT
        // ============================================================================
        await Promise.all([
            runtime.command('change-state', { overlayId: 'rapid', layoutId: 'entropiaflow.globals', key: { viewMode: 'mine' } }),
            runtime.command('change-state', { overlayId: 'rapid', layoutId: 'entropiaflow.globals', key: { viewMode: 'all' } }),
        ]);
        await new Promise(resolve => setTimeout(resolve, 500));
        const saved = await api.loadOverlay('rapid');
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved?.state.viewMode).toBe('all');
        const latest = sent.reduce((state, delta) => applyDelta(state, delta), {});
        expect(latest.layoutData?.['overlay:rapid']?.isAll).toBe(true);
        expect(latest.layoutData?.['overlay:rapid']?.isMine).toBe(false);
    });
    it('publishes a newly received global to the active Globals layout', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
        };
        const sent: any[] = [];
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any),
            new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream')),
            new StandaloneStorage(storage, 'signed-out'), async delta => { sent.push(delta); });
        await runtime.start();
        await runtime.command('used-layouts', ['entropiaflow.globals']);

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('log', '2025-01-11 12:38:08 [Globals] [] Test Player killed a creature (Test Creature) with a value of 57 PED!');
        await new Promise(resolve => setTimeout(resolve, 800));
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.some(delta => delta.layoutData?.['entropiaflow.globals']?.list?.some((entry: any) => entry.player === 'Test Player'))).toBe(true);
    });
    it('routes reset and reports unavailable inventory and unsupported actions', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
        };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any),
            new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream')),
            new StandaloneStorage(storage, 'signed-out'), async () => {});
        await runtime.start();

        // ============================================================================
        // ACT
        // ============================================================================
        const reset = runtime.command('dispatch', 'flowSetLast');

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(reset).rejects.toThrow('inventory');
        await expect(runtime.command('dispatch', 'missing-action')).rejects.toThrow('Unsupported layout action');
        await runtime.stop();
    });
    it('publishes real shared default layouts without an extension connection', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => {
                const value = records.get(key);
                if (value === undefined) throw { code: 'NE_ST_NOSTKEX' };
                return value;
            },
            setData: async (key: string, value: string | null) => {
                if (value === null) records.delete(key); else records.set(key, value);
            },
        };
        const sent: any[] = [];
        const runtime = new StandaloneStreamRuntime(
            async () => ({ createStandaloneStream } as any),
            new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream')),
            new StandaloneStorage(storage, 'signed-out'),
            async delta => { sent.push(delta); },
            undefined, undefined, new OverlayDesignSystems(new StandaloneStorage(storage, 'design-systems')),
        );

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.start();
        await runtime.command('used-layouts', ['entropiaflow.default']);
        await runtime.command('clone-layout', { sourceId: 'entropiaflow.default', id: 'copy', name: 'Copy', author: 'Author', lastModified: 123 });
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.some(delta => delta.layouts?.['entropiaflow.default'])).toBe(true);
        expect(sent.some(delta => delta.layouts?.copy?.name === 'Copy')).toBe(true);
        expect(sent.some(delta => delta.layouts?.copy?.cssTemplate?.includes('--color-text:'))).toBe(true);
        expect(sent.some(delta => delta.layouts?.['entropiaflow.default']?.cssTemplate?.includes('--color-text:'))).toBe(true);
    });

    it('routes Hunter item changes through standalone storage', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
        };
        const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api, new StandaloneStorage(storage, 'signed-out'), async () => {});
        await runtime.start();
        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('hunter-item-action', { type: 'exclude', name: 'Loot' });
        await runtime.command('hunter-item-action', { type: 'markup', name: 'Loot', value: '123', unit: '%' });
        const failure = runtime.command('hunter-item-action', { type: 'markup', name: 'Loot', value: 'bad', unit: '%' }).catch(error => error);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect((await api.loadLast()).blacklist).toContain('Loot');
        expect((await api.loadItems() as any).map.Loot.markup.value).toBe('123');
        expect((await failure).message).toContain('number');
        await runtime.stop();
    });

    it('persists a refined markup and republishes it only after the backend accepts it', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
        };
        const area = new StandaloneStorage(storage, 'stream');
        const api = new StandaloneStreamStorage(area);
        const sent: any[] = [];
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
            new StandaloneStorage(storage, 'signed-out'), async delta => { sent.push(delta); });
        const stream = await api.loadStream();
        stream.layouts['entropiaflow.refined'] = { ...exportToSavedLayout(refinedFixture as any), readonly: false };
        await area.set(STORAGE_VIEW_STREAM, stream);
        await runtime.start();
        await runtime.command('used-layouts', ['entropiaflow.refined']);
        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('refined-markup', { name: 'Force Nexus', value: '123', unit: '%' });
        const saved = await api.loadItems() as any;
        const failure = runtime.command('refined-markup', { name: 'Force Nexus', value: 'bad', unit: '%' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(failure).rejects.toThrow('valid markup');
        expect(saved.map['Force Nexus'].markup.value).toBe('123');
        expect((await api.loadItems() as any).map['Force Nexus'].markup.value).toBe('123');
        expect(sent.some(delta => delta.layoutData?.['entropiaflow.refined']?.refinedFields?.some((field: any) => field.name === 'Force Nexus' && field.value === '123'))).toBe(true);
        await runtime.stop();
    });

    it('publishes a new baseline to an already running standalone stream', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
        };
        const alarm = { listen: () => {}, start: async () => {}, end: async () => true,
            getTimeLeft: async () => undefined, isActive: async () => true };
        const request: typeof fetch = async input => ({ ok: true, status: 200, json: async () => input === URL_MY_ITEMS_DATA
            ? { items: [{ id: 1, name: 'Test Item', quantity: 1, value: 2.5, container: 'Storage' }] }
            : { statusCode: 200, accountBalance: 10 } }) as Response;
        const backend = new StandaloneBackend({ avatarName: 'First Full Avatar', storage, request, alarm,
            onStatus: () => {}, onInventory: () => {} });
        const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
        await api.createLayout('baseline-test', { name: 'Baseline', author: '', lastModified: 1,
            backgroundType: 0, htmlTemplate: '{{inventorySessionBoundary}}', cssTemplate: '' });
        const sent: any[] = [];
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
            new StandaloneStorage(storage, 'First Full Avatar'), async delta => { sent.push(delta); },
            backend.getInventoryManager(), undefined, undefined, undefined, backend.getViewSettings());
        await runtime.start();
        await runtime.command('used-layouts', ['baseline-test', 'entropiaflow.hunt']);

        // ============================================================================
        // ACT
        // ============================================================================
        await backend.start(60);
        await new Promise(resolve => setTimeout(resolve, 400));
        const inventory = await backend.loadInventory();
        await runtime.stop();
        await backend.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.some(delta => delta.commonData?.inventorySessionBoundary === inventory[0].meta.date)).toBe(true);
        expect(sent.some(delta => delta.layoutData?.['entropiaflow.hunt']?.huntingAvailable === true)).toBe(true);
    });

    it('records voice in each entity conversation and returns the completed editing result', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
        };
        const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
        const designs = new OverlayDesignSystems(new StandaloneStorage(storage, 'design-systems'));
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
            new StandaloneStorage(storage, 'signed-out'), async () => {}, undefined,
            async () => ({ explanation: 'Layout updated', changeMessage: 'Update description', changes: { description: '<h1>Changed</h1>' } }), designs,
            async () => ({ explanation: 'Design updated', changes: { name: 'Changed design' } }));
        await runtime.start();
        await runtime.command('clone-layout', { sourceId: 'entropiaflow.default', id: 'layout-copy', name: 'Copy', lastModified: 1 });
        await runtime.command('clone-design-system', { sourceId: 'entropiaflow.default', id: 'design-copy', name: 'Copy' });
        const answers: string[] = [];

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('voice-layout-record', { id: 'layout-copy', role: 'user', input: 'Improve the layout' });
        await runtime.command('voice-layout-edit', { id: 'layout-copy', input: 'Improve the layout', respond: (answer: string) => answers.push(answer) });
        await runtime.command('voice-design-record', { id: 'design-copy', role: 'assistant', input: 'I can update that.' });
        await runtime.command('voice-design-edit', { id: 'design-copy', input: 'Improve the design', respond: (answer: string) => answers.push(answer) });
        await expect(runtime.command('voice-layout-record', { id: 'entropiaflow.default', role: 'user', input: 'Change it' })).rejects.toThrow('read-only');
        await expect(runtime.command('voice-design-edit', { id: 'entropiaflow.default', input: 'Change it', respond: () => {} })).rejects.toThrow('did not complete');
        const layoutMessages = await api.loadLayoutConversation('layout-copy');
        const designMessages = await designs.conversation('design-copy');
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(answers).toEqual(['Layout updated', 'Design updated']);
        expect(layoutMessages.map(message => message.text)).toContain('Improve the layout');
        expect(designMessages.map(message => message.text)).toContain('I can update that.');
        expect((await api.loadStream()).layouts['layout-copy'].description).toBe('<h1>Changed</h1>');
        expect((await designs.load()).systems['design-copy'].name).toBe('Changed design');
    });

    it('permanently deletes only the requested trashed layout and design system', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const records = new Map<string, string>();
        const storage = {
            getKeys: async () => [...records.keys()],
            getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
            setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
        };
        const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
        const designs = new OverlayDesignSystems(new StandaloneStorage(storage, 'design-systems'));
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
            new StandaloneStorage(storage, 'signed-out'), async () => {}, undefined, undefined, designs);
        await runtime.start();
        await runtime.command('clone-layout', { sourceId: 'entropiaflow.default', id: 'target', name: 'Target', lastModified: 1 });
        await runtime.command('clone-layout', { sourceId: 'entropiaflow.default', id: 'keep', name: 'Keep', lastModified: 1 });
        await runtime.command('delete-layout', { id: 'target' });
        await runtime.command('delete-layout', { id: 'keep' });
        await runtime.command('clone-design-system', { sourceId: 'entropiaflow.default', id: 'design-target', name: 'Target' });
        await runtime.command('clone-design-system', { sourceId: 'entropiaflow.default', id: 'design-keep', name: 'Keep' });
        await runtime.command('delete-design-system', { id: 'design-target' });
        await runtime.command('delete-design-system', { id: 'design-keep' });
        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('permanently-delete-layout', { id: 'target' });
        await runtime.command('permanently-delete-design-system', { id: 'design-target' });
        const layouts = await api.loadStream();
        const systems = await designs.load();
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(layouts.trashLayouts.target).toBeUndefined();
        expect(layouts.trashLayouts.keep).toBeDefined();
        expect(systems.trash['design-target']).toBeUndefined();
        expect(systems.trash['design-keep']).toBeDefined();
    });

    it('publishes initial data and routes overlay commands locally', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const published: unknown[] = [];
        const used: string[][] = [];
        const favorites: string[] = [];
        const logs: string[] = [];
        const publisher = {
            initialize: async () => {},
            tick: async () => true,
            setUsedLayouts: (ids: string[]) => { used.push(ids); },
            toggleFavorite: async (role: string, id: string) => { favorites.push(`${role}:${id}`); },
            setBackground: async () => {},
            changeState: async () => {},
            onGameLog: async (message: string) => { logs.push(message); },
        };
        const load = async () => ({
            createStandaloneStream: (_api: any, _inventory: any, send: (value: unknown) => Promise<void>) => {
                publisher.tick = async () => { await send({ layouts: {} }); return true; };
                return publisher;
            },
        });
        const runtime = new StandaloneStreamRuntime(load, { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async delta => { published.push(delta); });

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.start();
        await runtime.command('used-layouts', ['one']);
        await runtime.command('toggle-favorite', { role: 'hunter', layoutId: 'one' });
        await runtime.command('log', 'Alice &amp; Bob');
        const unknown = await runtime.command('unsupported', {});
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(published.length).toBeGreaterThan(0);
        expect(used).toEqual([['one']]);
        expect(favorites).toEqual(['hunter:one']);
        expect(logs).toEqual(['Alice & Bob']);
        expect(unknown).toBe(false);
    });

    it('applies layout management commands and refreshes published layouts', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: string[] = [];
        const publisher = {
            initialize: async () => {}, tick: async () => true, setUsedLayouts: () => {},
            toggleFavorite: async () => {}, setBackground: async () => {}, changeState: async () => {}, onGameLog: async () => {},
            refreshLayouts: async () => { calls.push('refresh'); },
        };
        const api = { loadStream: async () => ({ layouts: {} }), cloneLayout: async (source: string, id: string) => { calls.push(`${source}:${id}`); } };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api as any, {} as any, async () => {});

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.start();
        const handled = await runtime.command('clone-layout', { sourceId: 'source', id: 'copy', name: 'Copy', author: '', lastModified: 1 });
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(handled).toBe(true);
        expect(calls).toEqual(['source:copy', 'refresh']);
    });

    it('uses an empty author when no default author is configured', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let created: any;
        const api = { loadStream: async () => ({ layouts: {}, defaultAuthor: undefined }), createLayout: async (_id: string, layout: any) => { created = layout; } };
        const publisher = { initialize: async () => {}, tick: async () => true, refreshLayouts: async () => {}, setUsedLayouts: () => {}, toggleFavorite: async () => {}, setBackground: async () => {}, changeState: async () => {}, onGameLog: async () => {} };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api as any, {} as any, async () => {});

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.start();
        await runtime.command('create-layout', { id: 'new', layout: { name: 'New', author: '' } });
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(created.author).toBe('');
    });

    it('attributes new and cloned layouts to the current avatar, or leaves author empty when signed out', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const authors: string[] = [];
        const api = { loadStream: async () => ({ layouts: {} }), createLayout: async (_id: string, layout: any) => { authors.push(layout.author); }, cloneLayout: async (_source: string, _id: string, _name: string, author: string) => { authors.push(author); } };
        const publisher = { initialize: async () => {}, tick: async () => true, refreshLayouts: async () => {}, setUsedLayouts: () => {}, setAccountState: () => {} };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api as any, {} as any, async () => {});
        await runtime.start();
        // ============================================================================
        // ACT
        // ============================================================================
        runtime.setAccountState({ status: 'waiting', monitoring: true, avatar: 'Full Avatar Name' });
        await runtime.command('create-layout', { id: 'one', layout: { name: 'One' } });
        await runtime.command('clone-layout', { sourceId: 'one', id: 'two', name: 'Two', lastModified: 1 });
        runtime.setAccountState({ status: 'signed-out', monitoring: true });
        await runtime.command('create-layout', { id: 'three', layout: { name: 'Three' } });
        await runtime.command('clone-layout', { sourceId: 'one', id: 'four', name: 'Four', lastModified: 1 });
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(authors).toEqual(['Full Avatar Name', 'Full Avatar Name', '', '']);
    });

    it('publishes recipe queue changes and detaches after stopping', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let listener = () => {}, refreshes = 0, release!: () => void, entered!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const started = new Promise<void>(resolve => { entered = resolve; });
        const api = { loadStream: async () => ({ layouts: {} }), setCrafterQueueChanged: (value: () => void) => { listener = value; } };
        const publisher = { initialize: async () => {}, tick: async () => true, refreshCrafter: async () => { if (++refreshes === 1) { entered(); await gate; } }, setUsedLayouts: () => {} };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api as any, {} as any, async () => {});
        await runtime.start();
        // ============================================================================
        // ACT
        // ============================================================================
        listener(); await started; listener(); listener(); release();
        for (let i = 0; i < 40 && refreshes < 2; i++) await new Promise(resolve => setTimeout(resolve, 0));
        await runtime.stop();
        const before = refreshes;
        listener();
        await new Promise(resolve => setTimeout(resolve, 0));
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(before).toBe(2);
        expect(refreshes).toBe(before);
    });

    it('routes dialog settings through validation and refreshes only after saving', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const saved: any[] = [];
        let refreshes = 0;
        const api = { loadStream: async () => ({ layouts: {} }), applyLayoutSettings: async (id: string, changes: any, rawValue: string) => { if (changes.dependencies?.includes('missing')) throw new Error('Unknown shared module: missing'); saved.push({ id, changes, rawValue }); } };
        const publisher = { initialize: async () => {}, tick: async () => true, refreshLayouts: async () => { refreshes++; }, setUsedLayouts: () => {} };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api as any, {} as any, async () => {});
        await runtime.start();
        const before = refreshes;
        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('apply-layout-settings', { id:'layout', changes:{ dependencies:['known'] }, rawValue:'known' });
        await expect(runtime.command('apply-layout-settings', { id:'layout', changes:{ dependencies:['missing'] } })).rejects.toThrow('missing');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(saved).toEqual([{ id:'layout', changes:{ dependencies:['known'] }, rawValue:'known' }]);
        expect(refreshes).toBe(before + 1);
        await runtime.stop();
    });
    it('assigns the verified avatar as author and rejects signed-out requests', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const changes: any[] = [];
        const api = { loadStream: async () => ({ layouts: {} }), applyLayoutResult: async (id: string, value: any) => { changes.push({ id, ...value }); } };
        const publisher = { initialize: async () => {}, tick: async () => true, refreshLayouts: async () => {}, setUsedLayouts: () => {}, setAccountState: () => {} };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api as any, {} as any, async () => {});
        await runtime.start();
        // ============================================================================
        // ACT
        // ============================================================================
        await expect(runtime.command('assign-layout-author', { id: 'layout' })).rejects.toThrow('Sign in');
        runtime.setAccountState({ status: 'waiting', monitoring: true, avatar: 'Full Avatar Name' });
        await runtime.command('assign-layout-author', { id: 'layout' });
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(changes).toEqual([{ id: 'layout', author: 'Full Avatar Name' }]);
    });

    it('answers layout questions without edits and rejects answers if the layout changes', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let saved: any = { name: 'Original', author: 'Avatar', lastModified: 1 };
        let changeDuringQuestion = false; let writes = 0; const answers: string[] = [];
        const api = { loadStream: async () => ({ layouts: { layout: structuredClone(saved) } }), loadLayoutAgentStatus: async () => ({ state: 'ready' }), applyLayoutResult: async () => { writes++; } };
        const publisher = { initialize: async () => {}, tick: async () => true, setUsedLayouts: () => {} };
        const question = async (_id: string, layout: any, _text: string) => { if (changeDuringQuestion) saved = { ...saved, name: 'Changed', lastModified: 2 }; return `About ${layout.name}`; };
        const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api as any, {} as any, async () => {}, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, question);
        await runtime.start();
        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.command('voice-layout-question', { id: 'layout', input: 'Describe it', sessionId: 'session', respond: (answer: string) => answers.push(answer) });
        changeDuringQuestion = true;
        await expect(runtime.command('voice-layout-question', { id: 'layout', input: 'Change the name', sessionId: 'session', respond: (answer: string) => answers.push(answer) })).rejects.toThrow('changed');
        await runtime.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(answers).toEqual(['About Original']);
        expect(writes).toBe(0);
    });

    it('does not start a publisher if stopped while loading', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let finish!: (library: any) => void;
        let created = false;
        const runtime = new StandaloneStreamRuntime(
            () => new Promise(resolve => { finish = resolve; }), {} as any, {} as any, async () => {},
        );
        const starting = runtime.start();

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.stop();
        finish({ createStandaloneStream: () => { created = true; } });
        await starting;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(created).toBe(false);
    });
});

it('routes Hunter session reset and undo to the owning overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const calls: string[] = [];
    const publisher = { initialize: async () => {}, tick: async () => true, resetHunterSession: async (owner: string) => { calls.push(`reset:${owner}`); }, undoHunterSession: async (owner: string) => { calls.push(`undo:${owner}`); } };
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async () => {});
    await runtime.start();
    // ============================================================================
    // ACT
    // ============================================================================
    try { await runtime.command('hunter-item-action', { type: 'session-reset', name: 'overlay-a' }); await runtime.command('hunter-item-action', { type: 'session-undo', name: 'overlay-a' }); }
    finally { await runtime.stop(); }
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calls).toEqual(['reset:overlay-a', 'undo:overlay-a']);
});

it('routes historical session selection to the publisher', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const calls: unknown[] = [];
    const publisher = { initialize: async () => {}, tick: async () => true, selectInventorySessionStart: async (value: unknown) => { calls.push(value); } };
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async () => {});
    await runtime.start();
    // ============================================================================
    // ACT
    // ============================================================================
    try { await runtime.command('hunter-item-action', { type: 'inventory-session-start', value: '123' }); }
    finally { await runtime.stop(); }
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(calls).toEqual(['123']);
});

it('saves overlay-only filter state without scheduling a stream tick', async () => {
    // ARRANGE
    const writes: unknown[] = [];
    let ticks = 0;
    const publisher = { initialize: async () => {}, tick: async () => { ticks++; return true; }, registerOverlay: async () => {}, changeOverlayState: async (...args: unknown[]) => { writes.push(args); } };
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), { loadStream: async () => ({ layouts: {} }) } as any, {} as any, async () => {});
    await runtime.start();
    const before = ticks;
    // ACT
    try { await runtime.command('change-state', { overlayId: 'first', layoutId: 'inventory', key: 'inventorySearch', value: 'iron', localOnly: true }); }
    finally { await runtime.stop(); }
    // ASSERT
    expect(writes).toEqual([['first', 'inventorySearch', 'iron', undefined, true]]);
    expect(ticks).toBe(before);
});

it('measures publication gaps when a real active-overlay stream has a slow publication', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const records = new Map<string, string>();
    const storage = {
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
        setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
    };
    const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
    const realInterval = globalThis.setInterval, realNow = Date.now;
    let scheduled!: () => void, now = realNow(), slow = false, release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const publications: number[] = [];
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
        new StandaloneStorage(storage, 'signed-out'), async () => {
            if (slow) { publications.push(now); if (publications.length === 1) await held; }
        });
    globalThis.setInterval = ((callback: TimerHandler, delay?: number, ...args: any[]) => {
        if (delay === 200 && typeof callback === 'function') { scheduled = () => callback(...args); return 0 as any; }
        return realInterval(callback, delay, ...args);
    }) as typeof setInterval;
    try {
        await runtime.start();
        await runtime.command('used-layouts', ['entropiaflow.globals']);
        await runtime.command('register-overlay', { overlayId: 'gap-test', layoutId: 'entropiaflow.globals' });
        now = realNow() + 10000;
        Date.now = () => now;
        slow = true;

        // ============================================================================
        // ACT
        // ============================================================================
        scheduled();
        for (let i = 0; i < 100 && !publications.length; i++) await new Promise(resolve => setTimeout(resolve, 1));
        for (let elapsed = 200; elapsed <= 3400; elapsed += 200) { now += 200; scheduled(); }
        release();
        await (runtime as any).tickPending;
        now += 200;
        scheduled();
        await (runtime as any).tickPending;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(publications).toHaveLength(2);
        expect(publications[1] - publications[0]).toBe(3600);
    } finally {
        release();
        Date.now = realNow;
        globalThis.setInterval = realInterval;
        await runtime.stop();
    }
});

it('measures active-overlay publications through the populated standalone runtime', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const records = new Map<string, string>();
    const storage = {
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
        setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
    };
    const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
    const layout = (await api.loadStream()).layouts['entropiaflow.globals'];
    await api.createLayout('gap-benchmark', { ...layout, name: 'Gap benchmark', readonly: false, htmlTemplate: '{{measuredSample}}', formulaJavaScript: "return { measuredSample: Number(typeof sample === 'undefined' ? 0 : sample) };" });
    const history = Array.from({ length: 5 }, (_, date) => ({ meta: { date: date * 86400000, total: 1000 }, itemlist: Array.from({ length: 1000 }, (_, i) => ({ n: `Item ${i}`, q: String(i + date + 1), v: '1', c: 'CARRIED' })) }));
    const manager = { getList: async () => history, getRevision: () => 1, subscribeOnChanged: () => {}, unsubscribeOnChanged: () => {} };
    let snapshot: any = {}, onPublication: (() => void) | undefined;
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
        new StandaloneStorage(storage, 'signed-out'), async delta => { snapshot = applyDelta(snapshot, delta); onPublication?.(); }, manager);
    try {
        await runtime.start();
        await runtime.command('used-layouts', ['gap-benchmark']);
        await runtime.command('register-overlay', { overlayId: 'benchmark', layoutId: 'gap-benchmark' });
        while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        const samples: number[] = [];

        // ============================================================================
        // ACT
        // ============================================================================
        for (let value = 1; value <= 10; value++) {
            let resolve!: () => void;
            const received = new Promise<void>(done => { resolve = done; });
            onPublication = () => { if (snapshot.layoutData?.['overlay:benchmark']?.measuredSample === value) resolve(); };
            const started = performance.now();
            await runtime.command('change-state', { overlayId: 'benchmark', layoutId: 'gap-benchmark', key: 'sample', value: String(value) });
            const timeout = setTimeout(() => resolve(), 5000);
            try { await received; } finally { clearTimeout(timeout); }
            expect(snapshot.layoutData?.['overlay:benchmark']?.measuredSample).toBe(value);
            samples.push(performance.now() - started);
            while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        }
        onPublication = undefined;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(snapshot.layoutData['overlay:benchmark'].measuredSample).toBe(10);
        expect(samples).toHaveLength(10);
        expect((runtime as any).publisher.builder._sharedFormulaCache.has('inventoryChanges')).toBe(true);
        expect((runtime as any).publisher.builder._sharedFormulaCache.has('traderInventory')).toBe(true);
        const sorted = [...samples].sort((a, b) => a - b);
        console.info(`Standalone active-overlay benchmark: 5 snapshots x 1000 items; p50=${sorted[4].toFixed(1)}ms p95=${sorted[9].toFixed(1)}ms`);
    } finally { onPublication = undefined; await runtime.stop(); }
}, 30000);

it('measures continuous relay publications while a populated stream changes', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const records = new Map<string, string>(), storedAt: number[] = [];
    const storage = {
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
        setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); if (key === 'streamVer') storedAt.push(performance.now()); },
    };
    const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
    const layout = (await api.loadStream()).layouts['entropiaflow.globals'];
    await api.createLayout('cadence-benchmark', { ...layout, name: 'Cadence benchmark', readonly: false, htmlTemplate: '{{measuredSample}}{{#rows}}{{n}}{{/rows}}', formulaJavaScript: "return { measuredSample: Number(typeof sample === 'undefined' ? 0 : sample), rows: inventoryHistory[inventoryHistory.length - 1].itemlist };" });
    const history = Array.from({ length: 5 }, (_, date) => ({ meta: { date: date * 86400000, total: 1000 }, itemlist: Array.from({ length: 1000 }, (_, i) => ({ n: `Item ${i}`, q: String(i + date + 1), v: '1', c: 'CARRIED' })) }));
    let inventoryRevision = 1;
    const inventoryListeners: (() => Promise<void>)[] = [];
    const manager = { getList: async () => history, getRevision: () => inventoryRevision, subscribeOnChanged: (listener: () => Promise<void>) => { inventoryListeners.push(listener); }, unsubscribeOnChanged: () => {} };
    const sentAt: number[] = [];
    const socket: any = { readyState: 1, send: (wire: string) => { if (JSON.parse(wire).type === 'stream-snapshot') sentAt.push(performance.now()); }, close: () => {} };
    let snapshot: any = {}, sequence = 0;
    const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence, snapshot }), async () => {});
    const recovery = new WindowDataPublisher(storage.setData);
    const operationStarts = new Map<string, number>(), operationDurations: { stage: string; duration: number; at: number }[] = [];
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api, new StandaloneStorage(storage, 'signed-out'), async delta => {
        snapshot = applyDelta(snapshot, delta);
        const version = ++sequence, stamped = endpoint.publish(version, snapshot).snapshot;
        await recovery.send('stream', version, stamped);
    }, manager, undefined, undefined, undefined, undefined, undefined, undefined, (stage, event, index) => {
        const key = `${stage}.${index}`;
        if (event === 'start') operationStarts.set(key, performance.now());
        else if (event === 'complete') { const start = operationStarts.get(key); if (start !== undefined) operationDurations.push({ stage: key, duration: performance.now() - start, at: start }); }
    });
    const authority = new StreamPublicationAuthority(() => storage.getData('direct-current-epoch'), endpoint.epochId, () => { throw new Error('Unexpected session replacement'); });
    const ticker = new StreamPublicationTicker(() => { authority.check(); publishContinuousStream(++sequence, snapshot, endpoint, recovery, error => { throw error; }); });
    try {
        await runtime.start();
        const builder = (runtime as any).publisher.builder, timing = builder.timing;
        builder.timing = (stage: string, duration: number) => { timing?.(stage, duration); if (stage.startsWith('module.') || stage.startsWith('stream.')) operationDurations.push({ stage, duration, at: performance.now() - duration }); };
        await runtime.command('used-layouts', ['cadence-benchmark']);
        await runtime.command('register-overlay', { overlayId: 'cadence', layoutId: 'cadence-benchmark' });
        while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        const log = (runtime as any).publisher.gameLog;
        log.source = { checkpoint: emptyGameLogData(), current: emptyGameLogData(), events: Array.from({ length: 5000 }, (_, i) => ({ serial: i + 1, time: i * 2000, channel: 'System', player: '', message: 'Loot', data: { loot: { name: 'Ore', quantity: 1, value: 1 } } })), resetPositions: [], initialClocks: { lastLootTime: 0, lastKillLootTime: 0 } };
        endpoint.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        await storage.setData('direct-current-epoch', endpoint.epochId); authority.start();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { subscriptionId: '11111111-1111-4111-8111-111111111111' } }) });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        sentAt.length = 0; storedAt.length = 0;
        // ============================================================================
        // ACT
        // ============================================================================
        ticker.start();
        await new Promise(resolve => setTimeout(resolve, 600));
        const idleEnd = sentAt.length, idleStorageEnd = storedAt.length;
        for (let value = 1; value <= 5; value++) {
            if (value === 3) {
                history[history.length - 1].itemlist[0].q = '1234';
                inventoryRevision++;
                await Promise.all(inventoryListeners.map(listener => listener()));
            }
            await runtime.command('change-state', { overlayId: 'cadence', layoutId: 'cadence-benchmark', key: 'sample', value: String(value) });
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        await new Promise(resolve => setTimeout(resolve, 600));
        ticker.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        const gaps = sentAt.slice(1).map((time, index) => time - sentAt[index]);
        const idleGaps = sentAt.slice(1, idleEnd).map((time, index) => time - sentAt[index]);
        const storageGaps = storedAt.slice(1).map((time, index) => time - storedAt[index]);
        const idleStorageGaps = storedAt.slice(1, idleStorageEnd).map((time, index) => time - storedAt[index]);
        expect(idleGaps.length).toBeGreaterThanOrEqual(3);
        expect(idleStorageGaps.length).toBeGreaterThanOrEqual(3);
        expect(gaps.length).toBeGreaterThanOrEqual(10);
        expect(storageGaps.length).toBeGreaterThanOrEqual(10);
        expect(snapshot.layoutData['overlay:cadence'].rows).toHaveLength(1000);
        const sorted = [...gaps].sort((a, b) => a - b);
        const storageSorted = [...storageGaps].sort((a, b) => a - b);
        console.info(`Continuous publication benchmark: 5 x 1000 inventory rows and 5000 log events; relay ${gaps.length} gaps idle max=${Math.max(...idleGaps).toFixed(1)}ms p50=${sorted[Math.floor(sorted.length * 0.5)].toFixed(1)}ms p95=${sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(1)}ms max=${sorted.at(-1)!.toFixed(1)}ms; storage ${storageGaps.length} gaps idle max=${Math.max(...idleStorageGaps).toFixed(1)}ms p50=${storageSorted[Math.floor(storageSorted.length * 0.5)].toFixed(1)}ms p95=${storageSorted[Math.ceil(storageSorted.length * 0.95) - 1].toFixed(1)}ms max=${storageSorted.at(-1)!.toFixed(1)}ms`);
        console.info('Slowest calculation stages (ms):', operationDurations.sort((a, b) => b.duration - a.duration).slice(0, 5).map(({ stage, duration }) => `${stage}=${duration.toFixed(1)}`).join(', '));
        console.info('Slowest module stages (ms):', operationDurations.filter(({ stage }) => stage.startsWith('module.')).slice(0, 8).map(({ stage, duration }) => `${stage}=${duration.toFixed(1)}`).join(', '));
        const longestIndex = gaps.indexOf(Math.max(...gaps)), from = sentAt[longestIndex], to = sentAt[longestIndex + 1];
        console.info('Stages overlapping the longest gap:', operationDurations.filter(item => item.at < to && item.at + item.duration > from).slice(0, 8).map(({ stage, duration }) => `${stage}=${duration.toFixed(1)}`).join(', '));
        if (process.env.ENTROPIA_ENFORCE_CADENCE === '1') { expect(sorted.at(-1)!).toBeLessThan(200); expect(storageSorted.at(-1)!).toBeLessThan(200); }
    } finally { ticker.stop(); authority.stop(); endpoint.stop(); await runtime.stop(); }
}, 30000);

it('reproduces large-history publication gaps with an unaudited custom overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const records = new Map<string, string>();
    const storage = {
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
        setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
    };
    const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
    const base = (await api.loadStream()).layouts['entropiaflow.globals'];
    await api.createLayout('large-history-repro', { ...base, name: 'Synthetic large history', readonly: false, htmlTemplate: '{{measuredSample}}', formulaJavaScript: "return { measuredSample: Number(typeof sample === 'undefined' ? 0 : sample) };" });
    const history = Array.from({ length: 19 }, (_, date) => ({
        meta: { date: date * 86400000, total: 2764 },
        itemlist: Array.from({ length: 2763 + (date < 3 ? 1 : 0) }, (_, i) => ({ n: `Synthetic Item ${i} Calibration Series Synthetic Variant`, q: String(i + 1), v: '1.00', c: 'CARRIED' })),
    }));
    const manager = { getList: async () => history, getRevision: () => 1, subscribeOnChanged: () => {}, unsubscribeOnChanged: () => {} };
    let snapshot: any = {}, sequence = 0;
    const publications: number[] = [], stages: { stage: string; duration: number }[] = [];
    const socket: any = { readyState: 1, send: (wire: string) => { if (JSON.parse(wire).type === 'stream-snapshot') publications.push(performance.now()); }, close: () => {} };
    const relay = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence, snapshot }), async () => {});
    const recovery = new WindowDataPublisher(storage.setData);
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api, new StandaloneStorage(storage, 'synthetic'), async delta => {
        snapshot = applyDelta(snapshot, delta);
        const version = ++sequence, stamped = relay.publish(version, snapshot).snapshot;
        await recovery.send('stream', version, stamped);
    }, manager);
    const authority = new StreamPublicationAuthority(() => storage.getData('direct-current-epoch'), relay.epochId, () => { throw new Error('Unexpected session replacement'); });
    const ticker = new StreamPublicationTicker(() => { authority.check(); publishContinuousStream(++sequence, snapshot, relay, recovery, error => { throw error; }); });
    try {
        await runtime.start();
        const builder = (runtime as any).publisher.builder, timing = builder.timing;
        builder.timing = (stage: string, duration: number) => { timing?.(stage, duration); stages.push({ stage, duration }); };
        await runtime.command('used-layouts', ['large-history-repro']);
        await runtime.command('register-overlay', { overlayId: 'large-history', layoutId: 'large-history-repro' });
        while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        relay.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        await storage.setData('direct-current-epoch', relay.epochId); authority.start();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { subscriptionId: '11111111-1111-4111-8111-111111111111' } }) });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        stages.length = 0; publications.length = 0;

        // ============================================================================
        // ACT
        // ============================================================================
        ticker.start();
        await new Promise(resolve => setTimeout(resolve, 200));
        for (let value = 1; value <= 3; value++) {
            await runtime.command('change-state', { overlayId: 'large-history', layoutId: 'large-history-repro', key: 'sample', value: String(value) });
            while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
            await new Promise(resolve => setTimeout(resolve, 75));
        }
        await new Promise(resolve => setTimeout(resolve, 200));
        ticker.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        const inventory = stages.filter(item => item.stage === 'module.direct.inventory.history-fingerprint').map(item => item.duration);
        const trader = stages.filter(item => item.stage === 'module.direct.trader.history-fingerprint').map(item => item.duration);
        const gaps = publications.slice(1).map((value, index) => value - publications[index]);
        expect(history.reduce((sum, item) => sum + item.itemlist.length, 0)).toBe(52500);
        expect(JSON.stringify(history).length).toBeGreaterThan(5_000_000);
        expect(inventory.length).toBeGreaterThanOrEqual(3);
        expect(trader.length).toBeGreaterThanOrEqual(3);
        expect(stages.filter(item => item.stage === 'module.direct.cache.hit').length).toBeGreaterThanOrEqual(6);
        expect(gaps.length).toBeGreaterThan(0);
        const maximum = (values: number[]) => values.length ? Math.max(...values).toFixed(1) : 'n/a';
        const sortedGaps = [...gaps].sort((a, b) => a - b);
        const percentile = (p: number) => sortedGaps[Math.ceil(sortedGaps.length * p) - 1].toFixed(1);
        console.info(`Large-history reproduction: 19 snapshots, 52500 synthetic rows; inventory fingerprints=${inventory.length} max=${maximum(inventory)}ms; Trader fingerprints=${trader.length} max=${maximum(trader)}ms; cache hits=${stages.filter(item => item.stage === 'module.direct.cache.hit').length}; publication gaps=${gaps.length} p50=${percentile(0.5)}ms p95=${percentile(0.95)}ms max=${maximum(gaps)}ms >=200ms=${gaps.filter(gap => gap >= 200).length}`);
    } finally { ticker.stop(); authority.stop(); relay.stop(); await runtime.stop(); }
}, 60000);

it('publishes continuously with owned large history and a restricted custom overlay', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const records = new Map<string, string>();
    const storage = {
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
        setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
    };
    const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
    const base = (await api.loadStream()).layouts['entropiaflow.globals'];
    await api.createLayout('large-history-repro', { ...base, name: 'Synthetic large history', readonly: false, htmlTemplate: '{{measuredSample}}', formulaJavaScript: "return { measuredSample: Number(1) };" });
    const history = Array.from({ length: 19 }, (_, date) => ({
        meta: { date: date * 86400000, total: 2764 },
        itemlist: Array.from({ length: 2763 + (date < 3 ? 1 : 0) }, (_, i) => ({ n: `Synthetic Item ${i} Calibration Series Synthetic Variant`, q: String(i + 1 + (i % 10 === 0 ? date : 0)), v: '1.00', c: 'CARRIED' })),
    }));
    const inventoryStorage = new InventoryStorage({} as any);
    (inventoryStorage as any).list = history;
    const manager = new InventoryManager(inventoryStorage, true);
    let snapshot: any = {}, sequence = 0;
    const publications: number[] = [], stages: { stage: string; duration: number }[] = [];
    const socket: any = { readyState: 1, send: (wire: string) => { if (JSON.parse(wire).type === 'stream-snapshot') publications.push(performance.now()); }, close: () => {} };
    const relay = new DirectRelayMain(async () => ({ port: 1, token: 'secret' }), () => socket, () => ({ sequence, snapshot }), async () => {});
    const recovery = new WindowDataPublisher(storage.setData);
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api, new StandaloneStorage(storage, 'synthetic'), async delta => {
        snapshot = applyDelta(snapshot, delta);
        const version = ++sequence, stamped = relay.publish(version, snapshot).snapshot;
        await recovery.send('stream', version, stamped);
    }, manager);
    const authority = new StreamPublicationAuthority(() => storage.getData('direct-current-epoch'), relay.epochId, () => { throw new Error('Unexpected session replacement'); });
    const ticker = new StreamPublicationTicker(() => { authority.check(); publishContinuousStream(++sequence, snapshot, relay, recovery, error => { throw error; }); });
    try {
        await runtime.start();
        await (runtime as any).publisher.settings.setLast(86400000);
        const builder = (runtime as any).publisher.builder, timing = builder.timing;
        builder.timing = (stage: string, duration: number) => { timing?.(stage, duration); stages.push({ stage, duration }); };
        await runtime.command('used-layouts', ['large-history-repro']);
        await runtime.command('register-overlay', { overlayId: 'large-history', layoutId: 'large-history-repro' });
        while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        relay.start(); await Promise.resolve(); await Promise.resolve(); socket.onopen();
        await storage.setData('direct-current-epoch', relay.epochId); authority.start();
        socket.onmessage({ data: JSON.stringify({ type: 'authenticated', clientId: 'main' }) });
        socket.onmessage({ data: JSON.stringify({ type: 'stream-subscribe', from: 'overlay-11111111-1111-4111-8111-111111111111', data: { subscriptionId: '11111111-1111-4111-8111-111111111111' } }) });
        for (let i = 0; i < 10; i++) await Promise.resolve();
        stages.length = 0; publications.length = 0;

        // ============================================================================
        // ACT
        // ============================================================================
        ticker.start();
        await new Promise(resolve => setTimeout(resolve, 200));
        for (let value = 1; value <= 3; value++) {
            // Model a new inventory revision while retaining the verified snapshots.
            (inventoryStorage as any).revision++;
            await runtime.command('change-state', { overlayId: 'large-history', layoutId: 'large-history-repro', key: 'sample', value: String(value) });
            while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
            await new Promise(resolve => setTimeout(resolve, 75));
        }
        await new Promise(resolve => setTimeout(resolve, 200));
        ticker.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        const inventory = stages.filter(item => item.stage === 'module.direct.inventory.history-fingerprint').map(item => item.duration);
        const trader = stages.filter(item => item.stage === 'module.direct.trader.history-fingerprint').map(item => item.duration);
        const gaps = publications.slice(1).map((value, index) => value - publications[index]);
        expect(history.reduce((sum, item) => sum + item.itemlist.length, 0)).toBe(52500);
        expect(JSON.stringify(history).length).toBeGreaterThan(5_000_000);
        expect(inventory).toHaveLength(0);
        expect(trader).toHaveLength(0);
        expect(stages.filter(item => item.stage === 'module.direct.history-validation')).toHaveLength(0);
        expect(stages.filter(item => item.stage === 'module.direct.cache.validate').length).toBeGreaterThanOrEqual(3);
        expect(stages.filter(item => item.stage === 'module.direct.inventory.comparison.hit').length).toBeGreaterThan(0);
        expect(gaps.length).toBeGreaterThan(0);
        const maximum = (values: number[]) => values.length ? Math.max(...values).toFixed(1) : 'n/a';
        const sortedGaps = [...gaps].sort((a, b) => a - b);
        const percentile = (p: number) => sortedGaps[Math.ceil(sortedGaps.length * p) - 1].toFixed(1);
        console.info(`Owned large-history benchmark: 19 snapshots, 52500 synthetic rows; inventory fingerprints=${inventory.length} max=${maximum(inventory)}ms; Trader fingerprints=${trader.length} max=${maximum(trader)}ms; cache hits=${stages.filter(item => item.stage === 'module.direct.cache.hit').length}; publication gaps=${gaps.length} p50=${percentile(0.5)}ms p95=${percentile(0.95)}ms max=${maximum(gaps)}ms >=200ms=${gaps.filter(gap => gap >= 200).length}`);
        if (process.env.ENTROPIA_ENFORCE_CADENCE === '1') expect(Math.max(...gaps)).toBeLessThan(200);
    } finally { ticker.stop(); authority.stop(); relay.stop(); await runtime.stop(); }
}, 60000);

it('calculates and renders the requested Layout Definition within 500 ms of registration', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { definitionSystemLayout } = await import('./definitionLayout');
    const { DEFINITION_LAYOUT_ID, definitionWindowData, definitionOpenReady } = await import('./editorOpen');
    const { default: Mustache } = await import('../../chrome-extension/node_modules/mustache');
    const records = new Map<string, string>();
    const storage = {
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
        setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
    };
    const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
    const base = (await api.loadStream()).layouts['entropiaflow.globals'];
    const target = 'definition-opening-target';
    await api.createLayout(target, { ...base, name: 'Opening performance target', readonly: false });
    const window = definitionWindowData(target, undefined, undefined, undefined, DEFINITION_LAYOUT_ID);
    let snapshot: any = {}, onPublication: (() => void) | undefined;
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
        new StandaloneStorage(storage, 'definition-opening-performance'), async delta => { snapshot = applyDelta(snapshot, delta); onPublication?.(); });
    try {
        await runtime.start();
        await runtime.command('used-layouts', [DEFINITION_LAYOUT_ID, target]);
        while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        let rendered = '', elapsed = Infinity;
        let resolve!: () => void;
        const received = new Promise<void>(done => { resolve = done; });

        // ============================================================================
        // ACT
        // ============================================================================
        const started = performance.now();
        onPublication = () => {
            const data = snapshot.layoutData?.[`overlay:${window.overlayId}`];
            if (!data || !definitionOpenReady(window.initialState, data)) return;
            const html = Mustache.render(definitionSystemLayout().htmlTemplate, data);
            if (!html.includes('Opening performance target')) return;
            rendered = html;
            elapsed = performance.now() - started;
            onPublication = undefined;
            resolve();
        };
        await runtime.command('register-overlay', { overlayId: window.overlayId, layoutId: window.layoutId, initialState: window.initialState });
        const timeout = setTimeout(resolve, 15000);
        try { await received; } finally { clearTimeout(timeout); }

        // ============================================================================
        // ASSERT
        // ============================================================================
        console.info(`Definition registration to rendered target: ${Number.isFinite(elapsed) ? elapsed.toFixed(1) : 'timeout'}ms`);
        expect(rendered).toContain('Opening performance target');
        expect(elapsed).toBeLessThan(500);
    } finally { onPublication = undefined; await runtime.stop(); }
}, 30000);

it('opens a normal layout within 500 ms with two large Definition windows active', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { DEFINITION_LAYOUT_ID } = await import('./editorOpen');
    const { default: Mustache } = await import('../../chrome-extension/node_modules/mustache');
    const records = new Map<string, string>();
    const storage = {
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
        setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
    };
    const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
    const base = (await api.loadStream()).layouts['entropiaflow.globals'];
    const target = 'large-opening-target';
    await api.createLayout(target, { ...base, name: 'Synthetic large target', readonly: false,
        formulaJavaScript: "return { catalog: Array.from({length: 4089}, (_, i) => ({name: 'Synthetic blueprint ' + i})), history: inventoryHistory };",
        htmlTemplate: '{{catalog}}{{history}}' });
    const history = Array.from({ length: 19 }, (_, date) => ({ meta: { date: date * 86400000, total: 2764 },
        itemlist: Array.from({ length: 2763 }, (_, i) => {
            const seed = date * 2763 + i;
            const suffix = [1, 2, 3].map(n => (Math.imul(seed ^ (n * 0x9e3779b9), 0x85ebca6b) >>> 0).toString(36)).join('-');
            return { n: `Synthetic Item ${i} ${suffix}`, q: String(i + 1), v: '1.00', c: 'CARRIED' };
        }) }));
    const manager = { getList: async () => history, getRevision: () => 1, subscribeOnChanged: () => {}, unsubscribeOnChanged: () => {} };
    let snapshot: any = {}, onPublication: (() => void) | undefined;
    let sequence = 0;
    const recovery = new WindowDataPublisher(async () => {});
    const endpoint = new DirectRelayMain(async () => ({ port: 1, token: 'test' }), () => { throw new Error('offline'); }, () => ({ sequence, snapshot }), async () => {});
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
        new StandaloneStorage(storage, 'multi-definition-opening'), async delta => {
            snapshot = applyDelta(snapshot, delta);
            const published = endpoint.publish(++sequence, snapshot);
            await recovery.send('stream', sequence, published.snapshot, undefined, published.serializedSnapshot);
            onPublication?.();
        }, manager);
    try {
        await runtime.start();
        await runtime.command('used-layouts', [DEFINITION_LAYOUT_ID, target, 'entropiaflow.chooser', 'entropiaflow.crafting']);
        for (const [overlayId, expanded] of [['definition-one', '1'], ['definition-two', '0']]) {
            await runtime.command('register-overlay', { overlayId, layoutId: DEFINITION_LAYOUT_ID,
                initialState: { layoutSnapshotIds: target, definitionSection_variables: expanded } });
        }
        await runtime.command('register-overlay', { overlayId: 'normal-opening', layoutId: 'entropiaflow.chooser' });
        while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        const firstDefinition = snapshot.layoutData?.['overlay:definition-one'];
        const secondDefinition = snapshot.layoutData?.['overlay:definition-two'];
        const expandedVariables = firstDefinition?.sections?.find((section: any) => section.key === 'variables');
        const collapsedVariables = secondDefinition?.sections?.find((section: any) => section.key === 'variables');
        const initialLayout = snapshot.layoutData?.['overlay:normal-opening']?.__definitionId;
        const unrelatedSnapshots = snapshot.layoutData?.['entropiaflow.crafting']?.layoutSnapshots;
        const snapshotBytes = JSON.stringify(snapshot).length;
        let rendered = '', elapsed = Infinity;
        let resolve!: () => void;
        const received = new Promise<void>(done => { resolve = done; });
        // ============================================================================
        // ACT
        // ============================================================================
        const started = performance.now();
        onPublication = () => {
            const data = snapshot.layoutData?.['overlay:normal-opening'];
            if (data?.__definitionId !== 'entropiaflow.crafting') return;
            rendered = Mustache.render(snapshot.layouts['entropiaflow.crafting'].htmlTemplate, { ...snapshot.commonData, ...data });
            elapsed = performance.now() - started;
            onPublication = undefined;
            resolve();
        };
        await runtime.command('register-overlay', { overlayId: 'normal-opening', layoutId: 'entropiaflow.crafting' });
        const timeout = setTimeout(resolve, 15000);
        try { await received; } finally { clearTimeout(timeout); }
        // ============================================================================
        // ASSERT
        // ============================================================================
        console.info(`Normal layout with two Definitions: ${Number.isFinite(elapsed) ? elapsed.toFixed(1) : 'timeout'}ms; publication ${snapshotBytes} characters`);
        expect(expandedVariables?.expanded).toBe(true);
        expect(expandedVariables?.variables?.rows?.some((row: any) => row.name === 'history')).toBe(true);
        expect(collapsedVariables?.expanded).toBe(false);
        expect(initialLayout).toBe('entropiaflow.chooser');
        expect(unrelatedSnapshots).toBeUndefined();
        expect(snapshotBytes).toBeGreaterThan(1_000_000);
        expect(rendered).toContain('No blueprint selected');
        expect(elapsed).toBeLessThan(500);
    } finally { onPublication = undefined; await runtime.stop(); }
}, 60000);

it('renders Layout Definition Variables toggles within 500 ms with large target data', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const { definitionSystemLayout } = await import('./definitionLayout');
    const { DEFINITION_LAYOUT_ID } = await import('./editorOpen');
    const { default: Mustache } = await import('../../chrome-extension/node_modules/mustache');
    const records = new Map<string, string>();
    const storage = {
        getKeys: async () => [...records.keys()],
        getData: async (key: string) => { const value = records.get(key); if (value === undefined) throw { code: 'NE_ST_NOSTKEX' }; return value; },
        setData: async (key: string, value: string | null) => { if (value === null) records.delete(key); else records.set(key, value); },
    };
    const api = new StandaloneStreamStorage(new StandaloneStorage(storage, 'stream'));
    const base = (await api.loadStream()).layouts['entropiaflow.globals'];
    await api.createLayout('definition-large-target', { ...base, name: 'Large catalog', readonly: false,
        formulaJavaScript: "return { catalog: Array.from({length: 4089}, (_, i) => ({name: 'Synthetic blueprint ' + i})), history: inventoryHistory };",
        htmlTemplate: '{{catalog}}{{history}}' });
    const history = Array.from({ length: 19 }, (_, date) => ({ meta: { date: date * 86400000, total: 2764 },
        itemlist: Array.from({ length: 2763 }, (_, i) => ({ n: `Synthetic Item ${i} Calibration Series`, q: String(i + 1), v: '1.00', c: 'CARRIED' })) }));
    const manager = { getList: async () => history, getRevision: () => 1, subscribeOnChanged: () => {}, unsubscribeOnChanged: () => {} };
    let snapshot: any = {}, onPublication: (() => void) | undefined;
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream } as any), api,
        new StandaloneStorage(storage, 'definition-performance'), async delta => { snapshot = applyDelta(snapshot, delta); onPublication?.(); }, manager);
    try {
        await runtime.start();
        await runtime.command('used-layouts', [DEFINITION_LAYOUT_ID, 'definition-large-target']);
        await runtime.command('register-overlay', { overlayId: 'definition-performance', layoutId: DEFINITION_LAYOUT_ID,
            initialState: { layoutSnapshotIds: 'definition-large-target', definitionSection_variables: '0' } });
        while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        const samples: number[] = [];
        const rendered: string[] = [];

        // ============================================================================
        // ACT
        // ============================================================================
        for (const value of ['1', '0']) {
            let resolve!: () => void;
            const received = new Promise<void>(done => { resolve = done; });
            const started = performance.now();
            onPublication = () => {
                const data = snapshot.layoutData?.['overlay:definition-performance'];
                const section = data?.sections?.find((item: any) => item.key === 'variables');
                if (section?.expanded !== (value === '1')) return;
                const html = Mustache.render(definitionSystemLayout().htmlTemplate, data);
                if (!html.includes(`aria-expanded="${value === '1'}"`)) return;
                rendered.push(html);
                samples.push(performance.now() - started);
                onPublication = undefined;
                resolve();
            };
            await runtime.command('change-state', { overlayId: 'definition-performance', layoutId: DEFINITION_LAYOUT_ID, key: 'definitionSection_variables', value });
            const timeout = setTimeout(resolve, 15000);
            try { await received; } finally { clearTimeout(timeout); onPublication = undefined; }
            while ((runtime as any).refreshPending) await (runtime as any).refreshPending;
        }

        // ============================================================================
        // ASSERT
        // ============================================================================
        console.info(`Definition Variables render: expand=${samples[0]?.toFixed(1) ?? 'timeout'}ms collapse=${samples[1]?.toFixed(1) ?? 'timeout'}ms`);
        expect(rendered).toHaveLength(2);
        expect(rendered[0]).toContain('Filter variables');
        expect(rendered[0]).toContain('history');
        expect(rendered[0]).toContain('catalog');
        expect(rendered[1]).not.toContain('Filter variables');
        expect(Math.max(...samples)).toBeLessThan(500);
    } finally { onPublication = undefined; await runtime.stop(); }
}, 60000);

it('validates and publishes standalone module management actions', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const operations: string[] = [];
    const publisher = {
        initialize: async () => {}, tick: async () => true,
        refreshLayouts: async () => { operations.push('refresh'); },
        overviewData: () => ({ moduleManagerInfo: { variables: [{ name: 'inventoryHistory' }] } }),
    };
    const api = {
        loadStream: async () => ({ layouts: {} }),
        saveModule: async (_id: string, module: { id: string }) => { operations.push(`save:${module.id}`); },
        deleteModule: async (id: string) => { operations.push(`delete:${id}`); },
    };
    const runtime = new StandaloneStreamRuntime(async () => ({ createStandaloneStream: () => publisher } as any), api as any, {} as any, async () => {});
    await runtime.start();
    operations.length = 0;
    // ============================================================================
    // ACT
    // ============================================================================
    const invalid = runtime.command('save-module', { originalId: '', module: { id: 'inventoryHistory' } });
    // ============================================================================
    // ASSERT
    // ============================================================================
    try {
        await expect(invalid).rejects.toThrow('conflicts with a source variable');
        expect(operations).toEqual([]);
        expect(await runtime.command('save-module', { originalId: '', module: { id: 'custom' } })).toBe(true);
        expect(await runtime.command('delete-module', { id: 'custom' })).toBe(true);
        expect(operations).toEqual(['save:custom', 'refresh', 'delete:custom', 'refresh']);
    } finally { await runtime.stop(); }
});
