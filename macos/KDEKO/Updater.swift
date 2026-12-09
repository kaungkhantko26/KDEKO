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
        let notes = Self.plainNotes(release.notes)
        alert.informativeText = "You have \(current). Update now? KDEKO restarts afterwards and your devices reconnect automatically."
            + (notes.isEmpty ? "" : "\n\nWhat’s new\n" + notes)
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

    /// Release notes are Markdown; alerts show plain text. Keeps the list, drops formatting and links.
    static func plainNotes(_ markdown: String, limit: Int = 520) -> String {
        var lines: [String] = []
        for raw in markdown.replacingOccurrences(of: "\r", with: "").components(separatedBy: "\n") {
            var line = raw.trimmingCharacters(in: .whitespaces)
            let indented = raw.hasPrefix("  ") || raw.hasPrefix("\t")
            // GitHub's auto-generated extras and bare links aren't useful in an alert.
            if line.localizedCaseInsensitiveContains("full changelog") || line.localizedCaseInsensitiveContains("new contributors") { continue }
            if line.hasPrefix("http://") || line.hasPrefix("https://") { continue }
            // Headings become plain lines; the version heading is already the alert title.
            if line.hasPrefix("#") {
                line = line.drop(while: { $0 == "#" }).trimmingCharacters(in: .whitespaces)
                if line.lowercased().hasPrefix("what") && line.lowercased().contains("changed") { continue }
            }
            // [text](url) → text, then strip emphasis and code marks.
            line = line.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
            line = line.replacingOccurrences(of: #"(\*\*|__|`)"#, with: "", options: .regularExpression)
            line = line.replacingOccurrences(of: #"(?<![\w*])\*(?!\s)([^*]+)\*"#, with: "$1", options: .regularExpression)
            if line.hasPrefix("- ") || line.hasPrefix("* ") {
                line = (indented ? "   ◦ " : "• ") + line.dropFirst(2)
            }
            if line.isEmpty, lines.last?.isEmpty ?? true { continue }
            lines.append(line)
        }
        while lines.last?.isEmpty == true { lines.removeLast() }
        // Cut at a line boundary so the alert stays short.
        var out = ""
        for line in lines {
            if out.count + line.count + 1 > limit {
                while out.hasSuffix("\n") { out.removeLast() }
                out += out.isEmpty ? "" : "\n…"
                break
            }
            out += (out.isEmpty ? "" : "\n") + line
        }
        return out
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
        let progress = ProgressPanel(from: current, to: release.version)
        Task { @MainActor in
            do {
                let staged = try await prepare(release) { step, fraction, detail in progress.update(step: step, fraction: fraction, detail: detail) }
                progress.update(step: "Restarting KDEKO…", fraction: 1)
                try await Task.sleep(nanoseconds: 400_000_000)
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
    private func prepare(_ release: Release, status: @escaping (String, Double?, String) -> Void) async throws -> URL {
        let work = FileManager.default.temporaryDirectory.appendingPathComponent("kdeko-update-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)

        status("Downloading…", 0, "")
        let (tmp, response) = try await download(release.dmg) { done, total in
            let mb = { (b: Int64) in String(format: "%.1f", Double(b) / 1_000_000) }
            status("Downloading…", total > 0 ? Double(done) / Double(total) : nil, total > 0 ? "\(mb(done)) of \(mb(total)) MB" : "\(mb(done)) MB")
        }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw message("The download failed.") }
        let dmg = work.appendingPathComponent("KDEKO.dmg")
        try FileManager.default.moveItem(at: tmp, to: dmg)

        status("Checking the download is genuine…", nil, "Step 2 of 3")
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
        // Signed with a certificate (not ad hoc): the update must meet this app's own designated requirement,
        // i.e. the same bundle identifier and the same signing certificate. This is also what keeps
        // macOS permissions (Accessibility, Automation) across updates.
        if let requirement = designatedRequirement(Bundle.main.bundlePath), !requirement.hasPrefix("cdhash") {
            do {
                try run("/usr/bin/codesign", ["--verify", "--strict", "-R=\(requirement)", newApp.path])
            } catch {
                throw message("The new version isn't signed with KDEKO's certificate, so it wasn't installed.")
            }
        }

        status("Installing…", nil, "Step 3 of 3")
        let staged = work.appendingPathComponent("staged/KDEKO.app")
        try FileManager.default.createDirectory(at: staged.deletingLastPathComponent(), withIntermediateDirectories: true)
        try run("/usr/bin/ditto", [newApp.path, staged.path])
        return staged
    }

    /// Downloads to a temporary file, reporting bytes received as they arrive.
    private func download(_ url: URL, progress: @escaping (Int64, Int64) -> Void) async throws -> (URL, URLResponse) {
        try await withCheckedThrowingContinuation { cont in
            var observation: NSKeyValueObservation?
            let task = URLSession.shared.downloadTask(with: url) { tmp, response, error in
                observation?.invalidate()
                if let error { return cont.resume(throwing: error) }
                guard let tmp, let response else {
                    return cont.resume(throwing: NSError(domain: "KDEKO", code: 1, userInfo: [NSLocalizedDescriptionKey: "The download failed."]))
                }
                // The system deletes `tmp` when this handler returns, so keep a copy.
                let keep = FileManager.default.temporaryDirectory.appendingPathComponent("kdeko-\(UUID().uuidString).dmg")
                do {
                    try FileManager.default.moveItem(at: tmp, to: keep)
                    cont.resume(returning: (keep, response))
                } catch {
                    cont.resume(throwing: error)
                }
            }
            observation = task.progress.observe(\.completedUnitCount) { p, _ in
                let done = task.countOfBytesReceived, total = task.countOfBytesExpectedToReceive
                DispatchQueue.main.async { progress(done, total) }
                _ = p
            }
            task.resume()
        }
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

    /// The app's designated requirement, e.g. `identifier "app.kdeko.KDEKO" and certificate root = H"…"`.
    private func designatedRequirement(_ path: String) -> String? {
        let out = (try? run("/usr/bin/codesign", ["-d", "-r-", path], capture: true)) ?? ""
        guard let line = out.split(separator: "\n").first(where: { $0.hasPrefix("designated => ") }) else { return nil }
        return String(line.dropFirst("designated => ".count))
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
/// The window shown while an update downloads and installs: icon, versions, a real progress bar and the current step.
final class ProgressPanel {
    var window: NSPanel { panel }
    private let panel: NSPanel
    private let stepLabel = NSTextField(labelWithString: "")
    private let detailLabel = NSTextField(labelWithString: "")
    private let bar = NSProgressIndicator()

    init(from current: String, to version: String) {
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 380, height: 150), styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isMovableByWindowBackground = true
        panel.title = "Updating KDEKO"

        let icon = NSImageView(image: NSApp.applicationIconImage)
        icon.translatesAutoresizingMaskIntoConstraints = false
        icon.widthAnchor.constraint(equalToConstant: 48).isActive = true
        icon.heightAnchor.constraint(equalToConstant: 48).isActive = true

        let title = NSTextField(labelWithString: "Updating KDEKO")
        title.font = .systemFont(ofSize: 15, weight: .semibold)
        let versions = NSTextField(labelWithString: "\(current)  →  \(version)")
        versions.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        versions.textColor = .secondaryLabelColor
        let heading = NSStackView(views: [title, versions])
        heading.orientation = .vertical
        heading.alignment = .leading
        heading.spacing = 2
        let top = NSStackView(views: [icon, heading])
        top.spacing = 12

        bar.style = .bar
        bar.isIndeterminate = true
        bar.controlSize = .regular
        bar.startAnimation(nil)

        stepLabel.font = .systemFont(ofSize: 12, weight: .medium)
        detailLabel.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        detailLabel.textColor = .secondaryLabelColor
        detailLabel.alignment = .right
        let status = NSStackView(views: [stepLabel, NSView(), detailLabel])

        let stack = NSStackView(views: [top, bar, status])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 12
        stack.edgeInsets = NSEdgeInsets(top: 34, left: 24, bottom: 22, right: 24)
        for v in [bar, status] { v.translatesAutoresizingMaskIntoConstraints = false }
        panel.contentView = stack
        NSLayoutConstraint.activate([
            bar.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -48),
            status.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -48),
        ])
        panel.center()
        panel.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    /// `fraction` nil shows an animated bar for steps without measurable progress.
    func update(step: String, fraction: Double? = nil, detail: String = "") {
        stepLabel.stringValue = step
        detailLabel.stringValue = detail
        if let fraction {
            if bar.isIndeterminate { bar.stopAnimation(nil); bar.isIndeterminate = false; bar.minValue = 0; bar.maxValue = 1 }
            bar.doubleValue = fraction
        } else if !bar.isIndeterminate {
            bar.doubleValue = 0
            bar.isIndeterminate = true
            bar.startAnimation(nil)
        }
    }

    func close() { panel.close() }
}
