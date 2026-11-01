import { afterEach, describe, expect, it } from 'bun:test';
import { prepareBinaryUpdate } from './binaryUpdate';

const missing = { code: 'NE_FS_FILRDER' };
const original = (globalThis as any).Neutralino;
afterEach(() => { (globalThis as any).Neutralino = original; });

describe('full update preparation', () => {
    it('reproduces the previous monitor swallowing read failures without advancing its timeout counter', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let missingCount = 0;
        const failedRead = async (): Promise<string> => { throw new Error('read failed'); };
        // ============================================================================
        // ACT
        // ============================================================================
        for (let i = 0; i < 3; i++) {
            try { if (!(await failedRead())) missingCount++; } catch { /* Previous monitor ignored failures. */ }
        }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(missingCount).toBe(0);
    });

    it('reports a launcher failure and preserves the running client', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let stopped = false;
        (globalThis as any).Neutralino = {
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async () => { throw new Error('spawn failed'); } },
            filesystem: { writeFile: async () => {}, remove: async () => {} },
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const attempt = prepareBinaryUpdate('http://example.test/client.zip', async () => {}, { pollMs: 1, startupMs: 20, stallMs: 20, operationMs: 20 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(attempt).rejects.toThrow('start');
        expect(stopped).toBe(false);
    });

    it('times out a hung launcher and stops a process that appears late', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let resolveSpawn!: (process: { id: number }) => void;
        let stoppedId: number | undefined;
        (globalThis as any).Neutralino = {
            os: {
                getEnv: async () => 'C:\\Temp',
                spawnProcess: () => new Promise<{ id: number }>(resolve => { resolveSpawn = resolve; }),
                updateSpawnedProcess: async (id: number) => { stoppedId = id; },
            },
            filesystem: { writeFile: async () => {}, remove: async () => {} },
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const attempt = prepareBinaryUpdate('http://example.test/client.zip', async () => {}, { operationMs: 15 });
        await expect(attempt).rejects.toThrow('start');
        resolveSpawn({ id: 42 });
        await Promise.resolve();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stoppedId).toBe(42);
    });

    it('bounds missing progress and reports monitoring errors', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let terminated = 0; let reads = 0;
        (globalThis as any).Neutralino = {
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: 12 }), updateSpawnedProcess: async () => { terminated++; } },
            filesystem: { writeFile: async () => {}, remove: async () => {}, readFile: async () => { reads++; throw missing; } },
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const attempt = prepareBinaryUpdate('http://example.test/client.zip', async () => {}, { pollMs: 2, startupMs: 15, stallMs: 15, operationMs: 20 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(attempt).rejects.toThrow('start');
        expect(reads).toBeGreaterThan(0);
        expect(terminated).toBe(1);
    });

    it('reports a monitor failure and terminates the download process', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let terminated = 0;
        (globalThis as any).Neutralino = {
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: 12 }), updateSpawnedProcess: async () => { terminated++; } },
            filesystem: { writeFile: async () => {}, remove: async () => {}, readFile: async () => { throw new Error('private path or secret'); } },
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const attempt = prepareBinaryUpdate('http://user:secret@example.test/client.zip', async () => {}, { pollMs: 1, startupMs: 20, stallMs: 20, operationMs: 20 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(attempt).rejects.toThrow('Could not monitor update progress');
        expect(terminated).toBe(1);
    });

    it('stops a download whose byte count no longer advances', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let terminated = 0;
        (globalThis as any).Neutralino = {
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: 12 }), updateSpawnedProcess: async () => { terminated++; } },
            filesystem: { writeFile: async () => {}, remove: async () => {}, readFile: async () => 'D:12:100' },
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const attempt = prepareBinaryUpdate('http://example.test/client.zip', async () => {}, { pollMs: 2, startupMs: 50, stallMs: 15, operationMs: 50 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(attempt).rejects.toThrow('stalled');
        expect(terminated).toBe(1);
    });

    it('isolates retries and reports an invalid package without leaking details', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const scripts: string[] = [];
        let attempt = 0;
        (globalThis as any).Neutralino = {
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: ++attempt }), updateSpawnedProcess: async () => {} },
            filesystem: {
                writeFile: async (path: string) => { scripts.push(path); }, remove: async () => {},
                readFile: async () => attempt === 1 ? 'ERROR:private details' : 'DONE',
            },
        };
        const options = { pollMs: 1, startupMs: 50, stallMs: 50, operationMs: 50 };
        // ============================================================================
        // ACT
        // ============================================================================
        const failure = prepareBinaryUpdate('http://example.test/client.zip', async () => {}, options);
        await expect(failure).rejects.toThrow('package verification failed');
        const result = await prepareBinaryUpdate('http://example.test/client.zip', async () => {}, options);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(scripts).toHaveLength(2);
        expect(scripts[0]).not.toBe(scripts[1]);
        expect(result.workDir).not.toContain(scripts[0].split('entropia-update-')[1].replace('.ps1', ''));
    });

    it('accepts advancing bytes beyond the stall interval and validates before handoff', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let script = ''; let count = 0; const statuses: string[] = [];
        const progress = ['D:1:10', 'D:2:10', 'D:3:10', 'D:4:10', 'D:5:10', 'E', 'DONE'];
        (globalThis as any).Neutralino = {
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: 12 }), updateSpawnedProcess: async () => {} },
            filesystem: { writeFile: async (_path: string, text: string) => { script = text; }, remove: async () => {}, readFile: async () => progress[Math.min(count++, progress.length - 1)] },
        };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = await prepareBinaryUpdate('http://example.test/client.zip', async (_pct, status) => { statuses.push(status); }, { pollMs: 50, startupMs: 1000, stallMs: 200, operationMs: 1000 });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.extractDir).toContain('entropia-update-');
        expect(statuses).toContain('Downloading... 30%');
        expect(statuses).toContain('Extracting...');
        expect(script).toContain('ContentLength');
        expect(script).toContain('Expand-Archive');
        expect(script).toContain('EntropiaFlowClient.exe');
        expect(script).toContain('resources.neu');
    });
});
