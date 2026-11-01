import Foundation

func allowsLoginNavigation(url: URL?, isEmbeddedFrame: Bool) -> Bool {
    guard let url = url else { return false }
    if url.scheme?.lowercased() == "https" { return true }
    return isEmbeddedFrame && ["about:blank", "about:srcdoc"].contains(url.absoluteString.lowercased())
}
