package main

/*
#cgo LDFLAGS: -framework CoreGraphics -framework CoreFoundation
#include <CoreGraphics/CoreGraphics.h>
#include <CoreFoundation/CoreFoundation.h>
#include <stdint.h>

typedef struct { uint32_t id; double x, y, width, height; int count; } flowWindow;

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
