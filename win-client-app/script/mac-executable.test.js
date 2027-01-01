const { describe, it, expect } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { publishExecutable, publishMainApp } = require('./mac-executable');

describe('Mac executable publication', () => {
    it('replaces the path without modifying an executable already opened by a process', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-executable-'));
        const source = path.join(root, 'source'); const destination = path.join(root, 'app');
        fs.writeFileSync(source, 'new executable'); fs.writeFileSync(destination, 'running executable');
        const opened = fs.openSync(destination, 'r');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            publishExecutable(source, destination);

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(fs.readFileSync(opened, 'utf8')).toBe('running executable');
            expect(fs.readFileSync(destination, 'utf8')).toBe('new executable');
            expect(fs.statSync(destination).mode & 0o111).not.toBe(0);
        } finally { fs.closeSync(opened); fs.rmSync(root, { recursive: true, force: true }); }
    });

    it('preserves the existing executable when publication fails', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-executable-'));
        const destination = path.join(root, 'app'); fs.writeFileSync(destination, 'existing');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const publish = () => publishExecutable(path.join(root, 'missing'), destination);

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(publish).toThrow();
            expect(fs.readFileSync(destination, 'utf8')).toBe('existing');
            expect(fs.readdirSync(root)).toEqual(['app']);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
});

describe.skipIf(process.platform !== 'darwin')('Mac main app publication', () => {
    const PLIST = '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>local.flow.signing-test</string><key>CFBundleExecutable</key><string>client</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n';
    const prepare = () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-app-'));
        const source = path.join(root, 'source'); fs.copyFileSync('/usr/bin/true', source);
        const app = path.join(root, 'Client.app'); const binary = path.join(root, 'client');
        return { root, source, app, binary, executable: path.join(app, 'Contents', 'MacOS', 'client') };
    };

    it('signs the bundle with its identifier and Info.plist so notifications can be authorized', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { root, source, app, binary } = prepare();
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            publishMainApp({ source, app, name: 'client', plist: PLIST });
            const signature = spawnSync('codesign', ['-dv', app], { encoding: 'utf8' }).stderr;
            const verification = spawnSync('codesign', ['--verify', '--strict', app]);

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(signature).toContain('Identifier=local.flow.signing-test');
            expect(signature).not.toContain('Info.plist=not bound');
            expect(verification.status).toBe(0);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });

    it('removes an executable of another name, which a cached launch could still start', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { root, source, app, executable } = prepare();
        const stale = path.join(path.dirname(executable), 'neutralino-mac_arm64');
        fs.mkdirSync(path.dirname(stale), { recursive: true });
        fs.writeFileSync(stale, 'previous host', { mode: 0o755 });
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            publishMainApp({ source, app, name: 'client', plist: PLIST });

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(fs.readdirSync(path.dirname(executable))).toEqual(['client']);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
    it('removes Neutralino runtime leftovers that prevent the bundle from being signed', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { root, source, app, binary, executable } = prepare();
        const directory = path.dirname(executable);
        fs.mkdirSync(path.join(directory, '.tmp'), { recursive: true });
        fs.writeFileSync(path.join(directory, '.tmp', 'window_state.config.json'), '{}');
        fs.writeFileSync(path.join(directory, 'neutralinojs.log'), 'old log');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            publishMainApp({ source, app, name: 'client', plist: PLIST });

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(fs.readdirSync(directory)).toEqual(['client']);
            expect(spawnSync('codesign', ['--verify', '--strict', app]).status).toBe(0);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });

    it('fails the publication when signing fails', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const { root, source, app, binary } = prepare();
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const publish = () => publishMainApp({ source, app, name: 'client', plist: PLIST, codesign: '/usr/bin/false' });

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(publish).toThrow('signing failed');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
});
