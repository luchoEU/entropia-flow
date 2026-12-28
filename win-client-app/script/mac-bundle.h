#import <Foundation/Foundation.h>

// The development and release apps differ only in this identifier prefix.
static inline BOOL FlowIsMainBundle(NSString *bundle) {
    return [bundle isEqualToString:@"com.entropia.flow.macdev"] || [bundle isEqualToString:@"com.entropia.flow.mac"];
}
static inline BOOL FlowIsOverlayBundle(NSString *bundle) {
    return [bundle hasPrefix:@"com.entropia.flow.macdev.overlay."] || [bundle hasPrefix:@"com.entropia.flow.mac.overlay."];
}
