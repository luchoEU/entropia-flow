import Foundation

func allowsLoginNavigation(url: URL?, isEmbeddedFrame: Bool) -> Bool {
    guard let url = url else { return false }
    if url.scheme?.lowercased() == "https" { return true }
    return isEmbeddedFrame && ["about:blank", "about:srcdoc"].contains(url.absoluteString.lowercased())
}

func allowsCredentialFill(url: URL?) -> Bool {
    guard let url = url, url.scheme?.lowercased() == "https",
          url.host?.lowercased() == "account.entropiauniverse.com",
          url.user == nil, url.password == nil else { return false }
    return url.port == nil || url.port == 443
}
