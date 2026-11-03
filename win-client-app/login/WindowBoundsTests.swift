import AppKit

@main
struct WindowBoundsTests {
    static func main() {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let screens = [NSRect(x: 0, y: 0, width: 800, height: 600), NSRect(x: 800, y: 0, width: 1200, height: 900)]
        let oversized = NSRect(x: 700, y: 0, width: 1800, height: 1100)
        let offscreen = NSRect(x: -2000, y: 0, width: 200, height: 200)
        let workAreaFrame = NSRect(x: 0, y: 40, width: 800, height: 540)

        // ============================================================================
        // ACT
        // ============================================================================
        let fitted = fitLoginWindow(oversized, screens: screens)
        let recovered = fitLoginWindow(offscreen, screens: screens)
        let full = loginFrameForConstraint(proposed: screens[0], system: workAreaFrame, fullDisplay: true)
        let normal = loginFrameForConstraint(proposed: screens[0], system: workAreaFrame, fullDisplay: false)
        let manualMaximizes = loginShouldMaximize(current: NSSize(width: 600, height: 400), original: NSSize(width: 400, height: 300))
        let originalMaximizes = loginShouldMaximize(current: NSSize(width: 400, height: 300), original: NSSize(width: 400, height: 300))

        // ============================================================================
        // ASSERT
        // ============================================================================
        precondition(fitted == NSRect(x: 800, y: 0, width: 1200, height: 900))
        precondition(recovered == NSRect(x: 0, y: 0, width: 200, height: 200))
        precondition(full == screens[0] && normal == workAreaFrame)
        precondition(!manualMaximizes && originalMaximizes)
    }
}
