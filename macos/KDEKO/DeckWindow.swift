// The KDEKO app window: the control deck in a native window instead of a browser tab.
import AppKit
import WebKit

final class DeckWindowController: NSWindowController, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    var onCheckForUpdates: (() -> Void)?
    private let webView: WKWebView
    private let loading = NSTextField(labelWithString: "Starting KDEKO…")
    private var port: Int?

    init() {
        let config = WKWebViewConfiguration()
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        config.applicationNameForUserAgent = "KDEKO/\(version)"
        // Lets the page know it's inside the Mac app, so Settings can offer "Check for Updates".
        let bridge = "window.kdekoMac = { version: \(jsString(version)), checkForUpdates() { window.webkit.messageHandlers.kdeko.postMessage({ type: 'checkForUpdates' }); } };"
        config.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: .zero, configuration: config)
        webView.setValue(false, forKey: "drawsBackground") // no white flash in dark mode while loading

        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 760),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "KDEKO"
        window.minSize = NSSize(width: 380, height: 480)
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        super.init(window: window)

        let container = NSView()
        webView.translatesAutoresizingMaskIntoConstraints = false
        loading.translatesAutoresizingMaskIntoConstraints = false
        loading.textColor = .secondaryLabelColor
        container.addSubview(webView)
        container.addSubview(loading)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            webView.topAnchor.constraint(equalTo: container.topAnchor),
            webView.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            loading.centerXAnchor.constraint(equalTo: container.centerXAnchor),
            loading.centerYAnchor.constraint(equalTo: container.centerYAnchor),
        ])
        window.contentView = container
        if !window.setFrameUsingName("KDEKODeck") { window.center() }
        window.setFrameAutosaveName("KDEKODeck")
        window.delegate = self

        webView.navigationDelegate = self
        webView.uiDelegate = self
        config.userContentController.add(self, name: "kdeko")
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    // MARK: Loading

    /// Points the window at the server, or shows why it isn't available.
    func serverChanged(port: Int?, message: String) {
        loading.stringValue = message
        guard let port else {
            self.port = nil
            loading.isHidden = false
            webView.isHidden = true
            return
        }
        loading.isHidden = true
        webView.isHidden = false
        if port != self.port || webView.url == nil {
            self.port = port
            webView.load(URLRequest(url: URL(string: "http://localhost:\(port)/")!))
        }
    }

    /// Brings the window forward, optionally on a page (`monitor`, `devices`, `settings`).
    func show(page: String? = nil) {
        showWindow(nil)
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if let page {
            // Clearing first makes the same page reopen even if the hash didn't change.
            webView.evaluateJavaScript("location.hash = ''; location.hash = \(jsString(page));")
        }
    }

    func reload() { webView.reload() }

    // MARK: Navigation: stay on the local deck; open anything else in the default browser

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { return decisionHandler(.download) }
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        let local = (url.host == "localhost" || url.host == "127.0.0.1") && url.port == port
        if local || url.scheme == "blob" || url.scheme == "about" { return decisionHandler(.allow) }
        if ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    /// The page reloads itself if the server restarts; this covers the window being opened mid-restart.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self, let port = self.port else { return }
            self.webView.load(URLRequest(url: URL(string: "http://localhost:\(port)/")!))
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    // MARK: Downloads (profile export)

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        guard let window else { return completionHandler(nil) }
        panel.beginSheetModal(for: window) { result in
            guard result == .OK, let url = panel.url else { return completionHandler(nil) }
            try? FileManager.default.removeItem(at: url) // the user already agreed to replace it
            completionHandler(url)
        }
    }

    // MARK: Dialogs the web page asks for

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        guard let window else { return completionHandler(nil) }
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        if let window { alert.beginSheetModal(for: window) { _ in completionHandler() } } else { alert.runModal(); completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        guard let window else { return completionHandler(alert.runModal() == .alertFirstButtonReturn) }
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    // MARK: Camera access for the Capture page

    /// Capture cards are cameras to macOS. Only the local deck may use them; macOS still asks the user once.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == "localhost" && origin.port == port ? .grant : .deny)
    }

    // MARK: Messages from the page

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        // Only the local deck may talk to the app.
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.host == "localhost",
              let body = message.body as? [String: Any], body["type"] as? String == "checkForUpdates" else { return }
        onCheckForUpdates?()
    }
}

/// A JavaScript string literal.
func jsString(_ s: String) -> String {
    let data = try? JSONSerialization.data(withJSONObject: [s])
    return String(decoding: data ?? Data("[\"\"]".utf8), as: UTF8.self).dropFirst().dropLast().description
}
