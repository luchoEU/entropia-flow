import { describe, expect, it } from 'bun:test';
import { StandaloneBackend } from './standaloneBackend';
import { URL_MY_ITEMS_DATA } from '../../chrome-extension/src/common/const';

function setup() {
    let time = 0;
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
    const alarm = {
        listen: (_callback: () => Promise<boolean>) => {},
        start: async (_seconds: number) => {},
        end: async () => true,
        getTimeLeft: async () => undefined,
        isActive: async () => true,
    };
    const request: typeof fetch = async input => ({
        ok: true,
        status: 200,
        json: async () => input === URL_MY_ITEMS_DATA
            ? { items: [{ id: 1, name: 'Test Item', quantity: 1, value: 2.5, container: 'Storage' }] }
            : { statusCode: 200, accountBalance: 10 },
    }) as Response;
    return {
        advance: (seconds: number) => { time += seconds * 1000; },
        create: (avatarName: string) => new StandaloneBackend({
            avatarName, storage, request, alarm, now: () => time,
            onStatus: () => {}, onInventory: () => {},
        }),
    };
}

describe('standalone backend', () => {
    it('persists the shared reader output as avatar-specific inventory', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup();
        const first = f.create('First Full Avatar');
        await first.start(60);
        f.advance(60);

        // ============================================================================
        // ACT
        // ============================================================================
        await first.requestRefresh();
        await first.stop();
        const restored = await f.create('First Full Avatar').loadInventory();
        const another = await f.create('Second Full Avatar').loadInventory();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(restored).toHaveLength(1);
        expect(restored[0].itemlist?.map(item => item.n)).toEqual(['PED Card', 'Test Item']);
        expect(another[0].itemlist).toBeUndefined();
    });

    it('rejects a partial avatar name before creating an account store', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = setup();

        // ============================================================================
        // ACT
        // ============================================================================
        const create = () => f.create('OnlyFirst');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(create).toThrow('A full avatar name is required');
    });
});
