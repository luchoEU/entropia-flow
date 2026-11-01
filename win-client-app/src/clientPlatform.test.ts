import { describe, expect, it } from 'bun:test';
import { MacRelayPlatform, WindowsRelayPlatform, type ProcessAPI } from './clientPlatform';

describe('client platform adapters', () => {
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
        expect(commands).toEqual(["env ENTROPIA_FLOW_CONFIG_DIR='/tmp/Client With Spaces/state' ENTROPIA_FLOW_LOOPBACK=1 '/tmp/Client With Spaces/relay/EntropiaFlowClient-relay' --port 6522"]);
        expect(stopped).toEqual([42]);
    });
    it('preserves the Windows relay start and stop commands', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const commands: string[] = [];
        const process: ProcessAPI = { exec: async command => { commands.push(command); return { stdOut: '', exitCode: 0 }; }, spawn: async () => { throw new Error('unexpected'); }, terminate: async () => {} };
        const platform = new WindowsRelayPlatform(process);
        // ============================================================================
        // ACT
        // ============================================================================
        await platform.start(6522); await platform.stop();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(commands[0]).toContain('tasklist');
        expect(commands[1]).toContain('powershell');
        expect(commands[2]).toContain('taskkill');
    });
});
