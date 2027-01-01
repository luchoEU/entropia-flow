const { describe, it, expect } = require('bun:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function runTerminationSignalHarness(signalName, intercept) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-signal-test-'));
    try {
        const source = path.join(root, 'main.m');
        const executable = path.join(root, 'signal-test');
        const fakeView = intercept ? `@interface FlowMenu : NSObject\n- (WKWebView *)mainView;\n@end\n@interface FakeView : NSObject @end\n@implementation FakeView\n- (void)evaluateJavaScript:(NSString *)script completionHandler:(void (^)(id, NSError *))handler { _exit([script containsString:@"__flowNativeQuit"] ? 42 : 43); }\n@end\n@implementation FlowMenu (TestView)\n- (WKWebView *)mainView { return (WKWebView *)[FakeView new]; }\n@end\n` : '';
        fs.writeFileSync(source, `#import <AppKit/AppKit.h>\n#import <WebKit/WebKit.h>\n#include <signal.h>\n#include <unistd.h>\n${fakeView}${intercept ? 'extern void flow_mac_menu_start(void);\n' : ''}static void legacyHandler(int sig) { _exit(55); }\nint main(void) { signal(${signalName}, legacyHandler); ${intercept ? 'flow_mac_menu_start(); ' : ''}dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 300000000), dispatch_get_main_queue(), ^{ kill(getpid(), ${signalName}); }); dispatch_main(); }\n`);
        const args = ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'WebKit', '-framework', 'UserNotifications', source, ...(intercept ? [path.join(__dirname, 'mac-menu.m')] : []), '-o', executable];
        const compile = spawnSync('clang', args, { encoding: 'utf8' });
        if (compile.status !== 0) throw new Error(compile.stderr);
        return spawnSync(executable, [], { timeout: 5000 });
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

describe.skipIf(process.platform !== 'darwin')('Mac native shutdown', () => {
    for (const signalName of ['SIGINT', 'SIGTERM']) {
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
    it('routes native termination to the web view without running process finalizers', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-native-quit-'));
        const source = path.join(root, 'main.m');
        const executable = path.join(root, 'quit-test');
        fs.writeFileSync(source, `#import <AppKit/AppKit.h>\n#import <WebKit/WebKit.h>\n#include <unistd.h>\n@interface FlowMenu : NSObject\n- (void)nativeQuit;\n- (WKWebView *)mainView;\n@end\n@interface FakeView : NSObject @end\n@implementation FakeView\n- (void)evaluateJavaScript:(NSString *)script completionHandler:(void (^)(id, NSError *))handler { _exit([script containsString:@"__flowNativeQuit"] ? 0 : 3); }\n@end\n@interface TestMenu : FlowMenu @end\n@implementation TestMenu\n- (WKWebView *)mainView { return (WKWebView *)[FakeView new]; }\n@end\nint main(void) { [[TestMenu new] nativeQuit]; return 4; }\n`);
        try {
            const compile = spawnSync('clang', ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'WebKit', '-framework', 'UserNotifications', source, path.join(__dirname, 'mac-menu.m'), '-o', executable], { encoding: 'utf8' });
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
});

describe.skipIf(process.platform !== 'darwin')('Mac overlay snapshots', () => {
    it('reports a real WebKit snapshot failure when the page is unavailable', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-snapshot-unavailable-'));
        const source = path.join(root, 'test.m'), executable = path.join(root, 'test');
        fs.writeFileSync(source, `#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>
static NSString *reply;
@interface TestFrame : NSObject @end
@implementation TestFrame
-(BOOL)isMainFrame { return YES; }
@end
@interface TestWindow : NSWindow @end
@implementation TestWindow
-(BOOL)isVisible { return YES; }
-(BOOL)isMiniaturized { return NO; }
@end
static TestWindow *testWindow;
@interface TestView : WKWebView @end
@implementation TestView
-(NSWindow *)window { return testWindow; }
-(NSURL *)URL { return [NSURL URLWithString:@"http://localhost/streamView.html"]; }
-(void)evaluateJavaScript:(NSString *)script completionHandler:(void (^)(id, NSError *))handler { reply = [script copy]; [NSApp stop:nil]; }
@end
@interface TestMessage : NSObject
@property (nonatomic, strong) TestView *webView;
@end
@implementation TestMessage
-(id)frameInfo { return [TestFrame new]; }
-(NSString *)name { return @"flowCaptureOverlay"; }
-(id)body { return @"11111111-1111-4111-8111-111111111111"; }
@end
int main(void) { @autoreleasepool {
 [NSApplication sharedApplication];
 TestMessage *message = [TestMessage new];
 message.webView = [[TestView alloc] initWithFrame:NSMakeRect(0, 0, 500, 300)];
 testWindow = [[TestWindow alloc] initWithContentRect:NSMakeRect(0, 0, 500, 300) styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
 id handler = [NSClassFromString(@"FlowResizeModeHandler") new];
 ((void (*)(id, SEL, id, id))objc_msgSend)(handler, @selector(userContentController:didReceiveScriptMessage:), nil, message);
 dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ [NSApp stop:nil]; });
 [NSApp run];
 return [reply containsString:@"Overlay WebKit snapshot failed (WebKit code 1)"] ? 0 : 1;
} }
`);
        try {
            const compile = spawnSync('clang', ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'WebKit', path.join(__dirname, 'mac-window.m'), source, '-o', executable], { encoding: 'utf8' });
            expect(compile.status).toBe(0);
            // ============================================================================
            // ACT
            // ============================================================================
            const result = spawnSync(executable, [], { encoding: 'utf8', timeout: 10000 });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.status).toBe(0);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    }, 20000);
    it('returns a targeted web-view snapshot and a sanitized WebKit failure through the capture bridge', () => {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-snapshot-bridge-'));
        const source = path.join(root, 'test.m'), executable = path.join(root, 'test');
        fs.writeFileSync(source, `#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>
static NSString *reply;
static BOOL failSnapshot;
@interface TestFrame : NSObject @end
@implementation TestFrame
-(BOOL)isMainFrame { return YES; }
@end
@interface TestWindow : NSObject @end
@implementation TestWindow
-(BOOL)isVisible { return YES; }
-(BOOL)isMiniaturized { return NO; }
@end
@interface TestView : NSObject @end
@implementation TestView
-(id)window { return [TestWindow new]; }
-(NSURL *)URL { return [NSURL URLWithString:@"http://localhost/streamView.html"]; }
-(void)takeSnapshotWithConfiguration:(id)config completionHandler:(void (^)(NSImage *, NSError *))done {
 if (failSnapshot) { done(nil, [NSError errorWithDomain:WKErrorDomain code:WKErrorUnknown userInfo:@{NSLocalizedDescriptionKey:@"private path"}]); return; }
 NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:2 pixelsHigh:2 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
 NSImage *image = [[NSImage alloc] initWithSize:NSMakeSize(2,2)]; [image addRepresentation:bitmap]; done(image, nil);
}
-(void)evaluateJavaScript:(NSString *)script completionHandler:(id)handler { reply = script; }
@end
@interface TestMessage : NSObject @end
@implementation TestMessage
-(id)frameInfo { return [TestFrame new]; }
-(id)webView { return [TestView new]; }
-(NSString *)name { return @"flowCaptureOverlay"; }
-(id)body { return @"11111111-1111-4111-8111-111111111111"; }
@end
int main(void) { @autoreleasepool {
 id handler = [NSClassFromString(@"FlowResizeModeHandler") new];
 ((void (*)(id, SEL, id, id))objc_msgSend)(handler, @selector(userContentController:didReceiveScriptMessage:), nil, [TestMessage new]);
 if (![reply containsString:@"flow-overlay-snapshot"] || ![reply containsString:@"iVBOR"]) return 1;
 failSnapshot = YES;
 ((void (*)(id, SEL, id, id))objc_msgSend)(handler, @selector(userContentController:didReceiveScriptMessage:), nil, [TestMessage new]);
 return [reply containsString:@"WebKit code 1"] && ![reply containsString:@"private path"] ? 0 : 2;
} }
`);
        try {
            const compile = spawnSync('clang', ['-fobjc-arc', '-framework', 'AppKit', '-framework', 'WebKit', path.join(__dirname, 'mac-window.m'), source, '-o', executable], { encoding: 'utf8' });
            expect(compile.status).toBe(0);
            // ============================================================================
            // ACT
            // ============================================================================
            const result = spawnSync(executable, [], { encoding: 'utf8', timeout: 10000 });
            // ============================================================================
            // ASSERT
            // ============================================================================
            expect(result.status).toBe(0);
        } finally { fs.rmSync(root, { recursive: true, force: true }); }
    }, 20000);
});
