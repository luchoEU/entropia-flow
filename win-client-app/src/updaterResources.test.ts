import { afterEach, describe, expect, it } from 'bun:test';

describe('resource update installation', () => {
    const originalNeutralino = (globalThis as any).Neutralino;

    afterEach(() => {
        (globalThis as any).Neutralino = originalNeutralino;
    });

    it('keeps the running application and stored state intact when installation fails', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const writes: string[] = [];
        let stopped = false;
        (globalThis as any).Neutralino = {
            storage: {
                getData: async () => '{"autoUpdateEnabled":false}',
                getKeys: async () => ['window-1'],
                setData: async (key: string) => { writes.push(key); },
            },
            os: { getEnv: async () => { throw new Error('download failed'); }, showMessageBox: async () => 'OK' },
        };
        const { Socket } = await import('./socket');
        const originalExit = Socket.exit;
        Socket.exit = async () => { stopped = true; };
        const { Updater } = await import('./updater');
        writes.length = 0;

        // ============================================================================
        // ACT
        // ============================================================================
        try {
            await expect(Updater.installResourcesUpdate({ applicationId: 'test', version: 'new', resourcesURL: 'http://example.test/resources.neu', binaryVersion: '1', binaryURL: '' })).rejects.toThrow('download failed');
        } finally {
            Socket.exit = originalExit;
        }

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stopped).toBe(false);
        expect(writes).toEqual([]);
    });
});
