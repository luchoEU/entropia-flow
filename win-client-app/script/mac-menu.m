#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <UserNotifications/UserNotifications.h>
#include <signal.h>
#import <objc/runtime.h>

static WKWebView *findWebView(NSView *view) {
    if ([view isKindOfClass:[WKWebView class]]) return (WKWebView *)view;
    for (NSView *child in view.subviews) { WKWebView *found = findWebView(child); if (found) return found; }
    return nil;
}

// The hidden main page is the only one not opened for a visible window.
static BOOL isMainView(WKWebView *view) {
    NSString *path = view.URL.path;
    return [path isEqualToString:@"/mac-dev.html"] || [path isEqualToString:@"/index.html"];
}
static WKWebView *mainWebView(void) {
    for (NSWindow *window in NSApp.windows) { WKWebView *view = findWebView(window.contentView); if (view && isMainView(view)) return view; }
    return nil;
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
// Menu commands belong to the focused window; the main page handles them otherwise.
- (WKWebView *)webView {
    return findWebView(NSApp.keyWindow.contentView) ?: mainWebView();
}
- (void)command:(NSMenuItem *)item {
    WKWebView *view = [self webView];
    if (!view) { NSBeep(); return; }
    NSString *source = [NSString stringWithFormat:@"window.__flowMenuCommand && window.__flowMenuCommand('%@')", item.representedObject];
    [view evaluateJavaScript:source completionHandler:^(id result, NSError *error) { if (error) NSBeep(); }];
}
- (WKWebView *)mainView { return mainWebView(); }
// Quitting leaves the client, whichever window has the focus.
- (void)nativeQuit {
    WKWebView *view = [self mainView];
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
    if (self.publicationTickPending) return;
    WKWebView *view = mainWebView();
    if (!view) return;
    self.publicationTickPending = YES;
    [view evaluateJavaScript:@"window.__flowNativePublicationTick && window.__flowNativePublicationTick()" completionHandler:^(id value, NSError *error) {
        self.publicationTickPending = NO;
    }];
}
- (void)refresh:(NSTimer *)timer {
    [self install];
    WKWebView *view = [self webView];
    if (!view) { for (NSMenuItem *item in self.commands) item.enabled = NO; return; }
    WKWebView *main = mainWebView();
    if (main && self.notificationView != main) {
        [main.configuration.userContentController addScriptMessageHandler:self name:@"flowNotifications"];
        self.notificationView = main;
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

void flow_mac_menu_start(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        flowController = [FlowMenu new];
        // Route shutdown signals through the client's cleanup.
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
        // Background timer delivery is required for stream publication, but
        // the activity still permits the machine to sleep while idle.
        static id publicationActivity;
        publicationActivity = [[NSProcessInfo processInfo] beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep reason:@"Continuous stream publication"];
        NSTimer *ticker = [NSTimer timerWithTimeInterval:0.025 target:flowController selector:@selector(publicationTick:) userInfo:nil repeats:YES];
        [NSRunLoop.mainRunLoop addTimer:ticker forMode:NSRunLoopCommonModes];
    });
}
