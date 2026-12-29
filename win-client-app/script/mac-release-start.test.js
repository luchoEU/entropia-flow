const { describe, expect, it } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { installRuntime } = require('./mac-release-start');

function fixture(stamp) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-release-'));
    const home = path.join(root, 'home'), payload = path.join(root, 'payload');
    fs.mkdirSync(home);
    fs.mkdirSync(payload);
    fs.writeFileSync(path.join(payload, 'build-id'), stamp);
    return { home, payload, runtime: path.join(home, 'Library', 'Application Support', 'Entropia Flow', 'runtime') };
}

describe('macOS release installation', () => {
    it('installs the runtime with storage in Documents', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { home, payload, runtime } = fixture('one');
        // ============================================================================
        // ACT
        // ============================================================================
        installRuntime(payload, home, () => false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fs.readlinkSync(path.join(runtime, '.storage'))).toBe(path.join(home, 'Documents', 'Entropia Flow', 'storage'));
        expect(fs.readFileSync(path.join(runtime, 'launch-editor'), 'utf8')).toContain(path.join(runtime, 'node', 'node'));
        expect(fs.existsSync(path.join(payload, '.storage'))).toBe(false);
    });

    it('replaces an older build and keeps its state and data', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { home, payload, runtime } = fixture('one');
        installRuntime(payload, home, () => false);
        fs.mkdirSync(path.join(runtime, 'state'));
        fs.writeFileSync(path.join(runtime, 'state', 'config'), 'kept');
        fs.writeFileSync(path.join(runtime, '.storage', 'setting'), 'kept');
        fs.writeFileSync(path.join(payload, 'build-id'), 'two');
        // ============================================================================
        // ACT
        // ============================================================================
        installRuntime(payload, home, () => false);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(fs.readFileSync(path.join(runtime, 'build-id'), 'utf8')).toBe('two');
        expect(fs.readFileSync(path.join(runtime, 'state', 'config'), 'utf8')).toBe('kept');
        expect(fs.readFileSync(path.join(home, 'Documents', 'Entropia Flow', 'storage', 'setting'), 'utf8')).toBe('kept');
    });

    it('leaves a running client of another build in place', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { home, payload, runtime } = fixture('one');
        installRuntime(payload, home, () => false);
        fs.writeFileSync(path.join(payload, 'build-id'), 'two');
        // ============================================================================
        // ACT
        // ============================================================================
        const install = () => installRuntime(payload, home, () => true);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(install).toThrow('Exit Entropia Flow');
        expect(fs.readFileSync(path.join(runtime, 'build-id'), 'utf8')).toBe('one');
    });
});
