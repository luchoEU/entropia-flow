const { describe, it, expect } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runtimePath, migrateRuntime } = require('./mac-runtime');

describe('Mac runtime migration', () => {
    it('uses Application Support and preserves migrated data on later builds', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-runtime-'));
        const legacy = path.join(root, 'legacy');
        const output = runtimePath(root);
        fs.mkdirSync(path.join(legacy, '.storage'), { recursive: true });
        fs.mkdirSync(path.join(legacy, 'state'), { recursive: true });
        fs.writeFileSync(path.join(legacy, '.storage', 'settings'), 'old settings');
        fs.writeFileSync(path.join(legacy, 'state', 'session'), 'old session');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            migrateRuntime(legacy, output, () => false);
            fs.writeFileSync(path.join(output, '.storage', 'settings'), 'updated settings');
            migrateRuntime(legacy, output, () => { throw new Error('must not reimport'); });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(output).toBe(path.join(root, 'Library', 'Application Support', 'Entropia Flow Mac Dev'));
            expect(fs.readFileSync(path.join(output, '.storage', 'settings'), 'utf8')).toBe('updated settings');
            expect(fs.readFileSync(path.join(output, 'state', 'session'), 'utf8')).toBe('old session');
            expect(fs.readFileSync(path.join(legacy, '.storage', 'settings'), 'utf8')).toBe('old settings');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });

    it('refuses migration while the old client is running or destination data exists', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-runtime-'));
        const legacy = path.join(root, 'legacy'); const output = path.join(root, 'new');
        fs.mkdirSync(path.join(legacy, '.storage'), { recursive: true });
        fs.writeFileSync(path.join(legacy, '.storage', 'settings'), 'old');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const running = () => migrateRuntime(legacy, output, () => true);
            expect(running).toThrow(/running/i);
            fs.mkdirSync(path.join(output, '.storage'), { recursive: true });
            fs.writeFileSync(path.join(output, '.storage', 'settings'), 'existing');
            const conflict = () => migrateRuntime(legacy, output, () => false);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(conflict).toThrow(/already exists/i);
            expect(fs.readFileSync(path.join(output, '.storage', 'settings'), 'utf8')).toBe('existing');
            expect(fs.readFileSync(path.join(legacy, '.storage', 'settings'), 'utf8')).toBe('old');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
});

describe('Mac background configuration', () => {
    it('hides the control host without changing the source configuration', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { macRuntimeConfig } = require('./mac-runtime');
        const source = { applicationId: 'original', url: '/original', modes: { window: { hidden: false, exitProcessOnClose: true } } };
        // ============================================================================
        // ACT
        // ============================================================================
        const result = macRuntimeConfig(source);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.modes.window.hidden).toBe(true);
        expect(result.modes.window.exitProcessOnClose).toBe(false);
        expect(source.modes.window.hidden).toBe(false);
        expect(source.applicationId).toBe('original');
    });
});

describe('Documents storage migration', () => {
    it('copies storage and moves diagnostics to the adjacent directory without losing the source', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-documents-'));
        const output = runtimePath(root), source = path.join(output, '.storage');
        const diagnostic = `ld_${'a'.repeat(20)}_e_${'b'.repeat(20)}`;
        fs.mkdirSync(source, { recursive: true });
        fs.writeFileSync(path.join(source, 'settings.neustorage'), 'saved');
        fs.writeFileSync(path.join(source, `${diagnostic}.neustorage`), '{"status":"failed"}');
        const existingDiagnostics = path.join(root, 'Documents', 'Entropia Flow', 'diagnostics');
        fs.mkdirSync(existingDiagnostics, { recursive: true }); fs.writeFileSync(path.join(existingDiagnostics, 'existing.txt'), 'keep');
        const { migrateDocumentsStorage } = require('./mac-runtime');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            migrateDocumentsStorage(root, output, () => false);
            fs.writeFileSync(path.join(source, 'settings.neustorage'), 'updated');
            migrateDocumentsStorage(root, output, () => { throw new Error('must not remigrate'); });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(fs.readFileSync(path.join(root, 'Documents', 'Entropia Flow', 'storage', 'settings.neustorage'), 'utf8')).toBe('updated');
            expect(fs.readFileSync(path.join(output, '.storage-before-documents', 'settings.neustorage'), 'utf8')).toBe('saved');
            expect(fs.readFileSync(path.join(root, 'Documents', 'Entropia Flow', 'diagnostics', `${diagnostic}.json`), 'utf8')).toContain('failed');
            expect(fs.existsSync(path.join(source, `${diagnostic}.neustorage`))).toBe(false);
            expect(fs.readFileSync(path.join(existingDiagnostics, 'existing.txt'), 'utf8')).toBe('keep');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
    it('leaves source and existing diagnostics intact on a filename conflict', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-documents-'));
        const output = runtimePath(root), source = path.join(output, '.storage');
        const diagnostic = `ld_${'a'.repeat(20)}_e_${'b'.repeat(20)}`;
        const diagnostics = path.join(root, 'Documents', 'Entropia Flow', 'diagnostics');
        fs.mkdirSync(source, { recursive: true }); fs.mkdirSync(diagnostics, { recursive: true });
        fs.writeFileSync(path.join(source, `${diagnostic}.neustorage`), 'original');
        fs.writeFileSync(path.join(diagnostics, `${diagnostic}.json`), 'existing');
        const { migrateDocumentsStorage } = require('./mac-runtime');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            expect(() => migrateDocumentsStorage(root, output, () => false)).toThrow(/already exists/);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(fs.readFileSync(path.join(source, `${diagnostic}.neustorage`), 'utf8')).toBe('original');
            expect(fs.readFileSync(path.join(diagnostics, `${diagnostic}.json`), 'utf8')).toBe('existing');
            expect(fs.existsSync(path.join(root, 'Documents', 'Entropia Flow', 'storage'))).toBe(false);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
    it('refuses a running client or an existing destination without changing either', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-documents-'));
        const output = runtimePath(root), source = path.join(output, '.storage');
        fs.mkdirSync(source, { recursive: true }); fs.writeFileSync(path.join(source, 'settings'), 'old');
        const { migrateDocumentsStorage } = require('./mac-runtime');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            expect(() => migrateDocumentsStorage(root, output, () => true)).toThrow(/running/);
            fs.mkdirSync(path.join(root, 'Documents', 'Entropia Flow', 'storage'), { recursive: true });
            expect(() => migrateDocumentsStorage(root, output, () => false)).toThrow(/already exists/);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(fs.readFileSync(path.join(source, 'settings'), 'utf8')).toBe('old');
            expect(fs.lstatSync(source).isSymbolicLink()).toBe(false);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
});

describe('app directory storage migration', () => {
    it('does not import unrelated release diagnostics into a new development client', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac app isolation '));
        const output = runtimePath(root), old = path.join(root, 'Documents', 'Entropia Flow', 'diagnostics');
        fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'report.json'), 'release');
        const { migrateAppStorage } = require('./mac-runtime');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            migrateAppStorage(root, output, () => false);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(fs.readdirSync(path.join(output, 'diagnostics'))).toEqual([]);
            expect(fs.readFileSync(path.join(old, 'report.json'), 'utf8')).toBe('release');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
    it('copies Documents data beside the app and keeps the originals', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac app migration '));
        const output = runtimePath(root), old = path.join(root, 'Documents', 'Entropia Flow');
        fs.mkdirSync(path.join(old, 'storage'), { recursive: true });
        fs.mkdirSync(path.join(old, 'diagnostics'), { recursive: true });
        fs.mkdirSync(output, { recursive: true });
        fs.writeFileSync(path.join(old, 'storage', 'settings.neustorage'), 'saved');
        fs.writeFileSync(path.join(old, 'diagnostics', 'report.json'), 'diagnostic');
        fs.symlinkSync(path.join(old, 'storage'), path.join(output, '.storage'));
        const { migrateAppStorage } = require('./mac-runtime');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            migrateAppStorage(root, output, () => false);
            migrateAppStorage(root, output, () => { throw new Error('unexpected migration'); });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(fs.readFileSync(path.join(output, '.storage', 'settings.neustorage'), 'utf8')).toBe('saved');
            expect(fs.readFileSync(path.join(output, 'diagnostics', 'report.json'), 'utf8')).toBe('diagnostic');
            expect(fs.readFileSync(path.join(old, 'storage', 'settings.neustorage'), 'utf8')).toBe('saved');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
});
