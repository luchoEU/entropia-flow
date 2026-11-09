import { expect, it } from 'bun:test';
import { clientDataPaths, prepareClientDataPaths } from './clientDataPaths';

it('uses client mode rather than operating system to select shared directories', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const documents = async () => 'C:\\Users\\Test Person\\Documents';
    // ============================================================================
    // ACT
    // ============================================================================
    const development = await clientDataPaths(true, 'C:\\App Folder', documents);
    const release = await clientDataPaths(false, 'C:\\App Folder', documents);
    const macRelease = await clientDataPaths(false, '/App', async () => '/Users/test/Documents');
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(development.storage).toBe('C:\\App Folder/storage');
    expect(development.diagnostics).toBe('C:\\App Folder/diagnostics');
    expect(release.storage).toBe('C:\\Users\\Test Person\\Documents/Entropia Flow/storage');
    expect(macRelease.diagnostics).toBe('/Users/test/Documents/Entropia Flow/diagnostics');
});

it('prepares missing directories and reports an inaccessible path', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const created: string[] = [];
    const paths = { base: '/app', storage: '/app/storage', diagnostics: '/app/diagnostics' };
    const fs = { createDirectory: async (path: string) => { created.push(path); if (path === '/app') throw new Error('exists'); }, getStats: async () => ({ isDirectory: true }) } as any;
    // ============================================================================
    // ACT
    // ============================================================================
    await prepareClientDataPaths(paths, fs);
    const failure = prepareClientDataPaths(paths, { ...fs, getStats: async () => ({ isDirectory: false }) } as any);
    // ============================================================================
    // ASSERT
    // ============================================================================
    expect(created.slice(0, 3)).toEqual(['/app', '/app/storage', '/app/diagnostics']);
    await expect(failure).rejects.toThrow('exists');
});
