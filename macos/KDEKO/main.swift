// KDEKO menu bar app: supervises the local Node server and gives it a home in the menu bar.
import AppKit
import ServiceManagement

// MARK: - Server supervisor

final class Server {
    enum State: Equatable { case starting, running(port: Int, urls: [String]), failed(String) }

    private(set) var state: State = .starting { didSet { DispatchQueue.main.async { self.onChange?() } } }
    var onChange: (() -> Void)?

    private var process: Process?
    private var stdinPipe: Pipe?
    private var buffer = ""
    private var crashes: [Date] = []
    private let logURL: URL = {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/KDEKO")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("server.log")
    }()
    var logPath: String { logURL.path }

    /// Bundled Node first (release builds), then common install locations, then the login shell's PATH.
    private func findNode() -> String? {
        let fm = FileManager.default
        let bundled = Bundle.main.resourceURL!.appendingPathComponent("node/bin/node").path
        if fm.isExecutableFile(atPath: bundled) { return bundled }
        for p in ["/opt/homebrew/bin/node", "/usr/local/bin/node"] where fm.isExecutableFile(atPath: p) { return p }
        let which = Process()
        which.executableURL = URL(fileURLWithPath: "/bin/zsh")
        which.arguments = ["-lc", "command -v node"]
        let out = Pipe()
        which.standardOutput = out
        which.standardError = FileHandle.nullDevice
        guard (try? which.run()) != nil else { return nil }
        which.waitUntilExit()
        let path = String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        return path.isEmpty ? nil : path
    }

    func start() {
        guard process == nil else { return }
        state = .starting
        guard let node = findNode() else {
            state = .failed("Node.js 22.5 or newer is required. Install it from nodejs.org, then restart KDEKO.")
            return
        }
        let res = Bundle.main.resourceURL!
        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [res.appendingPathComponent("app/server/kdeko.mjs").path]
        var env = ProcessInfo.processInfo.environment
        env["KDEKO_SUPERVISED"] = "1"
        env["KDEKO_WEB_DIR"] = res.appendingPathComponent("app/web").path
        env["KDEKO_MEDIAKEY_BIN"] = res.appendingPathComponent("bin/kdeko-mediakey").path
        env["NODE_ENV"] = "production"
        p.environment = env

        let out = Pipe()
        let input = Pipe() // the server exits when this closes, so it never outlives the app
        p.standardOutput = out
        p.standardError = out
        p.standardInput = input
        stdinPipe = input

        out.fileHandleForReading.readabilityHandler = { [weak self] h in
            let data = h.availableData
            guard !data.isEmpty, let self else { return }
            self.appendLog(data)
            self.buffer += String(decoding: data, as: UTF8.self)
            while let nl = self.buffer.firstIndex(of: "\n") {
                let line = String(self.buffer[..<nl])
                self.buffer = String(self.buffer[self.buffer.index(after: nl)...])
                self.handle(line: line)
            }
        }
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async {
                guard let self, self.process === proc else { return }
                self.exited(status: proc.terminationStatus)
            }
        }
        do {
            try p.run()
            process = p
        } catch {
            state = .failed("Could not start the server: \(error.localizedDescription)")
        }
    }

    private func handle(line: String) {
        guard line.hasPrefix("KDEKO_READY "),
              let json = line.dropFirst("KDEKO_READY ".count).data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
              let port = obj["port"] as? Int else { return }
        let urls = obj["urls"] as? [String] ?? []
        DispatchQueue.main.async { self.state = .running(port: port, urls: urls) }
    }

    private func appendLog(_ data: Data) {
        if let h = try? FileHandle(forWritingTo: logURL) {
            h.seekToEndOfFile(); h.write(data); try? h.close()
        } else {
            try? data.write(to: logURL)
        }
    }

    private func exited(status: Int32) {
        (process?.standardOutput as? Pipe)?.fileHandleForReading.readabilityHandler = nil
        process = nil
        stdinPipe = nil
        // Restart after a crash, but give up if it keeps crashing.
        crashes = crashes.filter { $0.timeIntervalSinceNow > -60 } + [Date()]
        if crashes.count > 4 {
            state = .failed("The server keeps stopping (exit \(status)). See the log for details.")
            return
        }
        state = .starting
        DispatchQueue.main.asyncAfter(deadline: .now() + Double(crashes.count)) { self.start() }
    }

    func stop() {
        guard let p = process else { return }
        // Detach first so an intentional stop isn't mistaken for a crash.
        p.terminationHandler = nil
        (p.standardOutput as? Pipe)?.fileHandleForReading.readabilityHandler = nil
        p.terminate()
        p.waitUntilExit()
        process = nil
        stdinPipe = nil
    }

    func restart() {
        stop()
        crashes = []
        start()
    }
}

// MARK: - Menu bar

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let server = Server()
    private var item: NSStatusItem!
    private let menu = NSMenu()

    func applicationDidFinishLaunching(_ note: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        menu.delegate = self
        item.menu = menu
        updateIcon()
        server.onChange = { [weak self] in
            self?.updateIcon()
            self?.openOnFirstRun()
        }
        server.start()
    }

    func applicationWillTerminate(_ note: Notification) { server.stop() }

    private func updateIcon() {
        let symbol: String
        switch server.state {
        case .running: symbol = "square.grid.2x2.fill"
        case .starting: symbol = "square.grid.2x2"
        case .failed: symbol = "exclamationmark.triangle"
        }
        let image = NSImage(systemSymbolName: symbol, accessibilityDescription: "KDEKO")
        image?.isTemplate = true
        item.button?.image = image
        item.button?.toolTip = statusText
    }

    private var statusText: String {
        switch server.state {
        case .starting: return "KDEKO is starting…"
        case let .running(port, _): return "KDEKO is running on port \(port)"
        case let .failed(msg): return msg
        }
    }

    private var port: Int? {
        if case let .running(port, _) = server.state { return port }
        return nil
    }

    /// Opens the control deck the first time the app runs, so new users land somewhere useful.
    private func openOnFirstRun() {
        guard port != nil, !UserDefaults.standard.bool(forKey: "openedOnce") else { return }
        UserDefaults.standard.set(true, forKey: "openedOnce")
        open("#devices")
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let status = NSMenuItem(title: statusText, action: nil, keyEquivalent: "")
        status.isEnabled = false
        menu.addItem(status)
        menu.addItem(.separator())

        let running = port != nil
        add("Open Control Deck", #selector(openDeck), key: "o", enabled: running)
        add("Connect a Device…", #selector(openDevices), enabled: running)
        add("Monitor", #selector(openMonitor), enabled: running)

        if case let .running(_, urls) = server.state, !urls.isEmpty {
            let sub = NSMenu()
            for url in urls {
                let i = NSMenuItem(title: url, action: #selector(copyURL(_:)), keyEquivalent: "")
                i.target = self
                i.representedObject = url
                i.toolTip = "Copy"
                sub.addItem(i)
            }
            let parent = NSMenuItem(title: "Network Addresses", action: nil, keyEquivalent: "")
            parent.submenu = sub
            menu.addItem(parent)
        }

        menu.addItem(.separator())
        let login = add("Start at Login", #selector(toggleLogin))
        login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        add("Settings…", #selector(openSettings), key: ",", enabled: running)
        add("Show Server Log", #selector(showLog))
        add("Restart Server", #selector(restartServer))
        menu.addItem(.separator())
        add("Quit KDEKO", #selector(quit), key: "q")
    }

    @discardableResult
    private func add(_ title: String, _ action: Selector, key: String = "", enabled: Bool = true) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: enabled ? action : nil, keyEquivalent: key)
        i.target = self
        i.isEnabled = enabled
        menu.addItem(i)
        return i
    }

    private func open(_ hash: String = "") {
        guard let port, let url = URL(string: "http://localhost:\(port)/\(hash)") else { return }
        NSWorkspace.shared.open(url)
    }

    @objc private func openDeck() { open() }
    @objc private func openDevices() { open("#devices") }
    @objc private func openMonitor() { open("#monitor") }
    @objc private func openSettings() { open("#settings") }

    @objc private func copyURL(_ sender: NSMenuItem) {
        guard let url = sender.representedObject as? String else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(url, forType: .string)
    }

    @objc private func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() }
            else { try SMAppService.mainApp.register() }
        } catch {
            let alert = NSAlert()
            alert.messageText = "Couldn't change Start at Login"
            alert.informativeText = "\(error.localizedDescription)\n\nMove KDEKO to the Applications folder and try again."
            alert.runModal()
        }
    }

    @objc private func showLog() { NSWorkspace.shared.open(URL(fileURLWithPath: server.logPath)) }
    @objc private func restartServer() { server.restart() }
    @objc private func quit() { NSApp.terminate(nil) }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
