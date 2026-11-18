import { describe, expect, it } from 'bun:test';
import { MacRelayPlatform, WindowsRelayPlatform, createOverlayTitleUpdater, openMacEditorWindow, openOverlayWindow, closeEditorWindow, type ProcessAPI } from './clientPlatform';
import { openGameWindow, openLayoutDiffWindow, openLayoutEditorWindow, openSettingsWindow } from './windows';

describe('client platform adapters', () => {
    it('rejects an expired Definition request before reading settings or opening a window', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = (globalThis as any).Neutralino;
        let reads = 0;
        (globalThis as any).Neutralino = { storage: { getData: async () => { reads++; throw new Error('unexpected read'); } } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const result = openLayoutEditorWindow('target', '11111111-1111-4111-8111-111111111111', undefined, undefined, {}, Date.now() - 16000);
            // ============================================================================
            // ASSERT
            // ============================================================================
            await expect(result).rejects.toThrow('Definition request expired');
            expect(reads).toBe(0);
        } finally { (globalThis as any).Neutralino = previous; }
    });
    it('opens requested Mac overlays without allocating hidden Definition windows', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = { os: (globalThis as any).NL_OS, path: (globalThis as any).NL_PATH, api: (globalThis as any).Neutralino };
        const commands: string[] = [];
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).NL_PATH = '/tmp/flow';
        (globalThis as any).Neutralino = {
            storage: { getData: async () => JSON.stringify({ operatingMode: 'standalone', definitionLayoutId: 'definition' }) },
            os: { spawnProcess: async (command: string) => { commands.push(command); } },
            debug: { log: async () => {} },
            window: { create: async () => { throw new Error('Mac overlays use the native launcher'); } },
        };
        const saved = { layoutId: 'normal', minimized: false, time: Date.now(), x: 100, y: 100, width: 400, height: 250 };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await openGameWindow(undefined, undefined, saved);
            await openLayoutDiffWindow({ ...saved, layoutId: 'entropiaflow.layout-diff' });
            await openLayoutEditorWindow('target', '11111111-1111-4111-8111-111111111111', undefined, undefined, { definition: { purpose: 'layout-definition' } }, Date.now());

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(commands).toHaveLength(3);
            for (const command of commands) {
                expect(command).toContain('streamView.html?launch=');
                expect(command).toContain('"hidden":false');
                expect(command).not.toContain('prepared=1');
            }
        } finally {
            (globalThis as any).NL_OS = previous.os;
            (globalThis as any).NL_PATH = previous.path;
            (globalThis as any).Neutralino = previous.api;
        }
    });
    it('opens Mac Settings with the native close handler and can open it again', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const previous = { os: (globalThis as any).NL_OS, path: (globalThis as any).NL_PATH, api: (globalThis as any).Neutralino };
        const commands: string[] = [];
        let nativeCalls = 0;
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).NL_PATH = '/tmp/flow';
        (globalThis as any).Neutralino = { storage: { getData: async () => { throw new Error('missing'); } }, os: { spawnProcess: async (command: string) => { commands.push(command); } }, window: { create: async () => { nativeCalls++; } } };
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            await openSettingsWindow();
            await openSettingsWindow();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(nativeCalls).toBe(0);
            expect(commands).toHaveLength(2);
            expect(commands[0]).toContain('launch-editor');
            expect(commands[0]).toContain('/settings.html');
            expect(commands[0]).toContain('"exitProcessOnClose":false');
        } finally {
            (globalThis as any).NL_OS = previous.os;
            (globalThis as any).NL_PATH = previous.path;
            (globalThis as any).Neutralino = previous.api;
        }
    });
    it('updates each Mac overlay title as its layout changes and leaves Windows unchanged', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const titles: string[] = [];
        const setTitle = async (title: string) => { titles.push(title); };
        const first = createOverlayTitleUpdater('Darwin', setTitle);
        const restored = createOverlayTitleUpdater('Darwin', setTitle);
        const windows = createOverlayTitleUpdater('Windows', setTitle);

        // ============================================================================
        // ACT
        // ============================================================================
        await first(undefined);
        await first('Hunting');
        await first('Hunting');
        await restored('Hunting');
        await first('Inventory');
        await first('Renamed inventory');
        await windows('Inventory');

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(titles).toEqual(['Entropia Flow Client', 'Hunting', 'Hunting', 'Inventory', 'Renamed inventory']);
    });

    it('preserves an overlay launch identity on both desktop platforms', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const urls: string[] = [];
        const capture = async (url: string) => { urls.push(url); };
        const url = '/streamView.html?launch=abc';

        // ============================================================================
        // ACT
        // ============================================================================
        await openOverlayWindow('Darwin', {} as any, capture, capture, url);
        await openOverlayWindow('Windows', {} as any, capture, capture, url);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(urls).toEqual([url, url]);
    });
    it('routes Mac overlays to independent app bundles and keeps the Windows launcher', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const calls: string[] = [];
        const options = { title: 'Entropia Flow Client' } as any;
        const mac = async (url: string) => { calls.push(`mac:${url}`); };
        const native = async (url: string) => { calls.push(`native:${url}`); };
        // ============================================================================
        // ACT
        // ============================================================================
        await openOverlayWindow('Darwin', options, mac, native);
        await openOverlayWindow('Windows', options, mac, native);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(calls).toEqual(['mac:/streamView.html', 'native:/streamView.html']);
    });
    it('keeps the Mac process alive for native close cleanup', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const observed: any[] = [];
        const capture = async (_url: string, options: any) => { observed.push(options); };
        const options = { exitProcessOnClose: true } as any;
        // ============================================================================
        // ACT
        // ============================================================================
        await openOverlayWindow('Darwin', options, capture, capture);
        await openOverlayWindow('Windows', options, capture, capture);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(observed[0].exitProcessOnClose).toBe(false);
        expect(observed[1].exitProcessOnClose).toBe(true);
        expect(options.exitProcessOnClose).toBe(true);
    });
    it('finishes editor cleanup before terminating only its Mac process', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];
        let release!: () => void;
        const pending = new Promise<void>(resolve => { release = resolve; });
        const cleanup = async () => { events.push('cleanup'); await pending; };
        const terminate = async (command: string) => { events.push(command); };

        // ============================================================================
        // ACT
        // ============================================================================
        const close = closeEditorWindow('Darwin', 12345, cleanup, terminate, async () => { events.push('exit'); });
        expect(events).toEqual(['cleanup']);
        release(); await close;

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['cleanup', '/bin/kill -USR1 -- 12345']);
    });

    it('uses the existing native exit path for Windows editor windows', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const events: string[] = [];

        // ============================================================================
        // ACT
        // ============================================================================
        await closeEditorWindow('Windows', 12345, async () => { events.push('cleanup'); }, async () => { events.push('terminate'); }, async () => { events.push('exit'); });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(events).toEqual(['cleanup', 'exit']);
    });

    it('rejects an invalid Mac editor PID without running a termination command', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let terminated = false;

        // ============================================================================
        // ACT
        // ============================================================================
        const close = closeEditorWindow('Darwin', 0, async () => {}, async () => { terminated = true; }, async () => {});

        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(close).rejects.toThrow('Invalid editor process ID');
        expect(terminated).toBe(false);
    });
    it('launches a Mac editor using the shared development directory and safely quoted arguments', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const oldNeutralino = (globalThis as any).Neutralino;
        const oldPath = (globalThis as any).NL_PATH;
        let command = '';
        (globalThis as any).NL_PATH = "/tmp/User's Client";
        (globalThis as any).Neutralino = { os: { spawnProcess: async (value: string) => { command = value; return { id: 1 }; } } };

        // ============================================================================
        // ACT
        // ============================================================================
        try {
            await openMacEditorWindow('/layoutEditor.html?id=test', { title: 'Layout overview' } as any);

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(command).toContain("'/tmp/User'\\''s Client/launch-editor'");
            expect(command).toContain("'/layoutEditor.html?id=test'");
            expect(command).toContain('Layout overview');
        } finally {
            (globalThis as any).Neutralino = oldNeutralino;
            (globalThis as any).NL_PATH = oldPath;
        }
    });
    it('starts and stops only the Mac relay process it owns', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const commands: string[] = []; const stopped: number[] = [];
        const process: ProcessAPI = { exec: async () => { throw new Error('unexpected'); }, spawn: async command => { commands.push(command); return { id: 42 }; }, terminate: async id => { stopped.push(id); } };
        const platform = new MacRelayPlatform('/tmp/Client With Spaces', process);
        // ============================================================================
        // ACT
        // ============================================================================
        await platform.start(6522); await platform.start(6522); await platform.stop(); await platform.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(commands).toEqual(["env ENTROPIA_FLOW_CONFIG_DIR='/tmp/Client With Spaces/state' ENTROPIA_FLOW_DIAGNOSTICS_DIR='/tmp/Client With Spaces/diagnostics' ENTROPIA_FLOW_STORAGE_DIR='/tmp/Client With Spaces/storage' ENTROPIA_FLOW_LOOPBACK=1 '/tmp/Client With Spaces/relay/EntropiaFlowClient-relay' --port 6522"]);
        expect(stopped).toEqual([42]);
    });
    it('preserves the Windows relay start and stop commands', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const commands: string[] = [];
        const process: ProcessAPI = { exec: async command => { commands.push(command); return { stdOut: '', exitCode: 0 }; }, spawn: async () => { throw new Error('unexpected'); }, terminate: async () => {} };
        const platform = new WindowsRelayPlatform(process, () => "C:/Users/Chris O'Brien/Entropia Flow");
        // ============================================================================
        // ACT
        // ============================================================================
        await platform.start(6522); await platform.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(commands[0]).toContain('tasklist');
        expect(commands[1]).toContain('powershell');
        expect(commands[1]).toContain("C:\\Users\\Chris O''Brien\\Entropia Flow\\relay\\EntropiaFlowClient-relay.exe");
        expect(commands[1]).toContain("-WorkingDirectory 'C:\\Users\\Chris O''Brien\\Entropia Flow'");
        expect(commands[1]).toContain("'--port', '6522'");
        expect(commands[2]).toContain('taskkill');
    });

    it('does not start a duplicate relay and reports launch failure', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const commands: string[] = [];
        let running = true;
        const process: ProcessAPI = { exec: async command => { commands.push(command); if (command.startsWith('tasklist')) return { stdOut: running ? '"EntropiaFlowClient-relay.exe","123"' : '', exitCode: 0 }; return { stdOut: '', exitCode: 1 }; }, spawn: async () => { throw new Error('unexpected'); }, terminate: async () => {} };
        const platform = new WindowsRelayPlatform(process, () => 'C:/Entropia Flow');
        // ============================================================================
        // ACT
        // ============================================================================
        await platform.start(7001);
        const count = commands.length;
        running = false;
        const failed = platform.start(7001);
        // ============================================================================
        // ASSERT
        // ============================================================================
        await expect(failed).rejects.toThrow('Relay launch failed');
        expect(count).toBe(1);
        expect(commands.at(-1)).toContain("'--port', '7001'");
    });
});
