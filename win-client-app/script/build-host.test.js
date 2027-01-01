const { describe, it, expect } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { packResources } = require('./build-host');

describe('Windows resource archive', () => {
    it('stores every page under resources at the offsets its directory lists', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-pack-'));
        fs.mkdirSync(path.join(root, 'resources', 'img'), { recursive: true });
        fs.writeFileSync(path.join(root, 'resources', 'index.html'), 'page');
        fs.writeFileSync(path.join(root, 'resources', 'img', 'a.svg'), 'picture');
        const destination = path.join(root, 'dist', 'resources.neu');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            packResources(root, destination);

            // ============================================================================
            // ASSERT
            // ============================================================================
            const archive = fs.readFileSync(destination);
            const start = 8 + archive.readUInt32LE(4);
            const header = JSON.parse(archive.subarray(16, 16 + archive.readUInt32LE(12)).toString());
            const read = ({ offset, size }) => archive.subarray(start + Number(offset), start + Number(offset) + size).toString();
            const files = header.files.resources.files;
            expect(read(files['index.html'])).toBe('page');
            expect(read(files.img.files['a.svg'])).toBe('picture');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
});
