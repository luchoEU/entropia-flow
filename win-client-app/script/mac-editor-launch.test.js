const { describe, it, expect } = require('bun:test');
const { createEditorBundle, editorLaunchArguments, reportLaunchTiming, reservePreparedBundle } = require('./mac-editor-launch');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

describe('Mac launch timing', () => {
    it('writes only the fixed launch timestamps without blocking or exposing window data', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let written;
        const append = (_file, data, callback) => { written = JSON.parse(data); callback(new Error('diagnostics unavailable')); };
        // ============================================================================
        // ACT
        // ============================================================================
        expect(() => reportLaunchTiming('/private/root', 100, 120, 150, 160, append)).not.toThrow();
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(written).toEqual({ request: 100, launcher: 120, bundle: 150, dispatch: 160 });
        expect(JSON.stringify(written)).not.toContain('private');
    });
});

function runShutdownHarness(legacy) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-shutdown-test-'));
    try {
        const source = path.join(root, 'main.m');
        const executable = path.join(root, 'shutdown-test');
        fs.writeFileSync(source, `#include <dispatch/dispatch.h>\n#include <signal.h>\n#include <stdlib.h>\n#include <unistd.h>\nstatic void finalizer(void) { _exit(42); }\nint main(void) { atexit(finalizer); dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100000000), dispatch_get_main_queue(), ^{ ${legacy ? 'exit(0)' : 'kill(getpid(), SIGUSR1)'}; }); dispatch_main(); }\n`);
        const compile = spawnSync('clang', ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'WebKit', source, path.join(__dirname, 'mac-menu.m'), '-o', executable], { encoding: 'utf8' });
        if (compile.status !== 0) throw new Error(compile.stderr);
        return spawnSync(executable, [], { timeout: 5000 });
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function runTerminationSignalHarness(signalName, intercept) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-signal-test-'));
    try {
        const source = path.join(root, 'main.m');
        const executable = path.join(root, 'signal-test');
        const fakeView = intercept ? `@interface FlowMenu : NSObject\n- (WKWebView *)webView;\n@end\n@interface FakeView : NSObject @end\n@implementation FakeView\n- (void)evaluateJavaScript:(NSString *)script completionHandler:(void (^)(id, NSError *))handler { _exit([script containsString:@"__flowNativeQuit"] ? 42 : 43); }\n@end\n@implementation FlowMenu (TestView)\n- (WKWebView *)webView { return (WKWebView *)[FakeView new]; }\n@end\n` : '';
        fs.writeFileSync(source, `#import <AppKit/AppKit.h>\n#import <WebKit/WebKit.h>\n#include <signal.h>\n#include <unistd.h>\n${fakeView}static void legacyHandler(int sig) { _exit(55); }\nint main(void) { signal(${signalName}, legacyHandler); dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100000000), dispatch_get_main_queue(), ^{ kill(getpid(), ${signalName}); }); dispatch_main(); }\n`);
        const args = ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'WebKit', source, ...(intercept ? [path.join(__dirname, 'mac-menu.m')] : []), '-o', executable];
        const compile = spawnSync('clang', args, { encoding: 'utf8' });
        if (compile.status !== 0) throw new Error(compile.stderr);
        return spawnSync(executable, [], { timeout: 5000 });
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

describe.skipIf(process.platform !== 'darwin')('Mac native shutdown', () => {
    for (const signalName of ['SIGINT', 'SIGTERM']) {
        it(`reproduces the Neutralino ${signalName} shutdown handler`, () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const intercept = false;
            // ============================================================================
            // ACT
            // ============================================================================
            const result = runTerminationSignalHarness(signalName, intercept);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.status).toBe(55);
        });
        it(`routes ${signalName} to client cleanup`, () => {
            // ============================================================================
            // ARRANGE
            // ============================================================================
            const intercept = true;
            // ============================================================================
            // ACT
            // ============================================================================
            const result = runTerminationSignalHarness(signalName, intercept);
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.status).toBe(42);
        });
    }
    for (const legacy of [true, false]) it(legacy ? 'reproduces the main-queue close trap' : 'routes native close requests before the unsafe delegate callback', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-close-test-'));
        const source = path.join(root, 'main.m');
        const executable = path.join(root, 'close-test');
        fs.writeFileSync(source, `#import <AppKit/AppKit.h>\n#import <WebKit/WebKit.h>\n#include <unistd.h>\nstatic int calls;\n@interface TestView : WKWebView @end\n@implementation TestView\n- (void)evaluateJavaScript:(NSString *)script completionHandler:(void (^)(id, NSError *))handler { if ([script containsString:@"__flowNativeQuit"]) calls++; }\n@end\n@interface TestDelegate : NSObject <NSWindowDelegate> @end\n@implementation TestDelegate\n- (BOOL)windowShouldClose:(id)sender { dispatch_sync(dispatch_get_main_queue(), ^{}); return YES; }\n@end\nint main(void) { @autoreleasepool { [NSApplication sharedApplication]; NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,100,100) styleMask:(NSWindowStyleMaskTitled | NSWindowStyleMaskClosable) backing:NSBackingStoreBuffered defer:NO]; window.contentView = [[TestView alloc] initWithFrame:NSMakeRect(0,0,100,100)]; TestDelegate *delegate = [TestDelegate new]; window.delegate = delegate; [window performClose:nil]; [window performClose:nil]; _exit(calls == 2 ? 0 : 4); } }\n`);
        try {
            const args = ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'WebKit', source];
            if (!legacy) args.push(path.join(__dirname, 'mac-menu.m'));
            const compile = spawnSync('clang', [...args, '-o', executable], { encoding: 'utf8' });
            expect(compile.status).toBe(0);
            // ============================================================================
            // ACT
            // ============================================================================
            const result = spawnSync(executable, [], { timeout: 20000 });
            // ============================================================================
            // ASSERT
            // ============================================================================
            if (legacy) expect(result.signal).toBe('SIGTRAP');
            else expect(result.status).toBe(0);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    }, 30000);
    it('routes native termination to the web view without running process finalizers', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-native-quit-'));
        const source = path.join(root, 'main.m');
        const executable = path.join(root, 'quit-test');
        fs.writeFileSync(source, `#import <AppKit/AppKit.h>\n#import <WebKit/WebKit.h>\n#include <unistd.h>\n@interface FlowMenu : NSObject\n- (void)nativeQuit;\n- (WKWebView *)webView;\n@end\n@interface FakeView : NSObject @end\n@implementation FakeView\n- (void)evaluateJavaScript:(NSString *)script completionHandler:(void (^)(id, NSError *))handler { _exit([script containsString:@"__flowNativeQuit"] ? 0 : 3); }\n@end\n@interface TestMenu : FlowMenu @end\n@implementation TestMenu\n- (WKWebView *)webView { return (WKWebView *)[FakeView new]; }\n@end\nint main(void) { [[TestMenu new] nativeQuit]; return 4; }\n`);
        try {
            const compile = spawnSync('clang', ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'WebKit', source, path.join(__dirname, 'mac-menu.m'), '-o', executable], { encoding: 'utf8' });
            expect(compile.status).toBe(0);
            // ============================================================================
            // ACT
            // ============================================================================
            const result = spawnSync(executable, [], { timeout: 5000 });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.status).toBe(0);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
    it('reproduces process finalization when exit is called', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const legacy = true;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = runShutdownHarness(legacy);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.status).toBe(42);
    });
    it('terminates after the shutdown signal without running process finalizers', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const legacy = false;
        // ============================================================================
        // ACT
        // ============================================================================
        const result = runShutdownHarness(legacy);
        // ============================================================================
        // ASSERT
        // ============================================================================
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(0);
    });
});

describe('Mac editor launcher', () => {
    it('reserves distinct prepared identities and reuses a bundle only after release', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prepared-overlay-'));
        const name = `neutralino-mac_${process.arch === 'arm64' ? 'arm64' : 'x64'}`;
        fs.mkdirSync(path.join(root, 'bin'));
        fs.writeFileSync(path.join(root, 'bin', name), 'first executable');
        try {
            // ============================================================================
            // ACT
            // ============================================================================
            const first = reservePreparedBundle(root, 'overlay');
            const second = reservePreparedBundle(root, 'overlay');
            const original = fs.statSync(path.join(first.bundle, 'Contents', 'Info.plist')).ino;
            first.release();
            const reused = reservePreparedBundle(root, 'overlay');
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(first.bundle).not.toBe(second.bundle);
            expect(reused.bundle).toBe(first.bundle);
            expect(fs.statSync(path.join(reused.bundle, 'Contents', 'Info.plist')).ino).toBe(original);
            reused.release(); second.release();
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
    it('refreshes an idle bundle when the executable changes and skips an abandoned reservation', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prepared-overlay-'));
        const name = `neutralino-mac_${process.arch === 'arm64' ? 'arm64' : 'x64'}`;
        fs.mkdirSync(path.join(root, 'bin'));
        const binary = path.join(root, 'bin', name);
        fs.writeFileSync(binary, 'old');
        try {
            const abandoned = reservePreparedBundle(root, 'overlay');
            const old = reservePreparedBundle(root, 'overlay');
            old.release();
            fs.writeFileSync(binary, 'new executable');
            // ============================================================================
            // ACT
            // ============================================================================
            const refreshed = reservePreparedBundle(root, 'overlay');
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(refreshed.bundle).toBe(old.bundle);
            expect(refreshed.bundle).not.toBe(abandoned.bundle);
            expect(fs.readFileSync(path.join(refreshed.bundle, 'Contents', 'MacOS', name), 'utf8')).toBe('new executable');
            refreshed.release(); abandoned.release();
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
    it('falls back when every slot is reserved and never releases a subsequent reservation twice', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prepared-overlay-'));
        const name = `neutralino-mac_${process.arch === 'arm64' ? 'arm64' : 'x64'}`;
        fs.mkdirSync(path.join(root, 'bin'));
        fs.writeFileSync(path.join(root, 'bin', name), 'executable');
        try {
            const first = reservePreparedBundle(root, 'overlay', 1);
            // ============================================================================
            // ACT
            // ============================================================================
            const unavailable = reservePreparedBundle(root, 'overlay', 1);
            first.release();
            const replacement = reservePreparedBundle(root, 'overlay', 1);
            first.release();
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(unavailable).toBeUndefined();
            expect(replacement.bundle).toBe(first.bundle);
            expect(reservePreparedBundle(root, 'overlay', 1)).toBeUndefined();
            replacement.release();
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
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
            expect(path.basename(first)).toBe('Entropia Flow.app');
            expect(fs.readFileSync(path.join(first, 'Contents', 'Info.plist'), 'utf8')).toContain('<key>CFBundleName</key><string>Entropia Flow</string>');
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
