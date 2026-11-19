#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <UserNotifications/UserNotifications.h>
#include <signal.h>
#include <unistd.h>
#import <objc/runtime.h>
#import <objc/message.h>

static WKWebView *findWebView(NSView *view) {
    if ([view isKindOfClass:[WKWebView class]]) return (WKWebView *)view;
    for (NSView *child in view.subviews) { WKWebView *found = findWebView(child); if (found) return found; }
    return nil;
}

// Neutralino's close delegate synchronously dispatches to the main queue even
// when AppKit invokes it there. Route close requests to the existing cleanup.
static BOOL flowWindowShouldClose(id delegate, SEL selector, id sender) {
    if ([sender isKindOfClass:[NSWindow class]]) {
        WKWebView *view = findWebView([(NSWindow *)sender contentView]);
        if (view) {
            [view evaluateJavaScript:@"window.__flowNativeQuit && window.__flowNativeQuit()" completionHandler:^(id result, NSError *error) { if (error) NSBeep(); }];
            return NO;
        }
    }
    struct objc_super parent = { delegate, class_getSuperclass(object_getClass(delegate)) };
    return ((BOOL (*)(struct objc_super *, SEL, id))objc_msgSendSuper)(&parent, selector, sender);
}

static void (*originalSetDelegate)(id, SEL, id);
static void flowSetDelegate(id window, SEL selector, id delegate) {
    if (delegate && [delegate respondsToSelector:@selector(windowShouldClose:)]) {
        Class base = object_getClass(delegate);
        if ([NSStringFromClass(base) hasPrefix:@"FlowClose_"]) { originalSetDelegate(window, selector, delegate); return; }
        NSString *name = [@"FlowClose_" stringByAppendingString:NSStringFromClass(base)];
        Class subclass = NSClassFromString(name);
        if (!subclass) {
            subclass = objc_allocateClassPair(base, name.UTF8String, 0);
            if (subclass) {
                Method method = class_getInstanceMethod(base, @selector(windowShouldClose:));
                class_addMethod(subclass, @selector(windowShouldClose:), (IMP)flowWindowShouldClose, method_getTypeEncoding(method));
                objc_registerClassPair(subclass);
            }
        }
        if (subclass) object_setClass(delegate, subclass);
    }
    originalSetDelegate(window, selector, delegate);
}

@interface FlowMenu : NSObject <WKScriptMessageHandler, UNUserNotificationCenterDelegate>
@property NSMenuItem *signIn;
@property NSArray<NSMenuItem *> *commands;
@property BOOL publicationTickPending;
@property (weak) WKWebView *notificationView;
@end
@implementation FlowMenu
- (void)notificationReply:(NSString *)identifier status:(NSString *)status view:(WKWebView *)view {
    NSData *json = [NSJSONSerialization dataWithJSONObject:@[identifier, status] options:NSJSONWritingFragmentsAllowed error:nil];
    NSString *args = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    dispatch_async(dispatch_get_main_queue(), ^{ [view evaluateJavaScript:[NSString stringWithFormat:@"window.__flowNotificationResult && window.__flowNotificationResult(...%@)", args] completionHandler:nil]; });
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)center willPresentNotification:(UNNotification *)notification withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completionHandler {
    completionHandler(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionSound);
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.name isEqualToString:@"flowNotifications"] || !message.frameInfo.mainFrame || ![message.body isKindOfClass:NSDictionary.class]) return;
    NSDictionary *body = message.body;
    NSString *identifier = body[@"id"], *title = body[@"title"], *text = body[@"body"];
    if (![identifier isKindOfClass:NSString.class] || ![[NSUUID alloc] initWithUUIDString:identifier] || ![title isKindOfClass:NSString.class] || ![text isKindOfClass:NSString.class] || title.length > 512 || text.length > 16384) return;
    WKWebView *view = message.webView;
    UNUserNotificationCenter *center;
    @try { center = UNUserNotificationCenter.currentNotificationCenter; }
    @catch (NSException *exception) { [self notificationReply:identifier status:@"error" view:view]; return; }
    [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound completionHandler:^(BOOL granted, NSError *error) {
        if (error) { [self notificationReply:identifier status:@"error" view:view]; return; }
        if (!granted) { [self notificationReply:identifier status:@"denied" view:view]; return; }
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            if (settings.authorizationStatus == UNAuthorizationStatusDenied || settings.alertSetting == UNNotificationSettingDisabled) { [self notificationReply:identifier status:@"denied" view:view]; return; }
            UNMutableNotificationContent *content = [UNMutableNotificationContent new];
            content.title = title; content.body = text; content.sound = UNNotificationSound.defaultSound;
            UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
            [center addNotificationRequest:request withCompletionHandler:^(NSError *sendError) { [self notificationReply:identifier status:sendError ? @"error" : @"sent" view:view]; }];
        }];
    }];
}
- (WKWebView *)webView {
    for (NSWindow *window in NSApp.windows) { WKWebView *view = findWebView(window.contentView); if (view) return view; }
    return nil;
}
- (void)command:(NSMenuItem *)item {
    WKWebView *view = [self webView];
    if (!view) { NSBeep(); return; }
    NSString *source = [NSString stringWithFormat:@"window.__flowMenuCommand && window.__flowMenuCommand('%@')", item.representedObject];
    [view evaluateJavaScript:source completionHandler:^(id result, NSError *error) { if (error) NSBeep(); }];
}
- (void)nativeQuit {
    WKWebView *view = [self webView];
    if (!view) { NSBeep(); return; }
    [view evaluateJavaScript:@"window.__flowNativeQuit && window.__flowNativeQuit()" completionHandler:^(id result, NSError *error) { if (error) NSBeep(); }];
}
- (NSMenuItem *)item:(NSString *)title action:(NSString *)action {
    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:title action:@selector(command:) keyEquivalent:@""];
    item.target = self; item.representedObject = action; return item;
}
- (void)install {
    NSMenu *bar = NSApp.mainMenu;
    if (!bar || [bar itemWithTag:731824]) return;
    NSMenuItem *root = [[NSMenuItem alloc] initWithTitle:@"Entropia Flow" action:nil keyEquivalent:@""];
    root.tag = 731824;
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Entropia Flow"];
    NSMenuItem *newWindow = [self item:@"New Window" action:@"NEW"];
    NSMenuItem *settings = [self item:@"Settings" action:@"SETTINGS"];
    self.signIn = [self item:@"Sign in" action:@"SIGN_IN"];
    NSMenuItem *version = [self item:@"Version" action:@"VERSION"];
    NSMenuItem *exit = [self item:@"Exit" action:@"QUIT"];
    self.commands = @[newWindow, settings, self.signIn, version, exit];
    for (NSMenuItem *item in self.commands) { item.enabled = NO; [menu addItem:item]; }
    menu.autoenablesItems = NO; root.submenu = menu; [bar addItem:root];
    NSMenuItem *editRoot = [[NSMenuItem alloc] initWithTitle:@"Edit" action:nil keyEquivalent:@""];
    NSMenu *edit = [[NSMenu alloc] initWithTitle:@"Edit"];
    [edit addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit addItem:[NSMenuItem separatorItem]];
    [edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    editRoot.submenu = edit; [bar addItem:editRoot];
}
- (void)publicationTick:(NSTimer *)timer {
    if (![NSBundle.mainBundle.bundleIdentifier isEqualToString:@"com.entropia.flow.macdev"] || self.publicationTickPending) return;
    WKWebView *view = [self webView];
    if (!view) return;
    self.publicationTickPending = YES;
    [view evaluateJavaScript:@"window.__flowNativePublicationTick && window.__flowNativePublicationTick()" completionHandler:^(id value, NSError *error) {
        self.publicationTickPending = NO;
    }];
}
- (void)refresh:(NSTimer *)timer {
    [self install];
    if ([NSBundle.mainBundle.bundleIdentifier hasPrefix:@"com.entropia.flow.macdev.overlay."]) {
        for (NSWindow *window in NSApp.windows) {
            if (findWebView(window.contentView) && window.title.length) {
                NSMenuItem *applicationMenu = NSApp.mainMenu.itemArray.firstObject;
                if (applicationMenu && ![applicationMenu.title isEqualToString:window.title]) applicationMenu.title = window.title;
                break;
            }
        }
    }
    WKWebView *view = [self webView];
    if (!view) { for (NSMenuItem *item in self.commands) item.enabled = NO; return; }
    if ([NSBundle.mainBundle.bundleIdentifier isEqualToString:@"com.entropia.flow.macdev"] && self.notificationView != view) {
        [view.configuration.userContentController addScriptMessageHandler:self name:@"flowNotifications"];
        self.notificationView = view;
        @try { UNUserNotificationCenter.currentNotificationCenter.delegate = self; } @catch (NSException *exception) { /* Report failure when a notification is requested. */ }
    }
    [view evaluateJavaScript:@"window.__flowMenuState || null" completionHandler:^(id value, NSError *error) {
        NSDictionary *state = [value isKindOfClass:[NSDictionary class]] ? value : @{};
        BOOL available = [state[@"available"] boolValue];
        for (NSMenuItem *item in self.commands) item.enabled = available;
        self.signIn.hidden = !available || ![state[@"signIn"] boolValue];
    }];
}
@end

static FlowMenu *flowController;
static void flowTerminate(id app, SEL selector, id sender) {
    if (flowController) [flowController nativeQuit];
    else NSBeep();
}

__attribute__((constructor)) static void flowMenuStart(void) {
    Method setDelegate = class_getInstanceMethod([NSWindow class], @selector(setDelegate:));
    originalSetDelegate = (void (*)(id, SEL, id))method_setImplementation(setDelegate, (IMP)flowSetDelegate);
    // Shared client cleanup finishes before SIGUSR1. Neutralino's process
    // finalizer drains an invalid tray pool, so bypass finalizers on exit.
    signal(SIGUSR1, SIG_IGN);
    static dispatch_source_t shutdownSource;
    shutdownSource = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, SIGUSR1, 0, dispatch_get_main_queue());
    dispatch_source_set_event_handler(shutdownSource, ^{ _exit(0); });
    dispatch_resume(shutdownSource);
    dispatch_async(dispatch_get_main_queue(), ^{
        flowController = [FlowMenu new];
        // Neutralino installs its own SIGINT/SIGTERM handlers during startup.
        // Replace them once its main loop is running and route shutdown through
        // the client before using SIGUSR1 to exit without its unsafe cleanup.
        static dispatch_source_t interruptSource, terminateSource;
        signal(SIGINT, SIG_IGN);
        signal(SIGTERM, SIG_IGN);
        interruptSource = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, SIGINT, 0, dispatch_get_main_queue());
        terminateSource = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, SIGTERM, 0, dispatch_get_main_queue());
        dispatch_source_set_event_handler(interruptSource, ^{ [flowController nativeQuit]; });
        dispatch_source_set_event_handler(terminateSource, ^{ [flowController nativeQuit]; });
        dispatch_resume(interruptSource);
        dispatch_resume(terminateSource);
        Method terminate = class_getInstanceMethod([NSApplication class], @selector(terminate:));
        class_replaceMethod([NSApplication class], @selector(terminate:), (IMP)flowTerminate, method_getTypeEncoding(terminate));
        [NSTimer scheduledTimerWithTimeInterval:0.5 target:flowController selector:@selector(refresh:) userInfo:nil repeats:YES];
        if ([NSBundle.mainBundle.bundleIdentifier isEqualToString:@"com.entropia.flow.macdev"]) {
            // Background timer delivery is required for stream publication, but
            // the activity still permits the machine to sleep while idle.
            static id publicationActivity;
            publicationActivity = [[NSProcessInfo processInfo] beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep reason:@"Continuous stream publication"];
            NSTimer *ticker = [NSTimer timerWithTimeInterval:0.025 target:flowController selector:@selector(publicationTick:) userInfo:nil repeats:YES];
            [NSRunLoop.mainRunLoop addTimer:ticker forMode:NSRunLoopCommonModes];
        }
    });
}
