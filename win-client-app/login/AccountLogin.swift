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
    private var username: NSTextField!
    private var password: NSSecureTextField!
    private var loadButton: NSButton!
    private var saveButton: NSButton!
    private var clearButton: NSButton!
    private var retry: NSButton!
    private var credentialTransaction = CredentialTransaction()
    private let credentialCoordinator = CredentialCoordinator()
    private var transactionToken: Int?
    private var clearInProgress = false
    private var closeAfterClear = false
    private var terminationDeferred = false
    private var navigationGeneration = 0
    private var pageReady = false
    private var closing = false
    private var finishTimer: Timer?
    private var checking = false
    private var verified = false
    private var parentTimer: Timer?
    private var correctingFrame = false
    private var togglingFrame = false
    private var originalFrame: NSRect?
    private var resizeMonitor: Any?

    init(parent: pid_t) { self.parent = parent }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        status = NSTextField(labelWithString: "Sign in to your Entropia Universe account.")
        retry = NSButton(title: "Retry account verification", target: self, action: #selector(retryVerification))
        username = NSTextField(); username.placeholderString = "Account username"; username.setAccessibilityLabel("Account username")
        password = NSSecureTextField(); password.placeholderString = "Account password"; password.setAccessibilityLabel("Account password")
        let explanation = NSTextField(wrappingLabelWithString: "Load fills a saved login. Save fills the entered credentials and stores them in macOS Keychain after verified sign-in. Clear removes the saved login and form values. Submit the account page yourself.")
        loadButton = NSButton(title: "Load", target: self, action: #selector(loadCredential))
        saveButton = NSButton(title: "Save", target: self, action: #selector(saveCredential))
        clearButton = NSButton(title: "Clear", target: self, action: #selector(clearCredential))
        let fields = NSStackView(views: [username, password]); fields.orientation = .horizontal; fields.distribution = .fillEqually; fields.spacing = 8
        let actions = NSStackView(views: [loadButton, saveButton, clearButton]); actions.orientation = .horizontal; actions.spacing = 8
        let controls = NSStackView(views: [status, explanation, fields, actions, retry])
        controls.orientation = .vertical
        controls.alignment = .leading
        controls.spacing = 6
        controls.translatesAutoresizingMaskIntoConstraints = false
        web.translatesAutoresizingMaskIntoConstraints = false
        window = LoginWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 720), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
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
        window.center(); fitWindow(); originalFrame = window.frame; window.makeKeyAndOrderFront(nil)
        resizeMonitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
            guard let self = self, let window = self.window, event.window === window, event.clickCount == 2 else { return event }
            let p = event.locationInWindow, size = window.frame.size, margin: CGFloat = 6
            guard p.x <= margin || p.x >= size.width - margin || p.y <= margin || p.y >= size.height - margin else { return event }
            guard let screen = window.screen ?? NSScreen.screens.first, let original = self.originalFrame else { return event }
            let originalSize = fitLoginWindow(original, screens: NSScreen.screens.map(\.frame)).size
            let maximize = loginShouldMaximize(current: window.frame.size, original: originalSize)
            var target = maximize ? screen.frame : window.frame
            if !maximize { target.size = originalSize; target.origin.y = window.frame.maxY - originalSize.height }
            self.togglingFrame = true
            (window as? LoginWindow)?.allowFullDisplayFrame = maximize
            window.setFrame(fitLoginWindow(target, screens: NSScreen.screens.map(\.frame)), display: true)
            (window as? LoginWindow)?.allowFullDisplayFrame = false
            self.togglingFrame = false
            return nil
        }
        NSApp.activate(ignoringOtherApps: true)
        parentTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            if kill(self.parent, 0) != 0 { NSApp.terminate(nil) }
        }
        retryVerification()
    }

    @objc private func retryVerification() {
        if verified { requestClose(); return }
        if !checking && !verified, let url = URL(string: "https://\(origin)/account/inventory") { web.load(URLRequest(url: url)) }
    }

    private func clearFields() { username?.stringValue = ""; password?.stringValue = "" }
    private func fitWindow() {
        guard let window = window, !correctingFrame else { return }
        let frame = fitLoginWindow(window.frame, screens: NSScreen.screens.map(\.frame))
        if frame != window.frame {
            correctingFrame = true
            window.setFrame(frame, display: true)
            correctingFrame = false
        }
    }
    func windowWillResize(_ sender: NSWindow, to frameSize: NSSize) -> NSSize {
        let frame = NSRect(origin: sender.frame.origin, size: frameSize)
        return fitLoginWindow(frame, screens: NSScreen.screens.map(\.frame)).size
    }
    func windowDidMove(_ notification: Notification) { fitWindow() }
    func windowDidResize(_ notification: Notification) { fitWindow() }
    func windowDidChangeScreen(_ notification: Notification) { fitWindow() }
    func applicationDidChangeScreenParameters(_ notification: Notification) { fitWindow() }
    private func requestClose() { if clearInProgress { closeAfterClear = true } else { window.close() } }
    func windowShouldClose(_ sender: NSWindow) -> Bool { if clearInProgress { closeAfterClear = true; return false }; return true }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if clearInProgress { terminationDeferred = true; return .terminateLater }
        return .terminateNow
    }
    func windowWillClose(_ notification: Notification) { closing = true; credentialTransaction.cancel(); clearFields(); finishTimer?.invalidate(); NSApp.terminate(nil) }
    func applicationWillTerminate(_ notification: Notification) { closing = true; credentialTransaction.cancel(); clearFields(); finishTimer?.invalidate(); parentTimer?.invalidate(); web?.stopLoading(); if let monitor = resizeMonitor { NSEvent.removeMonitor(monitor) } }

    @objc private func saveCredential() {
        guard !username.stringValue.isEmpty, !password.stringValue.isEmpty else { status.stringValue = "Enter a username and password first."; return }
        let credential = LoginCredential(username: username.stringValue, password: password.stringValue)
        clearFields()
        let token = credentialCoordinator.begin()
        fill(credential, saveAfterVerification: true, token: token)
    }

    @objc private func loadCredential() {
        credentialTransaction.cancel()
        let token = credentialCoordinator.begin()
        credentialCoordinator.load(token) { result in
            DispatchQueue.main.async {
                guard !self.closing, !self.clearInProgress, self.credentialCoordinator.isCurrent(token), let result = result else { return }
                switch result {
                case .success(.some(let credential)): self.fill(credential, saveAfterVerification: false, token: token)
                case .success(.none): self.status.stringValue = "No saved credential was found. You can sign in manually."
                case .failure: self.status.stringValue = "Could not read the saved credential. You can sign in manually."
                }
            }
        }
    }

    @objc private func clearCredential() {
        guard !clearInProgress else { return }
        credentialTransaction.cancel(); transactionToken = nil; clearFields()
        clearInProgress = true
        loadButton.isEnabled = false; saveButton.isEnabled = false; clearButton.isEnabled = false
        status.stringValue = "Clearing credentials…"
        var keychainResult: Bool?
        var pageResult: Bool?
        func finishIfReady() {
            guard let keychainOK = keychainResult, let pageOK = pageResult else { return }
            self.clearInProgress = false
            self.loadButton.isEnabled = !self.verified; self.saveButton.isEnabled = !self.verified; self.clearButton.isEnabled = true
            self.status.stringValue = keychainOK && pageOK ? "Credentials cleared." : "Could not fully clear credentials. Check the account page and Keychain, then retry."
            if self.terminationDeferred { self.terminationDeferred = false; NSApp.reply(toApplicationShouldTerminate: true) }
            else if self.closeAfterClear { self.closeAfterClear = false; self.window.close() }
        }
        let token = credentialCoordinator.clear { result in
            DispatchQueue.main.async {
                if case .success = result { keychainResult = true } else { keychainResult = false }
                finishIfReady()
            }
        }
        guard pageReady, !web.isLoading, allowsCredentialFill(url: web.url),
              let scriptURL = Bundle.main.url(forResource: "credentialFill", withExtension: "js"),
              let script = try? String(contentsOf: scriptURL, encoding: .utf8) else {
            pageResult = false; finishIfReady(); return
        }
        let navigation = navigationGeneration
        let timeout = DispatchWorkItem { if pageResult == nil { pageResult = false; finishIfReady() } }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5, execute: timeout)
        web.callAsyncJavaScript(script, arguments: ["username": "", "password": "", "expectedOrigin": "https://\(origin)", "operation": "clear", "generation": token], in: nil, in: .defaultClient) { result in
            guard pageResult == nil else { return }
            timeout.cancel()
            if case .success(let value) = result, value as? Bool == true, navigation == self.navigationGeneration, self.pageReady, allowsCredentialFill(url: self.web.url) { pageResult = true }
            else { pageResult = false }
            finishIfReady()
        }
    }

    private func fill(_ credential: LoginCredential, saveAfterVerification: Bool, token: Int) {
        credentialTransaction.cancel()
        guard !closing, !verified, pageReady, !web.isLoading, allowsCredentialFill(url: web.url),
              let scriptURL = Bundle.main.url(forResource: "credentialFill", withExtension: "js"),
              let script = try? String(contentsOf: scriptURL, encoding: .utf8) else {
            status.stringValue = "Cannot fill this page. Sign in manually."; return
        }
        let generation = navigationGeneration
        web.callAsyncJavaScript(script, arguments: ["username": credential.username, "password": credential.password, "expectedOrigin": "https://\(origin)", "operation": "fill", "generation": token], in: nil, in: .defaultClient) { result in
            guard !self.closing, !self.clearInProgress, self.credentialCoordinator.isCurrent(token), generation == self.navigationGeneration, self.pageReady, allowsCredentialFill(url: self.web.url) else { return }
            if case .success(let value) = result, value as? Bool == true {
                self.credentialTransaction.stage(credential, remember: saveAfterVerification)
                self.transactionToken = saveAfterVerification ? token : nil
                self.status.stringValue = "Credentials filled. Submit the account page yourself."
            } else { self.status.stringValue = "The account form could not be safely identified. Sign in manually." }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard allowsLoginNavigation(url: action.request.url, isEmbeddedFrame: action.targetFrame?.isMainFrame == false) else { decisionHandler(.cancel); return }
        if action.targetFrame?.isMainFrame != false { navigationGeneration += 1; pageReady = false }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if action.targetFrame == nil, action.request.url?.scheme?.lowercased() == "https" { webView.load(action.request) }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageReady = true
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
                    if result == "ok" { self.finishVerifiedLogin() }
                    else if result == nil { NSApp.terminate(nil) }
                    else { self.credentialTransaction.cancel(); self.status.stringValue = "Account could not be verified. Sign in and try again." }
                }
            }
        }
    }

    private func finishVerifiedLogin() {
        verified = true
        retry.title = "Finish sign-in"
        let credential = credentialTransaction.verified(); clearFields()
        let token = transactionToken; transactionToken = nil
        loadButton.isEnabled = false; saveButton.isEnabled = false
        finishTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: false) { [weak self] _ in self?.requestClose() }
        let updateStatus: (Bool) -> Void = { saved in
            guard !self.closing else { return }
            self.status.stringValue = saved ? "Account verified. Sign-in finishes automatically in 15 seconds." : "Account verified, but the credential could not be saved. Sign-in finishes in 15 seconds."
        }
        guard let credential = credential, let token = token else { updateStatus(true); return }
        status.stringValue = "Account verified. Saving credential…"
        credentialCoordinator.save(credential, token: token) { result in
            DispatchQueue.main.async {
                guard !self.clearInProgress, self.credentialCoordinator.isCurrent(token), let result = result else { return }
                if case .success = result { updateStatus(true) } else { updateStatus(false) }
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
