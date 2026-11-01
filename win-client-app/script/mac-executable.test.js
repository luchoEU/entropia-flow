const { describe, it, expect } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { publishExecutable } = require('./mac-executable');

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
