#import <AppKit/AppKit.h>
#include <assert.h>

extern NSRect FlowFitFrame(NSRect frame, NSArray<NSValue *> *screens);
extern BOOL FlowIsBackgroundWindow(NSString *bundle, NSString *title, BOOL hasWebView);
extern BOOL FlowCanToggleStyle(NSWindowStyleMask style);
extern BOOL FlowCanConstrainStyle(NSWindowStyleMask style);
extern BOOL FlowShouldClearSavedFrame(BOOL inLiveResize, BOOL adjusting);
extern BOOL FlowIsFullScreenFrame(NSRect frame, NSRect screen);
extern NSSize FlowLiveResizeAspect(BOOL scale, NSSize contentSize);
extern void FlowBeginResizeConstraint(id window, BOOL scale, NSSize size);
extern void FlowEndResizeConstraint(id window, BOOL scale);
extern BOOL FlowShouldMaximize(NSSize current, NSSize original);
extern NSRect FlowResizeFromTopLeft(NSRect frame, NSSize size, NSArray<NSValue *> *screens);
extern NSSize FlowOverlayToggleSize(NSSize current, NSSize original, NSSize *previous);

@interface ResizeConstraintProbe : NSObject
@property (nonatomic) NSSize contentAspectRatio;
@property (nonatomic) NSSize contentResizeIncrements;
@property NSUInteger aspectWrites;
@property NSUInteger incrementWrites;
@end
@implementation ResizeConstraintProbe
- (void)setContentAspectRatio:(NSSize)value { _contentAspectRatio = value; _aspectWrites++; }
- (void)setContentResizeIncrements:(NSSize)value { _contentResizeIncrements = value; _incrementWrites++; }
@end

int main(void) {
    @autoreleasepool {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        NSArray<NSValue *> *screens = @[[NSValue valueWithRect:NSMakeRect(0, 0, 800, 600)], [NSValue valueWithRect:NSMakeRect(800, 0, 1200, 900)]];
        NSRect oversized = NSMakeRect(700, 0, 1800, 1100);
        NSRect offscreen = NSMakeRect(-2000, 0, 200, 200);
        NSRect tooTall = NSMakeRect(0, 0, 500, 1100);
        NSRect lostAfterShrink = NSMakeRect(0, -1000, 500, 1100);
        NSWindowStyleMask borderless = NSWindowStyleMaskBorderless | NSWindowStyleMaskResizable;
        // ============================================================================
        // ACT
        // ============================================================================
        BOOL hideMain = FlowIsBackgroundWindow(@"com.entropia.flow.macdev", @"Entropia Flow", YES);
        BOOL hideEditor = FlowIsBackgroundWindow(@"com.entropia.flow.macdev.editor.e123", @"Entropia Flow", YES);
        BOOL hideDialog = FlowIsBackgroundWindow(@"com.entropia.flow.macdev", @"Entropia Flow", NO);
        NSRect fitted = FlowFitFrame(oversized, screens);
        NSRect recovered = FlowFitFrame(offscreen, screens);
        NSRect fittedHeight = FlowFitFrame(tooTall, screens);
        NSRect fittedLost = FlowFitFrame(lostAfterShrink, screens);
        BOOL borderlessCanToggle = FlowCanToggleStyle(borderless);
        BOOL fixedCanToggle = FlowCanToggleStyle(NSWindowStyleMaskTitled);
        BOOL menuCanConstrain = FlowCanConstrainStyle(NSWindowStyleMaskBorderless);
        BOOL redrawClears = FlowShouldClearSavedFrame(NO, NO);
        BOOL dragClears = FlowShouldClearSavedFrame(YES, NO);
        BOOL toggleClears = FlowShouldClearSavedFrame(YES, YES);
        BOOL fullFrame = FlowIsFullScreenFrame(NSMakeRect(0, 0, 800, 600), screens.firstObject.rectValue);
        BOOL partialFrame = FlowIsFullScreenFrame(NSMakeRect(0, 0, 800, 500), screens.firstObject.rectValue);
        NSSize scaleAspect = FlowLiveResizeAspect(YES, NSMakeSize(640, 360));
        NSSize reflowAspect = FlowLiveResizeAspect(NO, NSMakeSize(640, 360));
        NSSize invalidAspect = FlowLiveResizeAspect(YES, NSMakeSize(0, 360));
        ResizeConstraintProbe *reflow = [ResizeConstraintProbe new];
        FlowBeginResizeConstraint(reflow, NO, NSMakeSize(640, 360));
        FlowEndResizeConstraint(reflow, NO);
        ResizeConstraintProbe *scale = [ResizeConstraintProbe new];
        FlowBeginResizeConstraint(scale, YES, NSMakeSize(640, 360));
        FlowEndResizeConstraint(scale, YES);
        BOOL fromManual = FlowShouldMaximize(NSMakeSize(600, 450), NSMakeSize(400, 300));
        BOOL fromOriginal = FlowShouldMaximize(NSMakeSize(400, 300), NSMakeSize(400, 300));
        BOOL fromMaximized = FlowShouldMaximize(NSMakeSize(1200, 900), NSMakeSize(400, 300));
        NSRect original = NSMakeRect(100, 200, 400, 300);
        NSRect reproduced = FlowFitFrame(NSMakeRect(100, 200, 500, 400), screens);
        NSRect resized = FlowResizeFromTopLeft(original, NSMakeSize(500, 400), screens);
        NSRect constrained = FlowResizeFromTopLeft(original, NSMakeSize(900, 700), @[screens.firstObject]);
        NSSize previous = NSZeroSize;
        NSSize firstToggle = FlowOverlayToggleSize(NSMakeSize(600, 450), NSMakeSize(400, 300), &previous);
        NSSize saved = previous;
        NSSize secondToggle = FlowOverlayToggleSize(firstToggle, NSMakeSize(400, 300), &previous);
        NSSize noPrevious = NSZeroSize;
        NSSize unchanged = FlowOverlayToggleSize(NSMakeSize(400, 300), NSMakeSize(400, 300), &noPrevious);
        NSSize newManual = FlowOverlayToggleSize(NSMakeSize(700, 500), NSMakeSize(400, 300), &previous);
        // ============================================================================
        // ASSERT
        // ============================================================================
        assert(hideMain && !hideEditor && !hideDialog);
        assert(NSEqualRects(fitted, NSMakeRect(700, 0, 1200, 900)));
        assert(NSEqualRects(recovered, NSMakeRect(0, 0, 200, 200)));
        assert(NSEqualRects(fittedHeight, NSMakeRect(0, 0, 500, 600)));
        assert(NSEqualRects(fittedLost, NSMakeRect(0, 0, 500, 600)));
        assert(borderlessCanToggle && !fixedCanToggle);
        assert(!menuCanConstrain && FlowCanConstrainStyle(borderless) && FlowCanConstrainStyle(NSWindowStyleMaskTitled));
        assert(!redrawClears && dragClears && !toggleClears);
        assert(fullFrame && !partialFrame);
        assert(NSEqualSizes(scaleAspect, NSMakeSize(640, 360)));
        assert(NSEqualSizes(reflowAspect, NSZeroSize));
        assert(NSEqualSizes(invalidAspect, NSZeroSize));
        assert(reflow.aspectWrites == 0 && reflow.incrementWrites == 0);
        assert(scale.aspectWrites == 1 && NSEqualSizes(scale.contentAspectRatio, NSMakeSize(640, 360)));
        assert(scale.incrementWrites == 1 && NSEqualSizes(scale.contentResizeIncrements, NSMakeSize(1, 1)));
        assert(!fromManual && fromOriginal && !fromMaximized);
        assert(NSMaxY(reproduced) != NSMaxY(original));
        assert(NSEqualRects(resized, NSMakeRect(100, 100, 500, 400)));
        assert(NSMaxY(constrained) == NSMaxY(original) && constrained.size.width == 800 && constrained.size.height == 600);
        assert(NSEqualSizes(firstToggle, NSMakeSize(400, 300)) && NSEqualSizes(saved, NSMakeSize(600, 450)));
        assert(NSEqualSizes(secondToggle, saved) && NSEqualSizes(unchanged, NSMakeSize(400, 300)));
        assert(NSEqualSizes(newManual, NSMakeSize(400, 300)) && NSEqualSizes(previous, NSMakeSize(700, 500)));
    }
    return 0;
}
