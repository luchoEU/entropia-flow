package main

/*
#cgo LDFLAGS: -framework CoreGraphics -framework CoreFoundation
#include <CoreGraphics/CoreGraphics.h>
#include <CoreFoundation/CoreFoundation.h>
#include <stdint.h>

typedef struct { uint32_t id; double x, y, width, height; int count; } flowWindow;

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
)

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
