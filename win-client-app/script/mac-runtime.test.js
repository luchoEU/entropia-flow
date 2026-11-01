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
