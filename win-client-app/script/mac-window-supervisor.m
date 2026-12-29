#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#include <unistd.h>

// Each helper holds only native launch and termination state. If it dies, its
// reservation remains in place because the launched application may survive it.
int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc < 5) return 2;
        NSString *bundle = [NSString stringWithUTF8String:argv[1]];
        NSString *cleanup = [NSString stringWithUTF8String:argv[2]];
        NSString *library = [NSString stringWithUTF8String:argv[3]];
        NSMutableArray<NSString *> *arguments = [NSMutableArray array];
        for (int i = 4; i < argc; i++) [arguments addObject:[NSString stringWithUTF8String:argv[i]]];
        NSWorkspace *workspace = [NSWorkspace sharedWorkspace];
        NSWorkspaceOpenConfiguration *config = [NSWorkspaceOpenConfiguration configuration];
        config.createsNewApplicationInstance = YES;
        // A hidden spare window must not take focus from the current application.
        if ([arguments containsObject:@"--window-hidden=true"]) config.activates = NO;
        config.arguments = arguments;
        config.environment = @{ @"DYLD_INSERT_LIBRARIES": library };
        __block NSRunningApplication *application = nil;
        __block BOOL finished = NO;
        void (^finish)(void) = ^{
            if (finished) return;
            finished = YES;
            [[NSFileManager defaultManager] removeItemAtPath:cleanup error:nil];
            CFRunLoopStop(CFRunLoopGetMain());
        };
        id observer = [workspace.notificationCenter addObserverForName:NSWorkspaceDidTerminateApplicationNotification object:nil queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *note) {
            NSRunningApplication *terminated = note.userInfo[NSWorkspaceApplicationKey];
            if (application && terminated.processIdentifier == application.processIdentifier) finish();
        }];
        void (^completion)(NSRunningApplication *, NSError *) = ^(NSRunningApplication *app, NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (error || !app) {
                    // The system may have started an app even when reporting an error.
                    write(STDOUT_FILENO, "ERROR\n", 6);
                    close(STDOUT_FILENO);
                    CFRunLoopStop(CFRunLoopGetMain());
                    return;
                }
                application = app;
                write(STDOUT_FILENO, "OK\n", 3);
                close(STDOUT_FILENO);
                if (app.terminated) finish();
            });
        };
#ifdef FLOW_TEST_LAUNCH_FAILURE
        completion(nil, [NSError errorWithDomain:NSCocoaErrorDomain code:NSFileNoSuchFileError userInfo:nil]);
#else
        [workspace openApplicationAtURL:[NSURL fileURLWithPath:bundle] configuration:config completionHandler:completion];
#endif
        CFRunLoopRun();
        [workspace.notificationCenter removeObserver:observer];
        return finished ? 0 : 1;
    }
}
