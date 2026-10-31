import { describe, expect, it } from 'bun:test';
import { StandaloneStreamRuntime } from './standaloneStreamRuntime';
import { StandaloneStreamStorage } from './standaloneStreamStorage';
import { StandaloneStorage } from './standaloneStorage';
import { createStandaloneStream } from '../../chrome-extension/src/stream/standaloneStream';

describe('standalone stream runtime', () => {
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
        );

        // ============================================================================
        // ACT
        // ============================================================================
        await runtime.start();
        await runtime.command('used-layouts', ['entropiaflow.default']);
        await runtime.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(sent.some(delta => delta.layouts?.['entropiaflow.default'])).toBe(true);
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
        const runtime = new StandaloneStreamRuntime(load, {} as any, {} as any, async delta => { published.push(delta); });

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
