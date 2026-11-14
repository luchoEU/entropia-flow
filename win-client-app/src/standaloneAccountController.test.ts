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
    it('restores the latest inventory date without exposing owned inventory history', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture(); f.settings.set('lastAvatar', 'Test Avatar');
        let exposed = false;
        const worker = { start: async () => {}, stop: async () => {}, request: fetch, signIn: async () => ({ status: 'signed-out' as const }) };
        const backend = { loadInventory: async () => { exposed = true; return []; }, loadLatestInventoryDate: async () => 123,
            getInventoryManager: () => ({}), start: async () => {}, stop: async () => {}, setInterval: async () => {}, requestRefresh: async () => {} };
        const controller = new StandaloneAccountController({ settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend,
            setStream: async avatar => { f.streams.push(avatar); }, onState: state => f.states.push(state) });
        // ============================================================================
        // ACT
        // ============================================================================
        await controller.initialize();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(exposed).toBe(false);
        expect(f.states.at(-1)).toMatchObject({ avatar: 'Test Avatar', lastUpdated: 123 });
        expect(f.streams).toEqual(['Test Avatar']);
    });
    it('retains the last successful avatar after a cancelled sign-in and restores a later avatar', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        let result: string | undefined = 'First Avatar';
        const worker = { start: async () => {}, stop: async () => {}, request: fetch, signIn: async () => result
            ? { status: 'connected' as const, avatar: result } : { status: 'signed-out' as const } };
        const backend = { loadInventory: async () => [], getInventoryManager: () => ({}), start: async () => {}, stop: async () => {}, setInterval: async () => {}, requestRefresh: async () => {} };
        const create = () => new StandaloneAccountController({ settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend,
            setStream: async avatar => { f.streams.push(avatar); }, onState: state => f.states.push(state) });
        const controller = create();
        await controller.initialize();
        await controller.signIn();
        result = undefined;

        // ============================================================================
        // ACT
        // ============================================================================
        await controller.signIn();
        const afterCancellation = f.states.at(-1);
        result = 'Second Avatar';
        await controller.signIn();
        await controller.signOut();
        await create().initialize();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(afterCancellation).toMatchObject({ status: 'signed-out', avatar: 'First Avatar' });
        expect(f.settings.get('lastAvatar')).toBe('Second Avatar');
        expect(f.states.at(-1)).toMatchObject({ status: 'signed-out', avatar: 'Second Avatar' });
        expect(f.streams.at(-1)).toBe('Second Avatar');
    });
    it('restores the last verified avatar and its local data after restart without starting monitoring', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const manager = {};
        let starts = 0;
        const worker = { start: async () => {}, stop: async () => {}, signIn: async () => ({ status: 'connected' as const, avatar: 'Full Avatar Name' }), request: fetch };
        const backend = { loadInventory: async () => [], getInventoryManager: () => manager, start: async () => { starts++; }, stop: async () => {}, setInterval: async () => {}, requestRefresh: async () => {} };
        const create = () => new StandaloneAccountController({ settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend,
            setStream: async (avatar, value) => { f.streams.push([avatar, value]); }, onState: state => f.states.push(state) });
        const first = create();
        await first.initialize();
        await first.signIn();
        await first.stop();
        f.streams.length = 0;
        starts = 0;

        // ============================================================================
        // ACT
        // ============================================================================
        await create().initialize();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(f.streams).toEqual([['Full Avatar Name', manager]]);
        expect(f.states.at(-1)).toMatchObject({ status: 'signed-out', avatar: 'Full Avatar Name' });
        expect(starts).toBe(0);
    });
    it('retains the saved avatar and stream on sign-out', async () => {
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
        expect(observed).toEqual(['state:signed-out:Full Avatar']);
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
        expect(during.avatar).toBe('Full Avatar');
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
        expect(f.streams).toEqual([['Full Avatar Name', manager, viewSettings]]);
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
        expect(f.streams.at(-1)?.[0]).toBe('Full Avatar Name');
        expect(f.states.at(-1).status).toBe('signed-out');
    });
});

describe('persisted account session', () => {
    it('restores a verified account on startup and removes it on sign-out', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        let saved = true;
        let starts = 0;
        const worker = {
            start: async () => {}, stop: async () => {}, request: fetch,
            status: async () => saved ? { status: 'connected' as const, avatar: 'Full Avatar' } : { status: 'signed-out' as const },
            signIn: async () => ({ status: 'connected' as const, avatar: 'Full Avatar' }),
            signOut: async () => { saved = false; },
        };
        const backend = { loadInventory: async () => [], getInventoryManager: () => ({}), start: async () => { starts++; }, stop: async () => {}, setInterval: async () => {}, requestRefresh: async () => {} };
        const create = () => new StandaloneAccountController({ settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend, setStream: async () => {}, onState: state => f.states.push(state) });
        const controller = create();

        // ============================================================================
        // ACT
        // ============================================================================
        await controller.initialize();
        const connected = f.states.at(-1);
        await controller.signOut();
        await create().initialize();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(connected).toMatchObject({ status: 'waiting', avatar: 'Full Avatar' });
        expect(starts).toBe(1);
        expect(saved).toBe(false);
        expect(f.states.at(-1).status).toBe('signed-out');
    });
});

it('reports a failure to delete the saved session', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const f = fixture();
    const worker = { start: async () => {}, stop: async () => {}, request: fetch,
        status: async () => ({ status: 'signed-out' as const }),
        signIn: async () => ({ status: 'connected' as const, avatar: 'Full Avatar' }),
        signOut: async () => { throw new Error('denied'); } };
    const backend = { loadInventory: async () => [], getInventoryManager: () => ({}), start: async () => {}, stop: async () => {}, setInterval: async () => {}, requestRefresh: async () => {} };
    const controller = new StandaloneAccountController({ settings: f.area as any, makeWorker: () => worker, makeBackend: () => backend, setStream: async () => {}, onState: state => f.states.push(state) });
    await controller.initialize();
    // ============================================================================
    // ACT
    // ============================================================================
    await controller.signOut();
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(f.states.at(-1)).toMatchObject({ status: 'sign-out-failed', message: 'The saved sign-in could not be removed. Please retry sign-out.' });
});
