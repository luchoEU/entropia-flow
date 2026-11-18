const { describe, it, expect } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { dependencies, rpaths, findMacTesseract, prepareMacTesseract } = require('./mac-tesseract');

let installed;
if (process.platform === 'darwin') { try { installed = findMacTesseract(); } catch {} }

describe('Mac Tesseract packaging', () => {
    it('parses linked libraries and runpaths including spaces', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const linked = '/tmp/runtime:\n\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1.0.0)\n\t/opt/Some Library/libocr.dylib (compatibility version 1.0.0, current version 2.0.0)\n';
        const load = '          cmd LC_RPATH\n      cmdsize 48\n         path @loader_path/My Libraries (offset 12)\n';
        // ============================================================================
        // ACT
        // ============================================================================
        const libraries = dependencies(linked), paths = rpaths(load);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(libraries).toEqual(['/usr/lib/libSystem.B.dylib', '/opt/Some Library/libocr.dylib']);
        expect(paths).toEqual(['@loader_path/My Libraries']);
    });

    it('preserves the previously packaged runtime when the model is missing', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-tesseract-failure-'));
        const dest = path.join(root, 'runtime'), executable = path.join(root, 'tesseract');
        fs.mkdirSync(dest); fs.writeFileSync(path.join(dest, 'previous'), 'usable'); fs.writeFileSync(executable, 'not used');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const build = () => prepareMacTesseract(dest, executable, root);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(build).toThrow('English model is missing');
            expect(fs.readFileSync(path.join(dest, 'previous'), 'utf8')).toBe('usable');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });

    it('preserves the previous runtime when inspecting a new executable fails', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-tesseract-invalid-'));
        const dest = path.join(root, 'runtime'), executable = path.join(root, 'tesseract');
        fs.mkdirSync(dest); fs.writeFileSync(path.join(dest, 'previous'), 'usable');
        fs.writeFileSync(executable, 'not a Mach-O executable');
        fs.writeFileSync(path.join(root, 'eng.traineddata'), 'model');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const build = () => prepareMacTesseract(dest, executable, root);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(build).toThrow();
            expect(fs.readFileSync(path.join(dest, 'previous'), 'utf8')).toBe('usable');
            expect(fs.readdirSync(root).filter(name => name.startsWith('.tesseract-build-'))).toEqual([]);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });

    (installed ? it : it.skip)('runs packaged OCR and loads its model after relocation', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-tesseract-integration-'));
        const first = path.join(root, 'first'), relocated = path.join(root, 'relocated');
        try {
            prepareMacTesseract(first, installed.executable, installed.dataDir);
            // ============================================================================
            // ACT
            // ============================================================================
            fs.renameSync(first, relocated);
            const output = execFileSync(path.join(relocated, 'bin', 'tesseract'), [path.join(__dirname, '..', 'relay', 'testdata', 'skill-points-agility.png'), 'stdout', '--tessdata-dir', path.join(relocated, 'tessdata'), '-l', 'eng', '--psm', '7'], { encoding: 'utf8' });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(output.trim()).toMatch(/\d/);
            for (const file of fs.readdirSync(path.join(relocated, 'lib'))) {
                const links = dependencies(execFileSync('otool', ['-L', path.join(relocated, 'lib', file)], { encoding: 'utf8' }));
                expect(links.every(link => link.startsWith('@loader_path/') || link.startsWith('/usr/lib/') || link.startsWith('/System/Library/'))).toBe(true);
            }
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    }, 60000);
});
