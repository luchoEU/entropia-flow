#import <AppKit/AppKit.h>
#import "mac-bundle.h"
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#include <unistd.h>

NSRect FlowFitFrame(NSRect frame, NSArray<NSValue *> *screens) {
    if (!screens.count) return frame;
    NSRect best = screens.firstObject.rectValue;
    CGFloat area = 0;
    for (NSValue *value in screens) {
        NSRect rect = value.rectValue, intersection = NSIntersectionRect(frame, rect);
        CGFloat candidate = intersection.size.width * intersection.size.height;
        if (candidate > area) { area = candidate; best = rect; }
    }
    frame.size.width = MIN(frame.size.width, best.size.width);
    frame.size.height = MIN(frame.size.height, best.size.height);
    BOOL visible = NO;
    for (NSValue *value in screens) {
        if (!NSIsEmptyRect(NSIntersectionRect(frame, value.rectValue))) { visible = YES; break; }
    }
    if (!visible) {
        frame.origin.x = MIN(MAX(frame.origin.x, NSMinX(best)), NSMaxX(best) - frame.size.width);
        frame.origin.y = MIN(MAX(frame.origin.y, NSMinY(best)), NSMaxY(best) - frame.size.height);
    }
    return frame;
}

BOOL FlowIsBackgroundWindow(NSString *bundle, NSString *title, BOOL hasWebView) {
    return hasWebView && FlowIsMainBundle(bundle) && [title isEqualToString:@"Entropia Flow"];
}
BOOL FlowCanToggleStyle(NSWindowStyleMask style) { return (style & NSWindowStyleMaskResizable) != 0; }
BOOL FlowCanConstrainStyle(NSWindowStyleMask style) { return (style & (NSWindowStyleMaskTitled | NSWindowStyleMaskResizable)) != 0; }
BOOL FlowShouldClearSavedFrame(BOOL inLiveResize, BOOL adjusting) { return inLiveResize && !adjusting; }
BOOL FlowIsFullScreenFrame(NSRect frame, NSRect screen) { return frame.size.width >= screen.size.width - 1 && frame.size.height >= screen.size.height - 1; }
BOOL FlowShouldMaximize(NSSize current, NSSize original) { return fabs(current.width - original.width) <= 1 && fabs(current.height - original.height) <= 1; }
NSSize FlowOverlayToggleSize(NSSize current, NSSize original, NSSize *previous) {
    if (!FlowShouldMaximize(current, original)) { *previous = current; return original; }
    return previous->width > 0 && previous->height > 0 ? *previous : original;
}
NSSize FlowLiveResizeAspect(BOOL scale, NSSize size) { return scale && size.width > 0 && size.height > 0 ? size : NSZeroSize; }
NSRect FlowResizeFromTopLeft(NSRect frame, NSSize size, NSArray<NSValue *> *screens) {
    CGFloat top = NSMaxY(frame);
    frame.size = size;
    frame = FlowFitFrame(frame, screens);
    frame.origin.y = top - frame.size.height;
    return FlowFitFrame(frame, screens);
}
void FlowBeginResizeConstraint(id window, BOOL scale, NSSize size) {
    NSSize aspect = FlowLiveResizeAspect(scale, size);
    if (!NSEqualSizes(aspect, NSZeroSize)) [window setContentAspectRatio:aspect];
}
void FlowEndResizeConstraint(id window, BOOL scale) {
    if (scale) [window setContentResizeIncrements:NSMakeSize(1, 1)];
}

#ifndef FLOW_WINDOW_TEST
static NSArray<NSValue *> *FlowScreens(void) {
    NSMutableArray *screens = [NSMutableArray array];
    for (NSScreen *screen in NSScreen.screens) [screens addObject:[NSValue valueWithRect:screen.frame]];
    return screens;
}
static const void *FlowFullFrameKey = &FlowFullFrameKey;
static const void *FlowScaleResizeKey = &FlowScaleResizeKey;
static const void *FlowActiveAspectKey = &FlowActiveAspectKey;
static const void *FlowOpeningFrameKey = &FlowOpeningFrameKey;
static const void *FlowNaturalSizeKey = &FlowNaturalSizeKey;

@interface FlowResizeModeHandler : NSObject <WKScriptMessageHandler>
@end
@implementation FlowResizeModeHandler
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (!message.frameInfo.mainFrame) return;
    NSWindow *window = message.webView.window;
    if (!window) return;
    if ([message.name isEqualToString:@"flowCloseStalledOverlay"]) {
        NSString *bundle = NSBundle.mainBundle.bundleIdentifier;
        if (!FlowIsOverlayBundle(bundle) || ![message.webView.URL.path isEqualToString:@"/streamView.html"] || ![message.body isEqual:@"close"]) return;
        [window orderOut:nil];
        _exit(0);
    }
    if ([message.name isEqualToString:@"flowCaptureOverlay"]) {
        NSString *token = [message.body isKindOfClass:NSString.class] ? message.body : nil;
        NSUUID *uuid = token ? [[NSUUID alloc] initWithUUIDString:token] : nil;
        if (!uuid || ![message.webView.URL.path hasSuffix:@"/streamView.html"]) return;
        WKWebView *webView = message.webView;
        void (^reply)(NSString *, NSString *) = ^(NSString *data, NSString *error) {
            NSDictionary *detail = @{ @"token": token, @"data": data ?: @"", @"error": error ?: @"" };
            NSData *json = [NSJSONSerialization dataWithJSONObject:detail options:0 error:nil];
            if (!json) return;
            NSString *value = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
            [webView evaluateJavaScript:[NSString stringWithFormat:@"window.dispatchEvent(new CustomEvent('flow-overlay-snapshot',{detail:%@}))", value] completionHandler:nil];
        };
        if (!window.visible || window.miniaturized) { reply(nil, @"Overlay window is not visible."); return; }
        WKSnapshotConfiguration *config = [WKSnapshotConfiguration new];
        [webView takeSnapshotWithConfiguration:config completionHandler:^(NSImage *image, NSError *error) {
            if (!image || error) {
                NSString *reason = @"Overlay WebKit snapshot failed.";
                if ([error.domain isEqualToString:WKErrorDomain] && error.code >= 0 && error.code <= 9999)
                    reason = [NSString stringWithFormat:@"Overlay WebKit snapshot failed (WebKit code %ld).", (long)error.code];
                reply(nil, reason); return;
            }
            NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithData:image.TIFFRepresentation];
            NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
            if (!png.length || png.length > 8 * 1024 * 1024) { reply(nil, @"Overlay image is unavailable or too large."); return; }
            reply([png base64EncodedStringWithOptions:0], nil);
        }];
        return;
    }
    if ([message.name isEqualToString:@"flowResizeFromTopLeft"] && [message.body isKindOfClass:NSDictionary.class]) {
        NSDictionary *body = message.body;
        if (![body[@"width"] isKindOfClass:NSNumber.class] || ![body[@"height"] isKindOfClass:NSNumber.class]) return;
        CGFloat width = [body[@"width"] doubleValue], height = [body[@"height"] doubleValue];
        if (!isfinite(width) || !isfinite(height) || width <= 0 || height <= 0) return;
        [window setFrame:FlowResizeFromTopLeft(window.frame, NSMakeSize(width, height), FlowScreens()) display:YES];
        return;
    }
    if ([message.name isEqualToString:@"flowOriginalSize"] && [message.body isKindOfClass:NSDictionary.class]) {
        NSDictionary *body = message.body;
        if (![body[@"width"] isKindOfClass:NSNumber.class] || ![body[@"height"] isKindOfClass:NSNumber.class]) return;
        CGFloat width = [body[@"width"] doubleValue], height = [body[@"height"] doubleValue];
        if (!isfinite(width) || !isfinite(height) || width <= 0 || height <= 0) return;
        if ([body[@"kind"] isEqual:@"opening"]) objc_setAssociatedObject(window, FlowOpeningFrameKey, [NSValue valueWithSize:NSMakeSize(width, height)], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        else if ([body[@"kind"] isEqual:@"natural"]) objc_setAssociatedObject(window, FlowNaturalSizeKey, [NSValue valueWithSize:NSMakeSize(width, height)], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        return;
    }
    if (![message.body isKindOfClass:NSString.class]) return;
    if (![message.body isEqualToString:@"scale"] && ![message.body isEqualToString:@"reflow"]) return;
    objc_setAssociatedObject(window, FlowScaleResizeKey, @([message.body isEqualToString:@"scale"]), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}
@end

@interface WKWebView (FlowResizeMode)
- (instancetype)flow_initWithFrame:(NSRect)frame configuration:(WKWebViewConfiguration *)configuration;
@end
@implementation WKWebView (FlowResizeMode)
- (instancetype)flow_initWithFrame:(NSRect)frame configuration:(WKWebViewConfiguration *)configuration {
    static FlowResizeModeHandler *handler;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ handler = [FlowResizeModeHandler new]; });
    [configuration.userContentController removeScriptMessageHandlerForName:@"flowResizeMode"];
    [configuration.userContentController addScriptMessageHandler:handler name:@"flowResizeMode"];
    [configuration.userContentController removeScriptMessageHandlerForName:@"flowOriginalSize"];
    [configuration.userContentController addScriptMessageHandler:handler name:@"flowOriginalSize"];
    [configuration.userContentController removeScriptMessageHandlerForName:@"flowResizeFromTopLeft"];
    [configuration.userContentController addScriptMessageHandler:handler name:@"flowResizeFromTopLeft"];
    [configuration.userContentController removeScriptMessageHandlerForName:@"flowCaptureOverlay"];
    [configuration.userContentController addScriptMessageHandler:handler name:@"flowCaptureOverlay"];
    [configuration.userContentController removeScriptMessageHandlerForName:@"flowCloseStalledOverlay"];
    [configuration.userContentController addScriptMessageHandler:handler name:@"flowCloseStalledOverlay"];
    return [self flow_initWithFrame:frame configuration:configuration];
}
@end

static BOOL FlowContainsWebView(NSView *view) {
    if ([view isKindOfClass:WKWebView.class]) return YES;
    for (NSView *child in view.subviews) if (FlowContainsWebView(child)) return YES;
    return NO;
}
@interface NSWindow (FlowBackground)
- (void)flow_orderFront:(id)sender;
- (void)flow_makeKeyAndOrderFront:(id)sender;
- (void)flow_orderFrontRegardless;
@end
@implementation NSWindow (FlowBackground)
- (BOOL)flow_isBackgroundWindow { return FlowIsBackgroundWindow(NSBundle.mainBundle.bundleIdentifier, self.title, FlowContainsWebView(self.contentView)); }
- (void)flow_orderFront:(id)sender { if (![self flow_isBackgroundWindow]) [self flow_orderFront:sender]; }
- (void)flow_makeKeyAndOrderFront:(id)sender { if (![self flow_isBackgroundWindow]) [self flow_makeKeyAndOrderFront:sender]; }
- (void)flow_orderFrontRegardless { if (![self flow_isBackgroundWindow]) [self flow_orderFrontRegardless]; }
@end

@interface NSWindow (FlowBounds)
- (void)flow_setFrame:(NSRect)frame display:(BOOL)display;
- (void)flow_setFrame:(NSRect)frame display:(BOOL)display animate:(BOOL)animate;
- (NSRect)flow_constrainFrameRect:(NSRect)frame toScreen:(NSScreen *)screen;
@end
@implementation NSWindow (FlowBounds)
- (void)flow_setFrame:(NSRect)frame display:(BOOL)display {
    if (!FlowCanConstrainStyle(self.styleMask)) { [self flow_setFrame:frame display:display]; return; }
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self setFrame:frame display:display]; });
        return;
    }
    [self flow_setFrame:FlowFitFrame(frame, FlowScreens()) display:display];
}
- (void)flow_setFrame:(NSRect)frame display:(BOOL)display animate:(BOOL)animate {
    if (!FlowCanConstrainStyle(self.styleMask)) { [self flow_setFrame:frame display:display animate:animate]; return; }
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self setFrame:frame display:display animate:animate]; });
        return;
    }
    [self flow_setFrame:FlowFitFrame(frame, FlowScreens()) display:display animate:animate];
}
- (NSRect)flow_constrainFrameRect:(NSRect)frame toScreen:(NSScreen *)screen {
    NSScreen *target = screen ?: self.screen ?: NSScreen.screens.firstObject;
    if ([objc_getAssociatedObject(self, FlowFullFrameKey) boolValue] ||
        (FlowCanConstrainStyle(self.styleMask) && target && FlowIsFullScreenFrame(frame, target.frame))) return FlowFitFrame(frame, FlowScreens());
    return [self flow_constrainFrameRect:frame toScreen:screen];
}
@end

void FlowSetFullFrame(NSWindow *window) {
    NSScreen *screen = window.screen ?: NSScreen.screens.firstObject;
    if (!screen) return;
    objc_setAssociatedObject(window, FlowFullFrameKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [window setFrame:screen.frame display:YES];
    objc_setAssociatedObject(window, FlowFullFrameKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

@interface FlowWindowController : NSObject
@property NSMapTable<NSWindow *, NSValue *> *previousFrames;
@property BOOL adjusting;
@end
@implementation FlowWindowController
- (instancetype)init { if ((self = [super init])) _previousFrames = [NSMapTable weakToStrongObjectsMapTable]; return self; }
- (void)fit:(NSWindow *)window {
    if (![NSThread isMainThread]) { dispatch_async(dispatch_get_main_queue(), ^{ [self fit:window]; }); return; }
    if (self.adjusting || !window || !window.isVisible || !FlowCanConstrainStyle(window.styleMask)) return;
    if (!objc_getAssociatedObject(window, FlowOpeningFrameKey)) objc_setAssociatedObject(window, FlowOpeningFrameKey, [NSValue valueWithSize:window.frame.size], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    NSRect frame = FlowFitFrame(window.frame, FlowScreens());
    if (!NSEqualRects(frame, window.frame)) {
        self.adjusting = YES; [window setFrame:frame display:YES]; self.adjusting = NO;
    }
}
- (void)changed:(NSNotification *)note { [self fit:note.object]; }
- (void)screensChanged:(NSNotification *)note { for (NSWindow *window in NSApp.windows) [self fit:window]; }
- (void)resized:(NSNotification *)note {
    if (![NSThread isMainThread]) { dispatch_async(dispatch_get_main_queue(), ^{ [self resized:note]; }); return; }
    NSWindow *window = note.object;
    if (FlowShouldClearSavedFrame(window.inLiveResize, self.adjusting)) [self.previousFrames removeObjectForKey:window];
    [self fit:note.object];
}
- (void)notifyResize:(NSNotification *)note active:(BOOL)active {
    NSWindow *window = note.object;
    NSMutableArray<NSView *> *views = [NSMutableArray array];
    if (window.contentView) [views addObject:window.contentView];
    while (views.count) {
        NSView *view = views.lastObject; [views removeLastObject];
        if ([view isKindOfClass:WKWebView.class]) {
            NSString *script = [NSString stringWithFormat:@"window.dispatchEvent(new CustomEvent('flow-native-resize', {detail:%@}))", active ? @"true" : @"false"];
            [(WKWebView *)view evaluateJavaScript:script completionHandler:nil];
        }
        [views addObjectsFromArray:view.subviews];
    }
}
- (void)resizeStarted:(NSNotification *)note {
    NSWindow *window = note.object;
    NSSize size = [window contentRectForFrameRect:window.frame].size;
    BOOL scale = [objc_getAssociatedObject(window, FlowScaleResizeKey) boolValue] && size.width > 0 && size.height > 0;
    objc_setAssociatedObject(window, FlowActiveAspectKey, @(scale), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    FlowBeginResizeConstraint(window, scale, size);
    [self notifyResize:note active:YES];
}
- (void)resizeEnded:(NSNotification *)note {
    NSWindow *window = note.object;
    FlowEndResizeConstraint(window, [objc_getAssociatedObject(window, FlowActiveAspectKey) boolValue]);
    objc_setAssociatedObject(window, FlowActiveAspectKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [self notifyResize:note active:NO];
}
- (void)notifySizeChoice:(NSWindow *)window original:(BOOL)original {
    NSSize size = [window contentRectForFrameRect:window.frame].size;
    NSSize natural = [objc_getAssociatedObject(window, FlowNaturalSizeKey) sizeValue];
    CGFloat scale = natural.width > 0 ? size.width / natural.width : 1;
    NSMutableArray<NSView *> *views = [NSMutableArray array];
    if (window.contentView) [views addObject:window.contentView];
    while (views.count) {
        NSView *view = views.lastObject; [views removeLastObject];
        if ([view isKindOfClass:WKWebView.class]) {
            NSString *script = [NSString stringWithFormat:@"window.dispatchEvent(new CustomEvent('flow-native-size-choice', {detail:{width:%.8f,height:%.8f,original:%@,scale:%.8f}}))", size.width, size.height, original ? @"true" : @"false", scale];
            [(WKWebView *)view evaluateJavaScript:script completionHandler:nil];
        }
        [views addObjectsFromArray:view.subviews];
    }
}
- (NSEvent *)event:(NSEvent *)event {
    NSWindow *window = event.window;
    if (!window || event.clickCount != 2 || !FlowCanToggleStyle(window.styleMask)) return event;
    NSPoint p = event.locationInWindow; NSSize size = window.frame.size; CGFloat margin = 6;
    if (!(p.x <= margin || p.x >= size.width - margin || p.y <= margin || p.y >= size.height - margin)) return event;
    NSValue *natural = objc_getAssociatedObject(window, FlowNaturalSizeKey);
    NSValue *opening = objc_getAssociatedObject(window, FlowOpeningFrameKey);
    NSRect target = window.frame;
    if ([objc_getAssociatedObject(window, FlowScaleResizeKey) boolValue] && natural) {
        NSRect content = [window contentRectForFrameRect:window.frame];
        content.size = natural.sizeValue;
        target.size = [window frameRectForContentRect:content].size;
    } else if (opening) target.size = opening.sizeValue;
    target.origin.y = NSMaxY(window.frame) - target.size.height;
    target = FlowFitFrame(target, FlowScreens());
    BOOL atOriginal = FlowShouldMaximize(window.frame.size, target.size);
    BOOL overlay = objc_getAssociatedObject(window, FlowScaleResizeKey) != nil;
    if (overlay) {
        NSSize previous = [[self.previousFrames objectForKey:window] sizeValue];
        target.size = FlowOverlayToggleSize(window.frame.size, target.size, &previous);
        if (previous.width > 0 && previous.height > 0) [self.previousFrames setObject:[NSValue valueWithSize:previous] forKey:window];
        target = FlowResizeFromTopLeft(window.frame, target.size, FlowScreens());
    }
    NSNotification *note = [NSNotification notificationWithName:@"FlowToggleResize" object:window];
    [self notifyResize:note active:YES];
    self.adjusting = YES; if (!overlay && atOriginal) FlowSetFullFrame(window); else [window setFrame:target display:YES]; self.adjusting = NO;
    [self notifySizeChoice:window original:!atOriginal];
    [self notifyResize:note active:NO];
    return nil;
}
@end

// A spare window belongs to a hidden application until the page releases it by
// setting a marker title. Neutralino orders windows front even when hidden.
static BOOL flowSpareHeld;
static id flowSpareActivity;
static void (*originalSetTitle)(id, SEL, NSString *);
static BOOL (*originalSetPolicy)(id, SEL, NSApplicationActivationPolicy);
static void (*originalOrderFront)(id, SEL, id);
static void (*originalMakeKey)(id, SEL, id);
static void (*originalRegardless)(id, SEL);
static BOOL flowSetPolicy(id app, SEL selector, NSApplicationActivationPolicy policy) {
    return originalSetPolicy(app, selector, flowSpareHeld ? NSApplicationActivationPolicyAccessory : policy);
}
static void flowSpareOrderFront(id window, SEL selector, id sender) { if (!flowSpareHeld) originalOrderFront(window, selector, sender); }
static void flowSpareMakeKey(id window, SEL selector, id sender) { if (!flowSpareHeld) originalMakeKey(window, selector, sender); }
static void flowSpareRegardless(id window, SEL selector) { if (!flowSpareHeld) originalRegardless(window, selector); }
static void flowSetTitle(id window, SEL selector, NSString *title) {
    if (flowSpareHeld && [title isEqualToString:@"Entropia Flow Spare Show"]) {
        flowSpareHeld = NO;
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        [NSApp activateIgnoringOtherApps:YES];
        if (flowSpareActivity) [NSProcessInfo.processInfo endActivity:flowSpareActivity];
        flowSpareActivity = nil;
        return;
    }
    originalSetTitle(window, selector, title);
}
BOOL FlowIsSpareArguments(NSArray<NSString *> *arguments) {
    for (NSString *argument in arguments) if ([argument hasPrefix:@"--url="] && [argument hasSuffix:@"&spare=1"]) return YES;
    return NO;
}
static IMP flowReplace(Class type, SEL selector, IMP replacement) {
    Method method = class_getInstanceMethod(type, selector);
    IMP original = method_getImplementation(method);
    // Adds to the subclass when the method is inherited, leaving the superclass alone.
    class_replaceMethod(type, selector, replacement, method_getTypeEncoding(method));
    return original;
}
static void flowHoldSpare(void) {
    flowSpareHeld = YES;
    originalSetPolicy = (BOOL (*)(id, SEL, NSApplicationActivationPolicy))flowReplace(NSApplication.class, @selector(setActivationPolicy:), (IMP)flowSetPolicy);
    originalSetTitle = (void (*)(id, SEL, NSString *))flowReplace(NSWindow.class, @selector(setTitle:), (IMP)flowSetTitle);
    originalOrderFront = (void (*)(id, SEL, id))flowReplace(NSWindow.class, @selector(orderFront:), (IMP)flowSpareOrderFront);
    originalMakeKey = (void (*)(id, SEL, id))flowReplace(NSWindow.class, @selector(makeKeyAndOrderFront:), (IMP)flowSpareMakeKey);
    originalRegardless = (void (*)(id, SEL))flowReplace(NSWindow.class, @selector(orderFrontRegardless), (IMP)flowSpareRegardless);
    // Keeps App Nap from delaying the request to appear.
    flowSpareActivity = [NSProcessInfo.processInfo beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep reason:@"Spare window"];
}

__attribute__((constructor)) static void flowWindowStart(void) {
    if (FlowIsSpareArguments(NSProcessInfo.processInfo.arguments)) flowHoldSpare();
    if (FlowIsMainBundle(NSBundle.mainBundle.bundleIdentifier)) {
        for (NSArray<NSString *> *pair in @[@[@"orderFront:", @"flow_orderFront:"], @[@"makeKeyAndOrderFront:", @"flow_makeKeyAndOrderFront:"], @[@"orderFrontRegardless", @"flow_orderFrontRegardless"]]) {
            Method original = class_getInstanceMethod(NSWindow.class, NSSelectorFromString(pair[0]));
            Method replacement = class_getInstanceMethod(NSWindow.class, NSSelectorFromString(pair[1]));
            if (original && replacement) method_exchangeImplementations(original, replacement);
        }
    }

    Method webInit = class_getInstanceMethod(WKWebView.class, @selector(initWithFrame:configuration:));
    Method flowWebInit = class_getInstanceMethod(WKWebView.class, @selector(flow_initWithFrame:configuration:));
    method_exchangeImplementations(webInit, flowWebInit);
    Method first = class_getInstanceMethod(NSWindow.class, @selector(setFrame:display:));
    Method replacement = class_getInstanceMethod(NSWindow.class, @selector(flow_setFrame:display:));
    method_exchangeImplementations(first, replacement);
    first = class_getInstanceMethod(NSWindow.class, @selector(constrainFrameRect:toScreen:));
    replacement = class_getInstanceMethod(NSWindow.class, @selector(flow_constrainFrameRect:toScreen:));
    method_exchangeImplementations(first, replacement);
    first = class_getInstanceMethod(NSWindow.class, @selector(setFrame:display:animate:));
    replacement = class_getInstanceMethod(NSWindow.class, @selector(flow_setFrame:display:animate:));
    method_exchangeImplementations(first, replacement);
    dispatch_async(dispatch_get_main_queue(), ^{
        static FlowWindowController *controller;
        controller = [FlowWindowController new];
        NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
        [center addObserver:controller selector:@selector(changed:) name:NSWindowDidMoveNotification object:nil];
        [center addObserver:controller selector:@selector(changed:) name:NSWindowDidChangeScreenNotification object:nil];
        [center addObserver:controller selector:@selector(resized:) name:NSWindowDidResizeNotification object:nil];
        [center addObserver:controller selector:@selector(resizeStarted:) name:NSWindowWillStartLiveResizeNotification object:nil];
        [center addObserver:controller selector:@selector(resizeEnded:) name:NSWindowDidEndLiveResizeNotification object:nil];
        [center addObserver:controller selector:@selector(screensChanged:) name:NSApplicationDidChangeScreenParametersNotification object:nil];
        [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown handler:^NSEvent *(NSEvent *event) { return [controller event:event]; }];
        [controller screensChanged:nil];
    });
}
#endif
