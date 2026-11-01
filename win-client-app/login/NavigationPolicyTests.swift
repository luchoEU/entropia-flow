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
        let validFill = allowsCredentialFill(url: URL(string: "https://account.entropiauniverse.com/login"))
        let spoofedFill = allowsCredentialFill(url: URL(string: "https://account.entropiauniverse.com.evil.invalid/login"))
        let portFill = allowsCredentialFill(url: URL(string: "https://account.entropiauniverse.com:444/login"))
        let insecureFill = allowsCredentialFill(url: URL(string: "http://account.entropiauniverse.com/login"))

        // ASSERT
        precondition(embeddedBlank && !topLevelBlank && embeddedSrcdoc && !topLevelSrcdoc && secureTopLevel && !insecureFrame)
        precondition(validFill && !spoofedFill && !portFill && !insecureFill)
    }
}
