// Supervises the bundled Node server: starts it, parses its ready line, restarts it after crashes.
import AppKit

// MARK: - Server supervisor

final class Server {
    enum State: Equatable { case starting, running(port: Int, urls: [String]), failed(String) }

    private(set) var state: State = .starting { didSet { DispatchQueue.main.async { self.onChange?() } } }
    var onChange: (() -> Void)?
    /// A paired device asked for the update prompt (the user still confirms on the Mac).
    var onUpdateRequest: (() -> Void)?
    /// A button was blocked because KDEKO doesn't have Accessibility permission yet.
    var onAccessibilityRequest: (() -> Void)?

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
        env["KDEKO_BIN_DIR"] = res.appendingPathComponent("bin").path
        env["NODE_ENV"] = "production"
        env["KDEKO_VERSION"] = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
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
        if line == "KDEKO_REQUEST_ACCESSIBILITY" {
            DispatchQueue.main.async { self.onAccessibilityRequest?() }
            return
        }
        if line == "KDEKO_REQUEST_UPDATE" {
            DispatchQueue.main.async { self.onUpdateRequest?() }
            return
        }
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

    /// Sends a one-line message to the server over its stdin (e.g. which update is available).
    func send(_ line: String) {
        guard let handle = stdinPipe?.fileHandleForWriting else { return }
        try? handle.write(contentsOf: Data((line + "\n").utf8))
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
