import { describe, expect, it } from 'bun:test';
import { StandaloneAccountController } from './standaloneAccountController';

function fixture() {
    const states: any[] = [];
    const streams: any[] = [];
    const settings = new Map<string, unknown>();
    const area = {
        get: async (key: string) => settings.get(key),
        set: async (key: string, value: unknown) => { settings.set(key, value); },
    };
    return { states, streams, settings, area };
}

describe('standalone account controller', () => {
    it('clears the active avatar before replacing the stream on sign-out', async () => {
        // ARRANGE
        const f = fixture();
        const observed: string[] = [];
        const worker = { start: async () => {}, stop: async () => {}, signIn: async () => ({ status: 'connected' as const, avatar: 'Full Avatar' }), request: fetch };
        const backend = { loadInventory: async () => [], getInventoryManager: () => ({}), start: async () => {}, stop: async () => {}, setInterval: async () => {}, requestRefresh: async () => {} };
        const controller = new StandaloneAccountController({ settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend,
            setStream: async avatar => { observed.push(`stream:${avatar ?? 'none'}`); },
            onState: state => { observed.push(`state:${state.status}:${state.avatar ?? 'none'}`); },
        });
        await controller.initialize();
        await controller.signIn();
        observed.length = 0;
        // ACT
        await controller.signOut();
        // ASSERT
        expect(observed.indexOf('state:signed-out:none')).toBeLessThan(observed.indexOf('stream:none'));
    });

    it('clears account state while sign-out waits for a slow backend to stop', async () => {
        // ARRANGE
        const f = fixture();
        let release!: () => void;
        const stopped = new Promise<void>(resolve => { release = resolve; });
        const worker = { start: async () => {}, stop: async () => {}, signIn: async () => ({ status: 'connected' as const, avatar: 'Full Avatar' }), request: fetch };
        const backend = { loadInventory: async () => [], getInventoryManager: () => ({}), start: async () => {}, stop: async () => stopped, setInterval: async () => {}, requestRefresh: async () => {} };
        const controller = new StandaloneAccountController({ settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend,
            setStream: async () => {}, onState: state => f.states.push(state) });
        await controller.initialize();
        await controller.signIn();
        // ACT
        const signingOut = controller.signOut();
        const during = f.states.at(-1);
        release();
        await signingOut;
        // ASSERT
        expect(during.status).toBe('signed-out');
        expect(during.avatar).toBeUndefined();
        expect(during.nextRefreshAt).toBeUndefined();
    });
    it('starts the backend only after a verified login and selects its inventory manager', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const manager = {};
        const viewSettings = {};
        let started = 0;
        let stopped = 0;
        const worker = { start: async () => {}, stop: async () => { stopped++; }, signIn: async () => ({ status: 'connected' as const, avatar: 'Full Avatar Name' }), request: fetch };
        const backend = {
            loadInventory: async () => [], getInventoryManager: () => manager, getViewSettings: () => viewSettings,
            start: async (seconds: number) => { started = seconds; }, stop: async () => {},
            setInterval: async () => {}, requestRefresh: async () => {},
        };
        const controller = new StandaloneAccountController({
            settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend,
            setStream: async (avatar, value, settings) => { f.streams.push([avatar, value, settings]); },
            onState: state => f.states.push(state),
        });
        await controller.initialize();

        // ============================================================================
        // ACT
        // ============================================================================
        await controller.signIn();
        await controller.signOut();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(started).toBe(60);
        expect(f.streams).toEqual([['Full Avatar Name', manager, viewSettings], [undefined, undefined, undefined]]);
        expect(f.states.some(state => state.avatar === 'Full Avatar Name')).toBe(true);
        expect(f.states.at(-1).status).toBe('signed-out');
        expect(stopped).toBe(1);
    });

    it('starts inventory monitoring without waiting for slow stream initialization', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        let release!: () => void; let streamStarted!: () => void; let refreshStarted = false;
        const blockedStream = new Promise<void>(resolve => { release = resolve; });
        const started = new Promise<void>(resolve => { streamStarted = resolve; });
        const worker = { start: async () => {}, stop: async () => {}, signIn: async () => ({ status: 'connected' as const, avatar: 'Full Avatar Name' }), request: fetch };
        const backend = { loadInventory: async () => [], getInventoryManager: () => ({}),
            start: async () => { refreshStarted = true; }, stop: async () => {}, setInterval: async () => {}, requestRefresh: async () => {} };
        const controller = new StandaloneAccountController({ settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend,
            setStream: async () => { streamStarted(); await blockedStream; }, onState: state => f.states.push(state) });
        await controller.initialize();

        // ============================================================================
        // ACT
        // ============================================================================
        const signingIn = controller.signIn();
        await started;
        const beganWhileStreamBlocked = refreshStarted;
        release(); await signingIn;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(beganWhileStreamBlocked).toBe(true);
    });

    it('ignores a verified result arriving after sign-out', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        let finish!: (value: { status: 'connected'; avatar: string }) => void;
        let markStarted!: () => void;
        const started = new Promise<void>(resolve => { markStarted = resolve; });
        let created = false;
        const worker = {
            start: async () => {}, stop: async () => {}, request: fetch,
            signIn: () => new Promise<{ status: 'connected'; avatar: string }>(resolve => { finish = resolve; markStarted(); }),
        };
        const controller = new StandaloneAccountController({
            settings: f.area as any, makeWorker: () => worker,
            makeBackend: () => { created = true; throw new Error('Unexpected backend'); },
            setStream: async (avatar, value) => { f.streams.push([avatar, value]); },
            onState: state => f.states.push(state),
        });
        await controller.initialize();
        const signingIn = controller.signIn();
        await started;

        // ============================================================================
        // ACT
        // ============================================================================
        await controller.signOut();
        finish({ status: 'connected', avatar: 'Full Avatar Name' });
        await signingIn;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(created).toBe(false);
        expect(f.states.at(-1).status).toBe('signed-out');
    });

    it('returns to signed-out stream if account activation fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        let stopped = false;
        const worker = { start: async () => {}, stop: async () => { stopped = true; }, signIn: async () => ({ status: 'connected' as const, avatar: 'Full Avatar Name' }), request: fetch };
        const backend = {
            loadInventory: async () => [], getInventoryManager: () => ({}),
            start: async () => { throw new Error('start failed'); }, stop: async () => {},
            setInterval: async () => {}, requestRefresh: async () => {},
        };
        const controller = new StandaloneAccountController({
            settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend,
            setStream: async (avatar, value) => { f.streams.push([avatar, value]); },
            onState: state => f.states.push(state),
        });
        await controller.initialize();

        // ============================================================================
        // ACT
        // ============================================================================
        await controller.signIn();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stopped).toBe(true);
        expect(f.streams.at(-1)).toEqual([undefined, undefined]);
        expect(f.states.at(-1).status).toBe('signed-out');
    });
});
