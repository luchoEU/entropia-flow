import { describe, expect, it } from 'bun:test';
import { MacRelayPlatform, WindowsRelayPlatform, createOverlayTitleUpdater, openOverlayWindow, type ProcessAPI } from './clientPlatform';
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
        const opened: [string, any][] = [];
        (globalThis as any).NL_OS = 'Darwin';
        (globalThis as any).NL_PATH = '/tmp/flow';
        (globalThis as any).Neutralino = {
            storage: { getData: async () => JSON.stringify({ operatingMode: 'standalone', definitionLayoutId: 'definition' }) },
            debug: { log: async () => {} },
            window: { create: async (url: string, options: any) => { opened.push([url, options]); } },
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
            expect(opened).toHaveLength(3);
            for (const [url, options] of opened) {
                expect(url).toContain('streamView.html?launch=');
                expect(url).not.toContain('prepared=1');
                expect([options.hidden, options.exitProcessOnClose]).toEqual([false, false]);
            }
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
        await openOverlayWindow('Darwin', {} as any, capture, url);
        await openOverlayWindow('Windows', {} as any, capture, url);

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(urls).toEqual([url, url]);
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
        await openOverlayWindow('Darwin', options, capture);
        await openOverlayWindow('Windows', options, capture);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(observed[0].exitProcessOnClose).toBe(false);
        expect(observed[1].exitProcessOnClose).toBe(true);
        expect(options.exitProcessOnClose).toBe(true);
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
