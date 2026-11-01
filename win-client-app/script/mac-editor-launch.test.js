const { describe, it, expect } = require('bun:test');
const { createEditorBundle, editorLaunchArguments } = require('./mac-editor-launch');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

describe('Mac editor launcher', () => {
    it('creates separate addressable application identities for overlay windows', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-launch-test-'));
        const name = `neutralino-mac_${process.arch === 'arm64' ? 'arm64' : 'x64'}`;
        fs.mkdirSync(path.join(root, 'bin'));
        fs.writeFileSync(path.join(root, 'bin', name), 'test executable');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const first = createEditorBundle(root, '11111111-1111-4111-8111-111111111111', 'overlay');
            const second = createEditorBundle(root, '22222222-2222-4222-8222-222222222222', 'overlay');
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(first).not.toBe(second);
            expect(fs.readFileSync(path.join(first, 'Contents', 'Info.plist'), 'utf8')).toContain('com.entropia.flow.macdev.overlay.e11111111111141118111111111111111');
            expect(fs.readFileSync(path.join(second, 'Contents', 'Info.plist'), 'utf8')).toContain('com.entropia.flow.macdev.overlay.e22222222222242228222222222222222');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
    it('creates individually identified editor bundles from the shared executable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-launch-test-'));
        const name = `neutralino-mac_${process.arch === 'arm64' ? 'arm64' : 'x64'}`;
        fs.mkdirSync(path.join(root, 'bin'));
        fs.writeFileSync(path.join(root, 'bin', name), 'test executable');

        // ============================================================================
        // ACT
        // ============================================================================
        try {
            const first = createEditorBundle(root, '11111111-1111-4111-8111-111111111111');
            const second = createEditorBundle(root, '22222222-2222-4222-8222-222222222222');

            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(first).not.toBe(second);
            expect(fs.readFileSync(path.join(first, 'Contents', 'Info.plist'), 'utf8')).toContain('com.entropia.flow.macdev.editor.e11111111111141118111111111111111');
            expect(fs.readFileSync(path.join(first, 'Contents', 'Info.plist'), 'utf8')).toContain('NSMicrophoneUsageDescription');
            expect(fs.readFileSync(path.join(second, 'Contents', 'MacOS', name), 'utf8')).toBe('test executable');
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
    it('uses an independent bundle and passes the shared client path and window options', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = '/tmp/client with spaces';
        const bundle = '/tmp/client with spaces/editor-apps/editor.app';
        const url = '/layoutEditor.html?id=a%20b';

        // ============================================================================
        // ACT
        // ============================================================================
        const args = editorLaunchArguments(root, bundle, url, { title: 'Layout overview', width: 800, borderless: true, enableInspector: false });

        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(args).toEqual(['-W', '-n', '-a', bundle, '--env', `DYLD_INSERT_LIBRARIES=${root}/bin/mac-menu.dylib`, '--args', '--load-dir-res', `--path=${root}`, `--url=${url}`, '--window-title=Layout overview', '--window-width=800', '--window-borderless=true', '--window-enable-inspector=false']);
    });
});
