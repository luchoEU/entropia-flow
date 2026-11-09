import { expect, it } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { migrationScript, powershellEncoded, prepareWindowsStorage } from './windowsStorageMigration';

const hasPwsh = process.platform !== 'win32' && spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major']).status === 0;

(hasPwsh ? it : it.skip)('migrates storage and retains its original copy', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = mkdtempSync(join(tmpdir(), "migration's "));
    const app = join(root, 'app'), docs = join(root, 'Documents'), source = join(app, '.storage');
    const destination = join(docs, 'Entropia Flow', 'storage');
    mkdirSync(source, { recursive: true }); mkdirSync(docs); writeFileSync(join(source, 'settings.neustorage'), 'saved');
    const diagnostic = `ld_${'a'.repeat(20)}_e_${'b'.repeat(20)}`;
    writeFileSync(join(source, `${diagnostic}.neustorage`), 'diagnostic');
    const script = migrationScript(app, docs, process.pid);
    const run = () => spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', powershellEncoded(script)], { encoding: 'utf8' });
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const first = run();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(first.status).toBe(0);
        expect(readFileSync(join(destination, 'settings.neustorage'), 'utf8')).toBe('saved');
        expect(readFileSync(join(docs, 'Entropia Flow', 'diagnostics', `${diagnostic}.json`), 'utf8')).toBe('diagnostic');
        expect(readFileSync(join(app, '.storage-before-documents', 'settings.neustorage'), 'utf8')).toBe('saved');
        const again = run();
        expect(again.status).toBe(0);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

(hasPwsh ? it : it.skip)('backs up both folders and preserves destination files when names conflict', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = mkdtempSync(join(tmpdir(), 'migration-conflict-'));
    const app = join(root, 'app'), docs = join(root, 'Documents');
    const source = join(app, '.storage'), destination = join(docs, 'Entropia Flow', 'storage');
    mkdirSync(source, { recursive: true }); mkdirSync(destination, { recursive: true });
    writeFileSync(join(source, 'settings.neustorage'), 'old'); writeFileSync(join(source, 'source-only'), 'source');
    writeFileSync(join(destination, 'settings.neustorage'), 'preferred'); writeFileSync(join(destination, 'existing'), 'keep');
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const script = migrationScript(app, docs, process.pid);
        const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', powershellEncoded(script)], { encoding: 'utf8' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.status).toBe(0);
        expect(readFileSync(join(destination, 'settings.neustorage'), 'utf8')).toBe('preferred');
        expect(readFileSync(join(destination, 'source-only'), 'utf8')).toBe('source');
        expect(readFileSync(join(destination, 'existing'), 'utf8')).toBe('keep');
        expect(readFileSync(join(app, '.storage-before-documents', 'settings.neustorage'), 'utf8')).toBe('old');
        const backup = readdirSync(join(docs, 'Entropia Flow')).find(name => name.startsWith('storage-before-migration-'))!;
        expect(readFileSync(join(docs, 'Entropia Flow', backup, 'settings.neustorage'), 'utf8')).toBe('preferred');
    } finally { rmSync(root, { recursive: true, force: true }); }
});

it('reports a failed migration before startup can continue', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const exec = async () => ({ exitCode: 1 });
    // ============================================================================
    // ACT
    // ============================================================================
    const result = prepareWindowsStorage('C:\\App', 'C:\\Documents', 123, 'C:\\Temp', async () => {}, async () => {}, exec);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('Could not prepare Windows storage');
});

(hasPwsh ? it : it.skip)('rolls back copied files and restores the source when completion fails', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = mkdtempSync(join(tmpdir(), 'migration-rollback-'));
    const app = join(root, 'app'), docs = join(root, 'Documents');
    const source = join(app, '.storage'), destination = join(docs, 'Entropia Flow', 'storage');
    mkdirSync(source, { recursive: true }); mkdirSync(destination, { recursive: true });
    writeFileSync(join(source, 'source-only'), 'source'); writeFileSync(join(destination, 'existing'), 'keep');
    const script = migrationScript(app, docs, process.pid).replace("[IO.File]::WriteAllText($marker, 'complete')", "throw 'simulated completion failure'");
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', powershellEncoded(script)], { encoding: 'utf8' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.status).not.toBe(0);
        expect(readFileSync(join(source, 'source-only'), 'utf8')).toBe('source');
        expect(readdirSync(destination)).toEqual(['existing']);
        expect(readFileSync(join(destination, 'existing'), 'utf8')).toBe('keep');
    } finally { rmSync(root, { recursive: true, force: true }); }
});

(hasPwsh ? it : it.skip)('keeps both folders unchanged when the destination backup fails', () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const root = mkdtempSync(join(tmpdir(), 'migration-backup-failure-'));
    const app = join(root, 'app'), docs = join(root, 'Documents');
    const source = join(app, '.storage'), destination = join(docs, 'Entropia Flow', 'storage');
    mkdirSync(source, { recursive: true }); mkdirSync(destination, { recursive: true });
    writeFileSync(join(source, 'source-only'), 'source'); writeFileSync(join(destination, 'existing'), 'keep');
    const script = migrationScript(app, docs, process.pid).replace('Copy-Item -LiteralPath $storage -Destination $destinationBackup -Recurse', "throw 'simulated backup failure'");
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', powershellEncoded(script)], { encoding: 'utf8' });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.status).not.toBe(0);
        expect(readFileSync(join(source, 'source-only'), 'utf8')).toBe('source');
        expect(readdirSync(destination)).toEqual(['existing']);
        expect(readFileSync(join(destination, 'existing'), 'utf8')).toBe('keep');
    } finally { rmSync(root, { recursive: true, force: true }); }
});

(hasPwsh ? it : it.skip)('runs the encoded startup command with Unicode paths', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const fs = await import('node:fs/promises');
    const root = mkdtempSync(join(tmpdir(), 'migración-'));
    const app = join(root, 'app'), docs = join(root, 'Documents');
    mkdirSync(join(app, '.storage'), { recursive: true }); mkdirSync(docs);
    writeFileSync(join(app, '.storage', 'settings.neustorage'), 'saved');
    try {
        // ============================================================================
        // ACT
        // ============================================================================
        await prepareWindowsStorage(app, docs, process.pid, root, async (path, encoded) => {
            const script = Buffer.from(encoded, 'base64').toString('utf16le');
            await fs.writeFile(path, powershellEncoded(script));
        }, path => fs.unlink(path), async command => {
            const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', command.split(' ').at(-1)!]);
            return { exitCode: result.status ?? 1 };
        });
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(readFileSync(join(docs, 'Entropia Flow', 'storage', 'settings.neustorage'), 'utf8')).toBe('saved');
    } finally { rmSync(root, { recursive: true, force: true }); }
});

it('reports the actual storage conflict instead of blaming other windows', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const exec = async () => ({ exitCode: 1, stdErr: 'EF_STORAGE_DESTINATION_CONFLICT' });
    // ============================================================================
    // ACT
    // ============================================================================
    const result = prepareWindowsStorage('C:\\App', 'C:\\Documents', 123, 'C:\\Temp', async () => {}, async () => {}, exec);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('storage destination or migration backup already exists');
});

it('does not expose command output or misidentify an unknown failure', async () => {
    // ============================================================================
    // ARRANGE
    // ============================================================================
    const exec = async () => ({ exitCode: 1, stdErr: 'sensitive path or unexpected failure' });
    // ============================================================================
    // ACT
    // ============================================================================
    const result = prepareWindowsStorage('C:\\App', 'C:\\Documents', 123, 'C:\\Temp', async () => {}, async () => {}, exec);
    // ============================================================================
    // ASSERT
    // ============================================================================
    await expect(result).rejects.toThrow('The storage preparation command failed');
});
