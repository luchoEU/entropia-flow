import AppKit

func loginShouldMaximize(current: NSSize, original: NSSize) -> Bool {
    return abs(current.width - original.width) <= 1 && abs(current.height - original.height) <= 1
}

func loginFrameForConstraint(proposed: NSRect, system: NSRect, fullDisplay: Bool) -> NSRect {
    return fullDisplay ? proposed : system
}

final class LoginWindow: NSWindow {
    var allowFullDisplayFrame = false

    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        return loginFrameForConstraint(proposed: frameRect, system: super.constrainFrameRect(frameRect, to: screen), fullDisplay: allowFullDisplayFrame)
    }
}

func fitLoginWindow(_ frame: NSRect, screens: [NSRect]) -> NSRect {
    guard let first = screens.first else { return frame }
    func overlap(_ screen: NSRect) -> CGFloat {
        let intersection = frame.intersection(screen)
        return intersection.isNull ? 0 : intersection.width * intersection.height
    }
    let screen = screens.dropFirst().reduce(first) { overlap($1) > overlap($0) ? $1 : $0 }
    let width = min(frame.width, screen.width)
    let height = min(frame.height, screen.height)
    return NSRect(x: min(max(frame.minX, screen.minX), screen.maxX - width),
                  y: min(max(frame.minY, screen.minY), screen.maxY - height),
                  width: width, height: height)
}
