import AppKit
import Foundation
import WebKit
import Darwin

// The web view has no application bridge; verified cookies travel only through
// the private pipe to the existing Go account worker.
final class AccountLogin: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    private let origin = "account.entropiauniverse.com"
    private let parent: pid_t
    private var window: NSWindow!
    private var web: WKWebView!
    private var status: NSTextField!
    private var checking = false
    private var verified = false
    private var parentTimer: Timer?

    init(parent: pid_t) { self.parent = parent }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        status = NSTextField(labelWithString: "Sign in to your Entropia Universe account.")
        let retry = NSButton(title: "Retry account verification", target: self, action: #selector(retryVerification))
        let controls = NSStackView(views: [status, retry])
        controls.orientation = .vertical
        controls.alignment = .leading
        controls.spacing = 6
        controls.translatesAutoresizingMaskIntoConstraints = false
        web.translatesAutoresizingMaskIntoConstraints = false
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 720), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "Entropia Universe Sign In"
        window.delegate = self
        let content = window.contentView!
        content.addSubview(web); content.addSubview(controls)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: content.topAnchor), web.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: content.trailingAnchor), web.bottomAnchor.constraint(equalTo: controls.topAnchor, constant: -8),
            controls.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 12), controls.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -12),
            controls.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -12)
        ])
        window.center(); window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        parentTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            if kill(self.parent, 0) != 0 { NSApp.terminate(nil) }
        }
        retryVerification()
    }

    @objc private func retryVerification() {
        if !checking && !verified, let url = URL(string: "https://\(origin)/account/inventory") { web.load(URLRequest(url: url)) }
    }

    func windowWillClose(_ notification: Notification) { NSApp.terminate(nil) }
    func applicationWillTerminate(_ notification: Notification) { parentTimer?.invalidate(); web?.stopLoading() }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard allowsLoginNavigation(url: action.request.url, isEmbeddedFrame: action.targetFrame?.isMainFrame == false) else { decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if action.targetFrame == nil, action.request.url?.scheme?.lowercased() == "https" { webView.load(action.request) }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !checking, !verified, let url = webView.url, url.scheme == "https", url.host?.lowercased() == origin,
              url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")) == "account/inventory" else { return }
        checking = true
        status.stringValue = "Checking account session…"
        webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self = self else { return }
            let selected = cookies.filter { let domain = $0.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")); return domain == self.origin || domain == "entropiauniverse.com" }
            guard !selected.isEmpty else { self.checking = false; self.status.stringValue = "Sign in to continue."; return }
            let payload: [[String: Any]] = selected.map { ["Name": $0.name, "Value": $0.value, "Domain": $0.domain, "Path": $0.path, "Secure": $0.isSecure, "HttpOnly": $0.isHTTPOnly] }
            guard let data = try? JSONSerialization.data(withJSONObject: payload), let line = String(data: data, encoding: .utf8) else { self.checking = false; self.status.stringValue = "Account verification failed. Try again."; return }
            print(line); fflush(stdout)
            DispatchQueue.global(qos: .userInitiated).async {
                let result = readLine()
                DispatchQueue.main.async {
                    self.checking = false
                    if result == "ok" { self.verified = true; self.window.close() }
                    else if result == nil { NSApp.terminate(nil) }
                    else { self.status.stringValue = "Account could not be verified. Sign in and try again." }
                }
            }
        }
    }
}

guard CommandLine.arguments.count > 1, let parent = Int32(CommandLine.arguments[1]), parent > 0 else { exit(1) }
let application = NSApplication.shared
let delegate = AccountLogin(parent: parent)
application.delegate = delegate
application.setActivationPolicy(.regular)
application.run()
