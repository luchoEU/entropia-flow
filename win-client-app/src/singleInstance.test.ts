import { describe, expect, it } from 'bun:test';
import { hasMatchingMainProcess, otherMainClient } from './singleInstance';

describe('main process detection', () => {
    it('recognizes another launch while ignoring auxiliary processes', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const processes = [{ pid: 10, command: '/app/main --path=/app' }, { pid: 11, command: '/app/main --path=/app' }, { pid: 12, command: '/app/overlay --url=stream' }];
        // ============================================================================
        // ACT
        // ============================================================================
        const result = hasMatchingMainProcess(processes, 11);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result).toBe(true);
        expect(hasMatchingMainProcess([processes[1], processes[2]], 11)).toBe(false);
    });
    it('fails closed when the current process cannot be identified', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const processes = [{ pid: 10, command: '/app/main' }];
        // ============================================================================
        // ACT
        // ============================================================================
        const act = () => hasMatchingMainProcess(processes, 11);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(act).toThrow();
    });
    it('checks native process listings on both desktop platforms', async () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const mac = async () => ({ exitCode: 0, stdOut: ' 10 /app/main --path=/app\n 11 /app/main --path=/app\n 12 /other/overlay' });
        const windows = async () => ({ exitCode: 0, stdOut: JSON.stringify([{ pid: 10, command: 'client.exe' }, { pid: 11, command: 'client.exe' }, { pid: 12, command: 'overlay.exe' }]) });
        // ============================================================================
        // ACT
        // ============================================================================
        const results = await Promise.all([otherMainClient('Darwin', 11, mac), otherMainClient('Windows', 11, windows)]);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(results).toEqual([true, true]);
        await expect(otherMainClient('Darwin', 11, async () => ({ exitCode: 1, stdOut: '' }))).rejects.toThrow();
    });
});
