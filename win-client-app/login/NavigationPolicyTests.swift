import Foundation

@main
struct NavigationPolicyTests {
    static func main() {
        // ARRANGE
        let blank = URL(string: "about:blank")!
        let srcdoc = URL(string: "about:srcdoc")!
        let secure = URL(string: "https://example.com/")!
        let insecure = URL(string: "http://example.com/")!

        // ACT
        let embeddedBlank = allowsLoginNavigation(url: blank, isEmbeddedFrame: true)
        let topLevelBlank = allowsLoginNavigation(url: blank, isEmbeddedFrame: false)
        let embeddedSrcdoc = allowsLoginNavigation(url: srcdoc, isEmbeddedFrame: true)
        let topLevelSrcdoc = allowsLoginNavigation(url: srcdoc, isEmbeddedFrame: false)
        let secureTopLevel = allowsLoginNavigation(url: secure, isEmbeddedFrame: false)
        let insecureFrame = allowsLoginNavigation(url: insecure, isEmbeddedFrame: true)

        // ASSERT
        precondition(embeddedBlank && !topLevelBlank && embeddedSrcdoc && !topLevelSrcdoc && secureTopLevel && !insecureFrame)
    }
}
