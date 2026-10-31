import { describe, expect, it } from 'bun:test';
import { StandaloneAccountWorker } from './standaloneAccountWorker';
import { URL_MY_ITEMS_DATA } from '../../chrome-extension/src/common/const';

function fixture() {
    let listener: (event: { id: number; action: string; data?: string }) => void = () => {};
    const writes: string[] = [];
    let terminated = false;
    const bridge = {
        subscribe: async (handler: typeof listener) => { listener = handler; return async () => {}; },
        spawn: async () => 7,
        write: async (_id: number, data: string) => { writes.push(data); },
        terminate: async (_id: number) => { terminated = true; },
    };
    return {
        bridge, writes,
        output: (data: string) => listener({ id: 7, action: 'stdOut', data }),
        isTerminated: () => terminated,
    };
}

describe('standalone account worker transport', () => {
    it('starts sign-in and returns the worker-verified avatar', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const worker = new StandaloneAccountWorker(f.bridge);
        await worker.start();

        // ============================================================================
        // ACT
        // ============================================================================
        const pending = worker.signIn();
        await Promise.resolve();
        const command = JSON.parse(f.writes[0]);
        f.output('{"id":"1","status":"connected","avatar":"Full Avatar Name"}\n');
        const status = await pending;
        await worker.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(command.action).toBe('login');
        expect(status).toEqual({ status: 'connected', avatar: 'Full Avatar Name' });
    });
    it('returns the verified avatar identity with connected status', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const worker = new StandaloneAccountWorker(f.bridge);
        await worker.start();

        // ============================================================================
        // ACT
        // ============================================================================
        const pending = worker.status();
        await Promise.resolve();
        f.output('{"id":"1","status":"connected","avatar":"Full Avatar Name"}\n');
        const status = await pending;
        await worker.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(status).toEqual({ status: 'connected', avatar: 'Full Avatar Name' });
    });
    it('handles fragmented private-pipe replies and creates a fetch response', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const worker = new StandaloneAccountWorker(f.bridge);
        await worker.start();

        // ============================================================================
        // ACT
        // ============================================================================
        const pending = worker.request(URL_MY_ITEMS_DATA, { method: 'POST' });
        await Promise.resolve();
        const command = JSON.parse(f.writes[0]);
        const reply = JSON.stringify({ id: command.id, httpCode: 200, body: '{"items":[]}' }) + '\n';
        f.output(reply.slice(0, 8));
        f.output(reply.slice(8));
        const response = await pending;
        await worker.stop();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(command).toEqual({ id: '1', action: 'request', operation: 'inventory' });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ items: [] });
        expect(f.isTerminated()).toBe(true);
    });

    it('rejects unapproved URLs without writing to the worker', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const worker = new StandaloneAccountWorker(f.bridge);
        await worker.start();

        // ============================================================================
        // ACT
        // ============================================================================
        const result = worker.request('https://example.com', { method: 'POST' });

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(result).rejects.toThrow('Unsupported account request');
        expect(f.writes).toHaveLength(0);
        await worker.stop();
    });

    it('rejects a cancelled request and ignores its later reply', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const f = fixture();
        const worker = new StandaloneAccountWorker(f.bridge);
        await worker.start();
        const controller = new AbortController();
        const pending = worker.request(URL_MY_ITEMS_DATA, { method: 'POST', signal: controller.signal });
        await Promise.resolve();

        // ============================================================================
        // ACT
        // ============================================================================
        controller.abort();
        f.output('{"id":"1","httpCode":200,"body":"{}"}\n');

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(pending).rejects.toHaveProperty('name', 'AbortError');
        await worker.stop();
    });
});
