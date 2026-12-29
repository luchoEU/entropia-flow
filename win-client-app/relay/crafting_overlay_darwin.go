//go:build darwin

package main

/*
#cgo LDFLAGS: -framework CoreGraphics -framework CoreFoundation
#include <CoreGraphics/CoreGraphics.h>
#include <CoreFoundation/CoreFoundation.h>

// Fills x, y, width, height for each visible window of the client's own apps.
static int flowOwnWindows(double *output, int capacity) {
    CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    if (!windows) return 0;
    int count = 0;
    for (CFIndex i = 0; i < CFArrayGetCount(windows) && count < capacity; i++) {
        CFDictionaryRef item = CFArrayGetValueAtIndex(windows, i);
        CFStringRef owner = CFDictionaryGetValue(item, kCGWindowOwnerName);
        CFDictionaryRef raw = CFDictionaryGetValue(item, kCGWindowBounds);
        CFNumberRef alphaValue = CFDictionaryGetValue(item, kCGWindowAlpha);
        double alpha = 1; CGRect bounds;
        if (alphaValue) CFNumberGetValue(alphaValue, kCFNumberDoubleType, &alpha);
        if (alpha <= 0 || !owner || !raw || !CFStringHasPrefix(owner, CFSTR("Entropia Flow")) ||
            !CGRectMakeWithDictionaryRepresentation(raw, &bounds)) continue;
        output[count * 4] = bounds.origin.x; output[count * 4 + 1] = bounds.origin.y;
        output[count * 4 + 2] = bounds.size.width; output[count * 4 + 3] = bounds.size.height;
        count++;
    }
    CFRelease(windows);
    return count;
}
*/
import "C"

import (
	"image"
	"math"
)

func platformOwnWindows() []image.Rectangle {
	var values [128 * 4]C.double
	count := int(C.flowOwnWindows(&values[0], 128))
	found := make([]image.Rectangle, 0, count)
	for i := 0; i < count; i++ {
		x, y := float64(values[i*4]), float64(values[i*4+1])
		found = append(found, image.Rect(int(math.Floor(x)), int(math.Floor(y)), int(math.Ceil(x+float64(values[i*4+2]))), int(math.Ceil(y+float64(values[i*4+3])))))
	}
	return found
}
