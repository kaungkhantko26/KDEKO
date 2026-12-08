// Updates KDEKO from GitHub Releases: checks for a newer version, downloads the DMG for this Mac,
// verifies its checksum and code signature, swaps the app in place and relaunches.
import AppKit
import CryptoKit

struct Release {
    let version: String
    let notes: String
    let page: URL
    let dmg: URL
    let checksum: URL?
}

final class Updater {
    /// Set when a newer release exists; the menu shows "Update to …".
    private(set) var available: Release?
    private(set) var busy = false
    var onChange: (() -> Void)?

    private let repo = Bundle.main.object(forInfoDictionaryKey: "KDEKOUpdateRepo") as? String ?? ""
    let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    private let defaults = UserDefaults.standard

    var automatic: Bool {
        get { defaults.object(forKey: "autoCheckUpdates") as? Bool ?? true }
        set { defaults.set(newValue, forKey: "autoCheckUpdates") }
    }

    /// Checks once a day in the background, starting shortly after launch.
    func startSchedule() {
        Timer.scheduledTimer(withTimeInterval: 3600, repeats: true) { [weak self] _ in self?.checkIfDue() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in self?.checkIfDue() }
    }

    private func checkIfDue() {
        guard automatic else { return }
        let last = defaults.double(forKey: "lastUpdateCheck")
        if Date().timeIntervalSince1970 - last > 24 * 3600 { check(userInitiated: false) }
    }

    func check(userInitiated: Bool) {
        guard !repo.isEmpty, !busy else { return }
        Task { @MainActor in
            do {
                let release = try await latestRelease()
                defaults.set(Date().timeIntervalSince1970, forKey: "lastUpdateCheck")
                if let release, Self.isNewer(release.version, than: current) {
                    available = release
                    onChange?()
                    // Background checks don't nag about a version the user chose to skip.
                    if userInitiated || defaults.string(forKey: "skippedVersion") != release.version { offer(release) }
                } else {
                    available = nil
                    onChange?()
                    if userInitiated { inform("You're up to date", "KDEKO \(current) is the latest version.") }
                }
            } catch {
                if userInitiated { inform("Couldn't check for updates", error.localizedDescription) }
            }
        }
    }

    // MARK: GitHub

    private func latestRelease() async throws -> Release? {
        var req = URLRequest(url: URL(string: "https://api.github.com/repos/\(repo)/releases/latest")!)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("KDEKO-Updater", forHTTPHeaderField: "User-Agent")
        req.timeoutInterval = 20
        let (data, response) = try await URLSession.shared.data(for: req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 404 { throw message("No published releases were found. (If the GitHub repository is private, others can't download updates from it.)") }
        guard status == 200, let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw message("GitHub returned an unexpected response (\(status)).") }
        let tag = (json["tag_name"] as? String ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "vV"))
        let assets = json["assets"] as? [[String: Any]] ?? []
        var arch = "arm64"
        #if arch(x86_64)
        arch = "x86_64"
        #endif
        func asset(_ suffix: String) -> URL? {
            assets.first { ($0["name"] as? String)?.hasSuffix(suffix) == true }.flatMap { ($0["browser_download_url"] as? String).flatMap(URL.init(string:)) }
        }
        guard let dmg = asset("-\(arch).dmg"), let page = (json["html_url"] as? String).flatMap(URL.init(string:)) else { return nil }
        return Release(version: tag, notes: json["body"] as? String ?? "", page: page, dmg: dmg, checksum: asset("-\(arch).dmg.sha256"))
    }

    static func isNewer(_ a: String, than b: String) -> Bool {
        let pa = a.split(separator: ".").map { Int($0) ?? 0 }, pb = b.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(pa.count, pb.count) {
            let x = i < pa.count ? pa[i] : 0, y = i < pb.count ? pb[i] : 0
            if x != y { return x > y }
        }
        return false
    }

    // MARK: Prompts

    func offer(_ release: Release) {
        let alert = NSAlert()
        alert.messageText = "KDEKO \(release.version) is available"
        let notes = release.notes.trimmingCharacters(in: .whitespacesAndNewlines)
        alert.informativeText = "You have \(current). Update now? KDEKO restarts afterwards and your devices reconnect automatically."
            + (notes.isEmpty ? "" : "\n\n" + String(notes.prefix(600)))
        alert.addButton(withTitle: "Update")
        alert.addButton(withTitle: "Later")
        alert.addButton(withTitle: "Skip This Version")
        NSApp.activate(ignoringOtherApps: true)
        switch alert.runModal() {
        case .alertFirstButtonReturn: install(release)
        case .alertThirdButtonReturn: defaults.set(release.version, forKey: "skippedVersion")
        default: break
        }
    }

    private func inform(_ title: String, _ text: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
    }

    private func message(_ text: String) -> NSError { NSError(domain: "KDEKO", code: 1, userInfo: [NSLocalizedDescriptionKey: text]) }

    // MARK: Install

    func install(_ release: Release) {
        let dest = Bundle.main.bundleURL
        guard FileManager.default.isWritableFile(atPath: dest.deletingLastPathComponent().path) else {
            inform("Can't update in place", "KDEKO can't write to \(dest.deletingLastPathComponent().path). Download the new version from the release page and replace the app manually.")
            NSWorkspace.shared.open(release.page)
            return
        }
        busy = true
        onChange?()
        let progress = ProgressPanel(title: "Updating KDEKO to \(release.version)…")
        Task { @MainActor in
            do {
                let staged = try await prepare(release) { progress.status = $0 }
                progress.close()
                try relaunch(replacing: dest, with: staged)
            } catch {
                progress.close()
                busy = false
                onChange?()
                inform("Update failed", "\(error.localizedDescription)\n\nYour current version was not changed.")
            }
        }
    }

    /// Downloads, verifies and copies the new app to a staging folder. Returns the staged app.
    private func prepare(_ release: Release, status: @escaping (String) -> Void) async throws -> URL {
        let work = FileManager.default.temporaryDirectory.appendingPathComponent("kdeko-update-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)

        status("Downloading…")
        let (tmp, response) = try await URLSession.shared.download(from: release.dmg)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw message("The download failed.") }
        let dmg = work.appendingPathComponent("KDEKO.dmg")
        try FileManager.default.moveItem(at: tmp, to: dmg)

        status("Verifying…")
        if let checksumURL = release.checksum {
            let (data, _) = try await URLSession.shared.data(from: checksumURL)
            let expected = String(decoding: data, as: UTF8.self).split(separator: " ").first.map(String.init)?.lowercased() ?? ""
            let actual = SHA256.hash(data: try Data(contentsOf: dmg, options: .mappedIfSafe)).map { String(format: "%02x", $0) }.joined()
            guard !expected.isEmpty, expected == actual else { throw message("The download didn't match its checksum.") }
        }

        let mount = work.appendingPathComponent("mnt")
        try run("/usr/bin/hdiutil", ["attach", dmg.path, "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount.path])
        defer { _ = try? run("/usr/bin/hdiutil", ["detach", mount.path, "-force"]) }
        let newApp = mount.appendingPathComponent("KDEKO.app")
        guard FileManager.default.fileExists(atPath: newApp.path) else { throw message("The download doesn't contain KDEKO.app.") }

        // The new app must be validly signed, and by the same developer as this one when this one is signed.
        try run("/usr/bin/codesign", ["--verify", "--strict", "--deep", newApp.path])
        if let team = teamID(Bundle.main.bundlePath), teamID(newApp.path) != team {
            throw message("The new version isn't signed by the same developer.")
        }

        status("Installing…")
        let staged = work.appendingPathComponent("staged/KDEKO.app")
        try FileManager.default.createDirectory(at: staged.deletingLastPathComponent(), withIntermediateDirectories: true)
        try run("/usr/bin/ditto", [newApp.path, staged.path])
        return staged
    }

    /// Hands off to a small script that swaps the bundles once this process exits, then reopens KDEKO.
    /// If the copy fails, the previous version is put back.
    private func relaunch(replacing dest: URL, with staged: URL) throws {
        let script = """
        while kill -0 "$1" 2>/dev/null; do sleep 0.2; done
        rm -rf "$2.old"
        mv "$2" "$2.old" || exit 1
        if ditto "$3" "$2"; then rm -rf "$2.old"; else rm -rf "$2"; mv "$2.old" "$2"; fi
        rm -rf "$(dirname "$(dirname "$3")")"
        open "$2"
        """
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", script, "kdeko-update", String(ProcessInfo.processInfo.processIdentifier), dest.path, staged.path]
        try p.run()
        NSApp.terminate(nil)
    }

    private func teamID(_ path: String) -> String? {
        let out = (try? run("/usr/bin/codesign", ["-dv", "--verbose=2", path], capture: true)) ?? ""
        let team = out.split(separator: "\n").first { $0.hasPrefix("TeamIdentifier=") }?.dropFirst("TeamIdentifier=".count)
        return team.map(String.init).flatMap { $0 == "not set" ? nil : $0 }
    }

    @discardableResult
    private func run(_ tool: String, _ args: [String], capture: Bool = false) throws -> String {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: tool)
        p.arguments = args
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = pipe
        try p.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        let out = String(decoding: data, as: UTF8.self)
        if p.terminationStatus != 0 && !capture { throw message("\(URL(fileURLWithPath: tool).lastPathComponent) failed: \(out.suffix(300))") }
        return out
    }
}

/// A small floating window with a spinner while an update downloads.
final class ProgressPanel {
    private let panel: NSPanel
    private let label = NSTextField(labelWithString: "")
    var status: String {
        get { label.stringValue }
        set { label.stringValue = newValue }
    }

    init(title: String) {
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 340, height: 96), styleMask: [.titled], backing: .buffered, defer: false)
        panel.title = title
        let spinner = NSProgressIndicator()
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.startAnimation(nil)
        let stack = NSStackView(views: [spinner, label])
        stack.spacing = 10
        stack.edgeInsets = NSEdgeInsets(top: 20, left: 20, bottom: 20, right: 20)
        panel.contentView = stack
        panel.center()
        panel.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func close() { panel.close() }
}
