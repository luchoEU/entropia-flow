package main

/*
#cgo LDFLAGS: -framework CoreGraphics -framework CoreFoundation -framework ApplicationServices
#include <CoreGraphics/CoreGraphics.h>
#include <CoreFoundation/CoreFoundation.h>
#include <ApplicationServices/ApplicationServices.h>
#include <stdint.h>
#include <math.h>

typedef struct { uint32_t id; double x, y, width, height; int count; char title[1024]; } flowWindow;

// Window lists are ordered front to back. Treat every visible window covering
// the point as an obstruction, including windows that ignore mouse clicks.
static uint32_t skillWindowAt(double x, double y) {
    CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    if (!windows) return 0;
    uint32_t result = 0;
    for (CFIndex i = 0; i < CFArrayGetCount(windows); i++) {
        CFDictionaryRef item = CFArrayGetValueAtIndex(windows, i);
        CFNumberRef layer = CFDictionaryGetValue(item, kCGWindowLayer);
        CFNumberRef number = CFDictionaryGetValue(item, kCGWindowNumber);
        CFDictionaryRef raw = CFDictionaryGetValue(item, kCGWindowBounds);
        CFNumberRef alphaValue = CFDictionaryGetValue(item, kCGWindowAlpha);
        int level = -1; double alpha = 1; uint32_t id = 0; CGRect bounds;
        if (!layer || !number || !raw || !CFNumberGetValue(layer, kCFNumberIntType, &level) || level < 0 ||
            !CFNumberGetValue(number, kCFNumberSInt32Type, &id) || !CGRectMakeWithDictionaryRepresentation(raw, &bounds)) continue;
        if (alphaValue) CFNumberGetValue(alphaValue, kCFNumberDoubleType, &alpha);
        if (alpha > 0 && CGRectContainsPoint(bounds, CGPointMake(x, y))) { result = id; break; }
    }
    CFRelease(windows);
    return result;
}
static void skillWindowOwner(uint32_t wanted, char *output, size_t capacity) {
    if (capacity == 0) return;
    output[0] = 0;
    CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    if (!windows) return;
    for (CFIndex i = 0; i < CFArrayGetCount(windows); i++) {
        CFDictionaryRef item = CFArrayGetValueAtIndex(windows, i);
        CFNumberRef number = CFDictionaryGetValue(item, kCGWindowNumber); uint32_t id = 0;
        if (!number || !CFNumberGetValue(number, kCFNumberSInt32Type, &id) || id != wanted) continue;
        CFStringRef owner = CFDictionaryGetValue(item, kCGWindowOwnerName);
        if (owner && CFGetTypeID(owner) == CFStringGetTypeID()) CFStringGetCString(owner, output, capacity, kCFStringEncodingUTF8);
        break;
    }
    CFRelease(windows);
}
static uint32_t skillForegroundWindow(void) {
    CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    if (!windows) return 0;
    uint32_t result = 0;
    for (CFIndex i = 0; i < CFArrayGetCount(windows); i++) {
        CFDictionaryRef item = CFArrayGetValueAtIndex(windows, i);
        CFNumberRef layer = CFDictionaryGetValue(item, kCGWindowLayer);
        CFNumberRef number = CFDictionaryGetValue(item, kCGWindowNumber);
        int level = -1; uint32_t id = 0;
        if (layer && number && CFNumberGetValue(layer, kCFNumberIntType, &level) && level == 0 &&
            CFNumberGetValue(number, kCFNumberSInt32Type, &id)) { result = id; break; }
    }
    CFRelease(windows); return result;
}
static int skillWindowIsFocused(uint32_t wanted) {
    CFArrayRef list = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    if (!list) return 0;
    int result = 0;
    for (CFIndex i = 0; i < CFArrayGetCount(list); i++) {
        CFDictionaryRef item = CFArrayGetValueAtIndex(list, i);
        CFNumberRef number = CFDictionaryGetValue(item, kCGWindowNumber), owner = CFDictionaryGetValue(item, kCGWindowOwnerPID);
        CFDictionaryRef raw = CFDictionaryGetValue(item, kCGWindowBounds);
        uint32_t id = 0; int pid = 0; CGRect bounds;
        if (!number || !owner || !raw || !CFNumberGetValue(number, kCFNumberSInt32Type, &id) || id != wanted ||
            !CFNumberGetValue(owner, kCFNumberIntType, &pid) || !CGRectMakeWithDictionaryRepresentation(raw, &bounds)) continue;
        AXUIElementRef app = AXUIElementCreateApplication(pid); CFTypeRef front = NULL, focused = NULL, pos = NULL, size = NULL;
        CGPoint p; CGSize s;
        if (app && AXUIElementCopyAttributeValue(app, kAXFrontmostAttribute, &front) == kAXErrorSuccess && front == kCFBooleanTrue &&
            AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute, &focused) == kAXErrorSuccess && focused &&
            AXUIElementCopyAttributeValue((AXUIElementRef)focused, kAXPositionAttribute, &pos) == kAXErrorSuccess &&
            AXUIElementCopyAttributeValue((AXUIElementRef)focused, kAXSizeAttribute, &size) == kAXErrorSuccess && pos && size &&
            AXValueGetValue((AXValueRef)pos, kAXValueCGPointType, &p) && AXValueGetValue((AXValueRef)size, kAXValueCGSizeType, &s) &&
            fabs(p.x-bounds.origin.x)<=2 && fabs(p.y-bounds.origin.y)<=2 && fabs(s.width-bounds.size.width)<=2 && fabs(s.height-bounds.size.height)<=2) result = 1;
        if (size) CFRelease(size); if (pos) CFRelease(pos); if (focused) CFRelease(focused); if (front) CFRelease(front); if (app) CFRelease(app);
        break;
    }
    CFRelease(list); return result;
}
// Locate the exact window through its public accessibility position and size.
// Refuse ambiguous matches instead of raising a different Parallels window.
static int skillActivateWindow(uint32_t wanted) {
    CFArrayRef list = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    if (!list) return -1;
    CFDictionaryRef item = NULL;
    for (CFIndex i = 0; i < CFArrayGetCount(list); i++) {
        CFDictionaryRef candidate = CFArrayGetValueAtIndex(list, i);
        CFNumberRef number = CFDictionaryGetValue(candidate, kCGWindowNumber);
        uint32_t id = 0;
        if (number && CFNumberGetValue(number, kCFNumberSInt32Type, &id) && id == wanted) { item = candidate; break; }
    }
    if (!item) { CFRelease(list); return -1; }
    CFNumberRef owner = CFDictionaryGetValue(item, kCGWindowOwnerPID);
    CFDictionaryRef raw = CFDictionaryGetValue(item, kCGWindowBounds);
    int pid = 0; CGRect bounds;
    if (!owner || !raw || !CFNumberGetValue(owner, kCFNumberIntType, &pid) || !CGRectMakeWithDictionaryRepresentation(raw, &bounds)) { CFRelease(list); return -1; }
    AXUIElementRef app = AXUIElementCreateApplication(pid);
    CFTypeRef value = NULL;
    if (!app || AXUIElementCopyAttributeValue(app, kAXWindowsAttribute, &value) != kAXErrorSuccess || !value || CFGetTypeID(value) != CFArrayGetTypeID()) { if (value) CFRelease(value); if (app) CFRelease(app); CFRelease(list); return -2; }
    CFArrayRef windows = (CFArrayRef)value; AXUIElementRef match = NULL; int count = 0;
    for (CFIndex i = 0; i < CFArrayGetCount(windows); i++) {
        AXUIElementRef candidate = (AXUIElementRef)CFArrayGetValueAtIndex(windows, i);
        CFTypeRef pos = NULL, size = NULL; CGPoint p; CGSize s;
        if (AXUIElementCopyAttributeValue(candidate, kAXPositionAttribute, &pos) == kAXErrorSuccess &&
            AXUIElementCopyAttributeValue(candidate, kAXSizeAttribute, &size) == kAXErrorSuccess &&
            pos && size && AXValueGetValue((AXValueRef)pos, kAXValueCGPointType, &p) && AXValueGetValue((AXValueRef)size, kAXValueCGSizeType, &s) &&
            fabs(p.x-bounds.origin.x) <= 2 && fabs(p.y-bounds.origin.y) <= 2 && fabs(s.width-bounds.size.width) <= 2 && fabs(s.height-bounds.size.height) <= 2) { match = candidate; count++; }
        if (pos) CFRelease(pos); if (size) CFRelease(size);
    }
    int ok = count == 1 ? -4 : -3;
    if (count == 1 && AXUIElementSetAttributeValue(app, kAXFrontmostAttribute, kCFBooleanTrue) == kAXErrorSuccess && AXUIElementPerformAction(match, kAXRaiseAction) == kAXErrorSuccess) ok = 1;
    CFRelease(value); CFRelease(app); CFRelease(list); return ok;
}
static int skillScreenPermission(void) { return CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess(); }
static int skillAccessibilityPermission(void) {
    const void *keys[] = { kAXTrustedCheckOptionPrompt };
    const void *values[] = { kCFBooleanTrue };
    CFDictionaryRef options = CFDictionaryCreate(NULL, keys, values, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    bool trusted = AXIsProcessTrustedWithOptions(options);
    CFRelease(options);
    return trusted;
}
static int skillPosition(double *x, double *y) {
    CGEventRef event = CGEventCreate(NULL); if (!event) return 0;
    CGPoint p = CGEventGetLocation(event); CFRelease(event); *x = p.x; *y = p.y; return 1;
}
static int skillMove(double x, double y) {
    CGPoint point = CGPointMake(x, y);
    if (CGWarpMouseCursorPosition(point) != kCGErrorSuccess) return 0;
    CGEventRef event = CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, point, kCGMouseButtonLeft);
    if (!event) return 0;
    CGEventPost(kCGHIDEventTap, event); CFRelease(event); return 1;
}
static int skillMouseEvent(int type, double x, double y) {
    CGEventRef event = CGEventCreateMouseEvent(NULL, type == 0 ? kCGEventLeftMouseDown : kCGEventLeftMouseUp, CGPointMake(x, y), kCGMouseButtonLeft);
    if (!event) return 0; CGEventPost(kCGHIDEventTap, event); CFRelease(event); return 1;
}
static int skillScroll(int delta) {
    CGEventRef event = CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitLine, 1, delta);
    if (!event) return 0; CGEventPost(kCGHIDEventTap, event); CFRelease(event); return 1;
}

static int listParallelsWindows(flowWindow *output, int capacity) {
    CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    if (!windows) return -1;
    int count = 0;
    for (CFIndex i = 0; i < CFArrayGetCount(windows); i++) {
        CFDictionaryRef item = CFArrayGetValueAtIndex(windows, i);
        CFStringRef owner = CFDictionaryGetValue(item, kCGWindowOwnerName);
        CFStringRef title = CFDictionaryGetValue(item, kCGWindowName);
        CFNumberRef layer = CFDictionaryGetValue(item, kCGWindowLayer);
        CFDictionaryRef rawBounds = CFDictionaryGetValue(item, kCGWindowBounds);
        int level = -1; CGRect bounds;
        if (!owner || !title || CFGetTypeID(owner) != CFStringGetTypeID() || CFGetTypeID(title) != CFStringGetTypeID() ||
            CFStringCompare(owner, CFSTR("Parallels Desktop"), 0) != kCFCompareEqualTo || CFStringGetLength(title) == 0 ||
            !layer || !rawBounds || !CFNumberGetValue(layer, kCFNumberIntType, &level) || level != 0 ||
            !CGRectMakeWithDictionaryRepresentation(rawBounds, &bounds) || bounds.size.width < 400 || bounds.size.height < 300) continue;
        if (count < capacity) {
            output[count].x = bounds.origin.x; output[count].y = bounds.origin.y;
            output[count].width = bounds.size.width; output[count].height = bounds.size.height;
        }
        count++;
    }
    CFRelease(windows);
    return count;
}

static flowWindow findParallelsWindow(void) {
    flowWindow found = {0};
    CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    if (!windows) return found;
    for (CFIndex i = 0; i < CFArrayGetCount(windows); i++) {
        CFDictionaryRef item = CFArrayGetValueAtIndex(windows, i);
        CFStringRef owner = CFDictionaryGetValue(item, kCGWindowOwnerName);
        CFStringRef title = CFDictionaryGetValue(item, kCGWindowName);
        CFNumberRef layer = CFDictionaryGetValue(item, kCGWindowLayer);
        CFNumberRef number = CFDictionaryGetValue(item, kCGWindowNumber);
        CFDictionaryRef rawBounds = CFDictionaryGetValue(item, kCGWindowBounds);
        int level = -1; uint32_t id = 0; CGRect bounds;
        if (!owner || !title || CFGetTypeID(owner) != CFStringGetTypeID() || CFGetTypeID(title) != CFStringGetTypeID() ||
            CFStringCompare(owner, CFSTR("Parallels Desktop"), 0) != kCFCompareEqualTo || CFStringGetLength(title) == 0 ||
            !layer || !number || !rawBounds || !CFNumberGetValue(layer, kCFNumberIntType, &level) || level != 0 ||
            !CFNumberGetValue(number, kCFNumberSInt32Type, &id) || !CGRectMakeWithDictionaryRepresentation(rawBounds, &bounds) ||
            bounds.size.width < 400 || bounds.size.height < 300) continue;
        found.id = id; found.x = bounds.origin.x; found.y = bounds.origin.y;
        found.width = bounds.size.width; found.height = bounds.size.height; found.count++;
        if (!CFStringGetCString(title, found.title, sizeof(found.title), kCFStringEncodingUTF8)) found.title[0] = 0;
    }
    CFRelease(windows);
    return found;
}
*/
import "C"

import (
	"fmt"
	"image"
	"math"
	"time"
)

// The Mac client scans a single visible Parallels window. The workflow still
// verifies the game controls from captures before allowing any input.
type macSkillCapture struct {
	permission     func() bool
	locate         func() (skillWindow, error)
	accessibility  func() bool
	activateWindow func(uintptr) int
	focusedWindow  func(uintptr) bool
}

func (c macSkillCapture) locateWindow() (skillWindow, error) {
	if c.locate != nil {
		return c.locate()
	}
	return locateMacSkillWindow()
}

func captureOverlayWindow(int) ([]byte, error) {
	return nil, fmt.Errorf("native overlay capture is unavailable")
}
func newSkillCaptureEnvironment() skillCaptureEnvironment { return macSkillCapture{} }
func locateMacSkillWindow() (skillWindow, error) {
	w := C.findParallelsWindow()
	if w.count != 1 || w.title[0] == 0 {
		return skillWindow{}, fmt.Errorf("show exactly one Parallels game window and allow screen recording")
	}
	return skillWindow{ID: uintptr(w.id), Title: "Entropia Universe (Parallels): " + C.GoString(&w.title[0]), Bounds: skillRect{
		Left: int(math.Floor(float64(w.x))), Top: int(math.Floor(float64(w.y))),
		Right: int(math.Ceil(float64(w.x + w.width))), Bottom: int(math.Ceil(float64(w.y + w.height))),
	}}, nil
}
func (c macSkillCapture) prepare() (skillWindow, func() error, error) {
	permission := c.permission
	if permission == nil {
		permission = func() bool { return C.skillScreenPermission() != 0 }
	}
	if !permission() {
		return skillWindow{}, nil, fmt.Errorf("allow Screen & System Audio Recording for the client or relay in macOS settings, then retry")
	}
	window, err := c.locateWindow()
	if err != nil {
		return skillWindow{}, nil, err
	}
	return window, func() error { return nil }, nil
}
func (c macSkillCapture) inspect(expected skillWindow) (skillWindow, error) {
	current, err := c.locateWindow()
	if err != nil {
		return skillWindow{}, err
	}
	if current != expected {
		return skillWindow{}, fmt.Errorf("Parallels game window changed or is unavailable")
	}
	return current, nil
}

func (c macSkillCapture) activate(window skillWindow) error {
	permission := c.accessibility
	if permission == nil {
		permission = func() bool { return C.skillAccessibilityPermission() != 0 }
	}
	if !permission() {
		return fmt.Errorf("allow Accessibility access for the client or relay in macOS settings, then retry")
	}
	activate := c.activateWindow
	if activate == nil {
		activate = func(id uintptr) int { return int(C.skillActivateWindow(C.uint32_t(id))) }
	}
	switch activate(window.ID) {
	case 1:
	case -1:
		return fmt.Errorf("Parallels game window is unavailable for activation")
	case -2:
		return fmt.Errorf("Parallels Accessibility windows could not be read")
	case -3:
		return fmt.Errorf("Parallels Accessibility window is missing or ambiguous")
	default:
		return fmt.Errorf("could not raise the Parallels game window")
	}
	focused := c.focusedWindow
	if focused == nil {
		focused = func(id uintptr) bool { return C.skillWindowIsFocused(C.uint32_t(id)) != 0 }
	}
	for i := 0; i < 20; i++ {
		if focused(window.ID) {
			return nil
		}
		time.Sleep(50 * time.Millisecond)
	}
	return fmt.Errorf("Parallels game window did not come to the front")
}

type macSkillMouse struct{}

func newPlatformSkillMouse() (skillMouse, error) {
	if C.skillAccessibilityPermission() == 0 {
		return nil, fmt.Errorf("allow Accessibility access for the client or relay in macOS settings, then retry")
	}
	return macSkillMouse{}, nil
}
func (macSkillMouse) foreground() (skillWindow, error) {
	if window, err := locateMacSkillWindow(); err == nil && C.skillWindowIsFocused(C.uint32_t(window.ID)) != 0 {
		return window, nil
	}
	id := uintptr(C.skillForegroundWindow())
	if id == 0 {
		return skillWindow{}, fmt.Errorf("cannot identify foreground window")
	}
	if window, err := locateMacSkillWindow(); err == nil && window.ID == id {
		return window, nil
	}
	return skillWindow{ID: id}, nil
}
func (macSkillMouse) inspect(window skillWindow) (skillWindow, error) {
	return (macSkillCapture{}).inspect(window)
}
func (macSkillMouse) unobstructed(window skillWindow, point skillPoint) bool {
	return window.Bounds.contains(point) && uintptr(C.skillWindowAt(C.double(point.X), C.double(point.Y))) == window.ID
}
func (macSkillMouse) targetWindow(point skillPoint) uintptr {
	return uintptr(C.skillWindowAt(C.double(point.X), C.double(point.Y)))
}
func (m macSkillMouse) targetWindowDescription(point skillPoint) string {
	id := m.targetWindow(point)
	var owner [512]C.char
	C.skillWindowOwner(C.uint32_t(id), &owner[0], C.size_t(len(owner)))
	return fmt.Sprintf("window %d (%s)", id, C.GoString(&owner[0]))
}
func (macSkillMouse) move(point skillPoint) error {
	if C.skillMove(C.double(point.X), C.double(point.Y)) == 0 {
		return fmt.Errorf("could not move pointer")
	}
	return nil
}
func (macSkillMouse) position() (skillPoint, error) {
	var x, y C.double
	if C.skillPosition(&x, &y) == 0 {
		return skillPoint{}, fmt.Errorf("could not read pointer position")
	}
	return skillPoint{X: int(math.Round(float64(x))), Y: int(math.Round(float64(y)))}, nil
}
func (mouse macSkillMouse) click() error {
	point, err := mouse.position()
	if err != nil {
		return err
	}
	post := func(kind C.int) error {
		if C.skillMouseEvent(kind, C.double(point.X), C.double(point.Y)) == 0 {
			return fmt.Errorf("could not send mouse input")
		}
		return nil
	}
	return skillPressRelease(func() error { return post(0) }, func() { time.Sleep(100 * time.Millisecond) }, func() error { return post(1) })
}
func (macSkillMouse) scroll(delta int) error {
	lines := delta / 120
	if lines == 0 && delta != 0 {
		if delta > 0 {
			lines = 1
		} else {
			lines = -1
		}
	}
	if C.skillScroll(C.int(lines)) == 0 {
		return fmt.Errorf("could not send scroll input")
	}
	return nil
}

func locateCraftingGameWindow() (*skillWindow, error) {
	w := C.findParallelsWindow()
	if w.count != 1 {
		return nil, fmt.Errorf("show exactly one Parallels game window and allow screen recording to detect crafting")
	}
	return &skillWindow{ID: uintptr(w.id), Bounds: skillRect{Left: int(math.Floor(float64(w.x))), Top: int(math.Floor(float64(w.y))), Right: int(math.Ceil(float64(w.x + w.width))), Bottom: int(math.Ceil(float64(w.y + w.height)))}}, nil
}

func verifyCraftingGameWindow(expected *skillWindow) error {
	current, err := locateCraftingGameWindow()
	if err != nil || expected == nil || *current != *expected {
		return fmt.Errorf("Parallels game window moved, resized, or is unavailable")
	}
	return nil
}

func platformMiningCalibrationDisplays(displays []image.Rectangle) ([]int, error) {
	var found [128]C.flowWindow
	count := int(C.listParallelsWindows(&found[0], C.int(len(found))))
	if count < 0 {
		return nil, fmt.Errorf("unable to enumerate Parallels windows for mining calibration")
	}
	if count > len(found) {
		return nil, fmt.Errorf("too many Parallels windows for mining calibration")
	}
	windows := make([]image.Rectangle, 0, count)
	for _, w := range found[:count] {
		windows = append(windows, image.Rect(int(math.Floor(float64(w.x))), int(math.Floor(float64(w.y))), int(math.Ceil(float64(w.x+w.width))), int(math.Ceil(float64(w.y+w.height)))))
	}
	return miningDisplaysIntersectingWindows(displays, windows)
}
