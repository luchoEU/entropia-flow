import { afterEach, describe, expect, it } from 'bun:test';
import { clientBinaryVersion } from './const';

describe('resource update installation', () => {
    const originalNeutralino = (globalThis as any).Neutralino;
    const originalPath = (globalThis as any).NL_PATH;
    const x64Relay = () => { const data = new ArrayBuffer(128); const bytes = new DataView(data); bytes.setUint16(0, 0x5a4d, true); bytes.setUint32(0x3c, 64, true); bytes.setUint32(64, 0x4550, true); bytes.setUint16(68, 0x8664, true); return data; };
    const x64Machine = async () => ({ exitCode: 0, stdOut: 'x64' });

    it('rejects a relay that cannot run on the native machine', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { verifyWindowsRelay } = await import('./updater');
        const pe = (machine: number) => { const data = new ArrayBuffer(128); const bytes = new DataView(data); bytes.setUint16(0, 0x5a4d, true); bytes.setUint32(0x3c, 64, true); bytes.setUint32(64, 0x4550, true); bytes.setUint16(68, machine, true); return data; };
        const x64 = pe(0x8664); const arm64 = pe(0xaa64);
        // ============================================================================
        // ACT
        // ============================================================================
        const checks = [() => verifyWindowsRelay(x64, 'x64'), () => verifyWindowsRelay(x64, 'arm64'), () => verifyWindowsRelay(arm64, 'arm64'), () => verifyWindowsRelay(arm64, 'x64'), () => verifyWindowsRelay(new ArrayBuffer(3), 'x64')];
        // ============================================================================
        // ASSERT
        // ============================================================================
        for (const check of checks.slice(0, 3)) expect(check).not.toThrow();
        for (const check of checks.slice(3)) expect(check).toThrow();
    });

    it('selects architecture-specific packages and preserves legacy manifests', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { selectBinaryUrl } = await import('./updater');
        const legacy = { applicationId: 'test', version: '1', resourcesURL: 'resources', binaryVersion: '1', binaryURL: 'legacy' };
        const current = { ...legacy, binaryURLs: { x64: 'x64', arm64: 'arm64' } };
        // ============================================================================
        // ACT
        // ============================================================================
        const x64 = selectBinaryUrl(current, 'X64\n');
        const arm64 = selectBinaryUrl(current, 'Arm64');
        const old = selectBinaryUrl(legacy, 'unknown');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(x64).toBe('x64');
        expect(arm64).toBe('arm64');
        expect(old).toBe('legacy');
        expect(() => selectBinaryUrl(current, 'x86')).toThrow('Unsupported Windows architecture');
        expect(() => selectBinaryUrl({ ...current, binaryURLs: { x64: 'x64' } }, 'arm64')).toThrow('No update package');
    });

    it('detects the native machine for an emulated client', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { binaryUpdateUrl } = await import('./updater');
        const manifest = { applicationId: 'test', version: '1', resourcesURL: 'resources', binaryVersion: '1', binaryURL: 'legacy', binaryURLs: { x64: 'x64', arm64: 'arm64' } };
        let command = '';
        (globalThis as any).Neutralino = { os: { execCommand: async (value: string) => { command = value; return { exitCode: 0, stdOut: 'arm64\r\n' }; } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const url = await binaryUpdateUrl(manifest);
        const script = atob(command.split(' ').at(-1)!).replace(/\0/g, '');
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(url).toBe('arm64');
        expect(script).toContain('IsWow64Process2');
        expect(script).toContain('43620');
        (globalThis as any).Neutralino.os.execCommand = async () => ({ exitCode: 1, stdOut: '' });
        await expect(binaryUpdateUrl(manifest)).rejects.toThrow('Unsupported Windows architecture');
    });

    for (const [kind, binaryVersion] of [['resource', clientBinaryVersion], ['full', 'other']]) {
        it(`asks before a ${kind} update on Windows and remembers a refusal`, async () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const stored: Record<string, string> = {};
            let prompts = 0;
            (globalThis as any).NL_OS = 'Windows';
            (globalThis as any).Neutralino = {
                storage: { getData: async (key: string) => stored[key] ?? '{}', setData: async (key: string, value: string) => { stored[key] = value; } },
                updater: { checkForUpdates: async () => ({ applicationId: 'test', version: 'new', resourcesURL: '', binaryVersion, binaryURL: '' }) },
                os: { showMessageBox: async () => { prompts++; return 'NO'; } },
            };
            const { Updater } = await import('./updater');
            // ============================================================================
            // ACT
            // ============================================================================
            try {
                await Updater.checkAndNotify();
                await Updater.checkAndNotify();
            } finally { delete (globalThis as any).NL_OS; }
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(prompts).toBe(1);
            expect(stored.clientSettings).toContain('"version":"new"');
        });
    }

    it('treats a packaged client with a native server port as a release client', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const script = `
            globalThis.NL_PORT = 51234;
            let url = '';
            globalThis.Neutralino = { storage: { getData: async () => '{}' }, updater: { checkForUpdates: async value => { url = value; throw new Error('offline'); } } };
            console.warn = console.error = () => {};
            const { Updater } = await import('./src/updater');
            await Updater.checkForUpdates();
            process.stdout.write(url);
            process.exit(0);
        `;
        // ============================================================================
        // ACT
        // ============================================================================
        const run = Bun.spawnSync([process.execPath, '-e', script], { cwd: `${import.meta.dir}/..` });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(run.stdout.toString()).toBe('https://raw.githubusercontent.com/luchoEU/entropia-flow/main/win-client-app/release-manifest.json');
    });

    afterEach(() => {
        (globalThis as any).Neutralino = originalNeutralino;
        (globalThis as any).NL_PATH = originalPath;
    });

    it('checks for updates every 15 minutes in the release client', async () => {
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
            expect(interval).toBe(15 * 60_000);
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
            os: { execCommand: x64Machine, getEnv: async () => { throw new Error('private path and secret'); }, showMessageBox: async (_title: string, text: string) => { message = text; return 'OK'; } },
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
            os: { execCommand: x64Machine, getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: 1 }), updateSpawnedProcess: async () => {}, showMessageBox: async () => 'OK' },
            filesystem: { writeFile: async () => {}, readBinaryFile: async () => x64Relay(), readFile: async (path: string) => { if (path.endsWith('.status')) return 'DONE'; throw new Error('read failed'); }, remove: async () => {} },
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

    it('keeps the current installation when a legacy URL delivers an ARM relay to x64', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const arm = x64Relay(); new DataView(arm).setUint16(68, 0xaa64, true);
        let processes = 0; let stopped = false; const removed: string[] = [];
        (globalThis as any).NL_PATH = 'C:/Entropia Client';
        (globalThis as any).Neutralino = {
            storage: { getData: async () => '{"autoUpdateEnabled":false}', setData: async () => {} },
            window: { create: async () => {} },
            os: { execCommand: x64Machine, getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: ++processes }), updateSpawnedProcess: async () => {}, showMessageBox: async () => 'OK' },
            filesystem: { writeFile: async () => {}, readFile: async () => 'DONE', readBinaryFile: async () => arm, remove: async (path: string) => { removed.push(path); } },
        };
        const { Socket } = await import('./socket'); const originalExit = Socket.exit;
        Socket.exit = async () => { stopped = true; };
        const { Updater } = await import('./updater');
        // ============================================================================
        // ACT
        // ============================================================================
        let failure: Promise<void>;
        try { failure = Updater.downloadAndInstallBinaryUpdate({ applicationId: 'test', version: 'new', resourcesURL: '', binaryVersion: '2', binaryURL: 'http://example.test/legacy.zip' }); await expect(failure).rejects.toThrow('incompatible'); }
        finally { Socket.exit = originalExit; }
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(processes).toBe(1);
        expect(stopped).toBe(false);
        expect(removed.some(path => /entropia-update-[^\\]+$/.test(path))).toBe(true);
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
            os: { execCommand: x64Machine, getEnv: async () => 'C:\\Temp', spawnProcess: async () => ({ id: ++processes }), updateSpawnedProcess: async () => {}, showMessageBox: async () => 'OK' },
            filesystem: {
                writeFile: async (path: string, contents: string) => { if (path.endsWith('install.ps1')) { installerScript = contents; steps.push('installer-script'); } },
                readBinaryFile: async () => x64Relay(),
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
