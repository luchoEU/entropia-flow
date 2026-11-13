import { afterEach, describe, expect, it } from 'bun:test';
import { clientBinaryVersion } from './const';

describe('resource update installation', () => {
    const originalNeutralino = (globalThis as any).Neutralino;
    const originalPath = (globalThis as any).NL_PATH;

    it('installs Windows updates without a prompt during unattended testing', async () => {
        // ARRANGE
        const { confirmUpdateForTesting } = await import('./updater');
        let prompts = 0;
        const prompt = async () => { prompts++; return 'NO'; };
        // ACT
        const windows = await confirmUpdateForTesting('Windows', prompt);
        const mac = await confirmUpdateForTesting('Darwin', prompt);
        // ASSERT
        expect(windows).toBe('YES');
        expect(mac).toBe('NO');
        expect(prompts).toBe(1);
    });

    it('records unattended update failures without blocking retries on a dialog', async () => {
        // ARRANGE
        const { reportUpdateFailureForTesting } = await import('./updater');
        const calls: string[] = [];
        const log = async () => { calls.push('log'); };
        const show = async () => { calls.push('show'); };
        // ACT
        await reportUpdateFailureForTesting('Windows', log, show);
        await reportUpdateFailureForTesting('Darwin', log, show);
        // ASSERT
        expect(calls).toEqual(['log', 'show']);
    });

    afterEach(() => {
        (globalThis as any).Neutralino = originalNeutralino;
        (globalThis as any).NL_PATH = originalPath;
    });

    it('checks for updates every 30 seconds in the packaged client', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { Updater } = await import('./updater');
        const originalSetInterval = globalThis.setInterval;
        const originalClearInterval = globalThis.clearInterval;
        let interval = 0;
        (globalThis as any).setInterval = (_callback: unknown, ms: number) => { interval = ms; return 123; };
        (globalThis as any).clearInterval = () => {};
        try {
            // ========================================================================
            // ACT
            // ========================================================================
            Updater.startPeriodicChecks();
            // ========================================================================
            // ASSERT
            // ========================================================================
            expect(interval).toBe(30_000);
        } finally {
            Updater.stopPeriodicChecks();
            globalThis.setInterval = originalSetInterval;
            globalThis.clearInterval = originalClearInterval;
        }
    });

    it('requires a full update when the login host binary version differs', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const manifest = { applicationId: 'test', version: 'test', resourcesURL: '', binaryVersion: '0.2.7', binaryURL: '' };
        (globalThis as any).Neutralino = {
            storage: { getData: async () => '{}' },
            updater: { checkForUpdates: async () => manifest },
        };
        const { Updater } = await import('./updater');

        // ============================================================================
        // ACT
        // ============================================================================
        const result = await Updater.checkForUpdates();

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(clientBinaryVersion).not.toBe(manifest.binaryVersion);
        expect(result).toEqual({ type: 'binary', manifest });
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

    it('reports a full-update startup failure without exiting or changing stored windows', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const writes: Array<[string, string]> = [];
        let stopped = false; let message = '';
        (globalThis as any).Neutralino = {
            storage: { getData: async () => '{"autoUpdateEnabled":false}', setData: async (key: string, value: string) => { writes.push([key, value]); } },
            window: { create: async () => {} },
            os: { getEnv: async () => { throw new Error('private path and secret'); }, showMessageBox: async (_title: string, text: string) => { message = text; return 'OK'; } },
        };
        const { Socket } = await import('./socket');
        const originalExit = Socket.exit;
        Socket.exit = async () => { stopped = true; };
        const { Updater } = await import('./updater');
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            await expect(Updater.downloadAndInstallBinaryUpdate({ applicationId: 'test', version: 'new', resourcesURL: '', binaryVersion: '2', binaryURL: 'http://example.test/update.zip' })).rejects.toThrow('could not be prepared');
        } finally { Socket.exit = originalExit; }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stopped).toBe(false);
        expect(writes.every(([key]) => key === 'updateProgress')).toBe(true);
        expect(message).toContain('current application remains available');
        expect(message).not.toContain('secret');
    });

    it('reports installer confirmation failure without shutting down the client', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const statuses: string[] = [];
        let stopped = false;
        let progressWindow: any;
        (globalThis as any).NL_PATH = 'C:/Entropia Client';
        (globalThis as any).Neutralino = {
            storage: { getData: async () => '{"autoUpdateEnabled":false}', setData: async (_key: string, value: string) => { statuses.push(JSON.parse(value).status); } },
            window: { create: async (_url: string, options: any) => { progressWindow = options; } },
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: 1 }), updateSpawnedProcess: async () => {}, showMessageBox: async () => 'OK' },
            filesystem: { writeFile: async () => {}, readFile: async (path: string) => { if (path.endsWith('.status')) return 'DONE'; throw new Error('read failed'); }, remove: async () => {} },
        };
        const { Socket } = await import('./socket');
        const originalExit = Socket.exit;
        Socket.exit = async () => { stopped = true; };
        const { Updater } = await import('./updater');
        // ============================================================================
        // ACT
        // ============================================================================
        try { await expect(Updater.downloadAndInstallBinaryUpdate({ applicationId: 'test', version: 'new', resourcesURL: '', binaryVersion: '2', binaryURL: 'http://example.test/update.zip' })).rejects.toThrow('Could not confirm installation'); }
        finally { Socket.exit = originalExit; }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(stopped).toBe(false);
        expect(statuses).toContain('Failed: Could not confirm installation');
        expect(progressWindow).toMatchObject({ height: 116, minHeight: 116, exitProcessOnClose: false });
    });

    it('signals the progress window to close only after the verified installer is ready', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const steps: string[] = [];
        let installerScript = '';
        let processes = 0;
        (globalThis as any).NL_PATH = 'C:/Entropia Client';
        (globalThis as any).Neutralino = {
            storage: {
                getData: async () => '{"autoUpdateEnabled":false}',
                setData: async (key: string, value: string) => { if (key === 'updateProgress') steps.push(JSON.parse(value).close ? 'close-progress' : 'progress'); },
            },
            window: { create: async () => { steps.push('open-progress'); } },
            os: { getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: ++processes }), updateSpawnedProcess: async () => {}, showMessageBox: async () => 'OK' },
            filesystem: {
                writeFile: async (path: string, contents: string) => { if (path.endsWith('install.ps1')) { installerScript = contents; steps.push('installer-script'); } },
                readFile: async (path: string) => path.endsWith('.status') ? 'DONE' : 'READY',
                remove: async () => {},
            },
            app: { exit: async () => { steps.push('exit'); } },
        };
        const { Socket } = await import('./socket');
        const originalExit = Socket.exit;
        Socket.exit = async () => { steps.push('stop-client'); };
        const { Updater } = await import('./updater');
        // ============================================================================
        // ACT
        // ============================================================================
        try {
            await Updater.downloadAndInstallBinaryUpdate({ applicationId: 'test', version: 'new', resourcesURL: '', binaryVersion: '2', binaryURL: 'http://example.test/update.zip' });
        } finally { Socket.exit = originalExit; }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(processes).toBe(2);
        expect(steps.indexOf('installer-script')).toBeLessThan(steps.indexOf('close-progress'));
        expect(steps.indexOf('close-progress')).toBeLessThan(steps.indexOf('stop-client'));
        expect(steps.indexOf('stop-client')).toBeLessThan(steps.indexOf('exit'));
        expect(installerScript).toContain("-WorkingDirectory $app");
        expect(installerScript).toContain("update-installer.log");
        expect(installerScript).toContain("Timed out waiting for client processes");
        expect(installerScript).toContain("$_.Path -eq $exe");
        expect(installerScript).toContain("Stopping unresponsive client process");
        expect(installerScript).toContain("Stop-Process -Id $client.Id -Force");
        expect(installerScript).toContain("[System.Windows.Forms.MessageBox]::Show");
        expect(installerScript).toContain("Installation complete");
    });
});
