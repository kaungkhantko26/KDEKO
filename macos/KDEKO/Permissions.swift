import AppKit
import ApplicationServices

/// Accessibility lets KDEKO press keys and use menus for deck buttons (brightness, shortcuts, PDF and
/// slide controls). The server runs inside this app, so macOS attributes those key presses to KDEKO.
final class Accessibility {
    var onChange: ((Bool) -> Void)?
    private(set) var trusted = AXIsProcessTrusted()
    private var poll: Timer?
    private var lastPrompt = Date.distantPast

    /// Shows macOS's own prompt and opens the Accessibility list, then watches until it's allowed.
    func request() {
        refresh()
        guard !trusted else { return }
        // Don't stack prompts if several buttons fail at once.
        guard Date().timeIntervalSince(lastPrompt) > 20 else { return }
        lastPrompt = Date()
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        _ = AXIsProcessTrustedWithOptions(options)
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
        watch()
    }

    /// Re-reads the permission (the user may change it in System Settings at any time).
    func refresh() {
        let now = AXIsProcessTrusted()
        guard now != trusted else { return }
        trusted = now
        onChange?(now)
        if now { poll?.invalidate(); poll = nil }
    }

    private func watch() {
        poll?.invalidate()
        var ticks = 0
        poll = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] t in
            ticks += 1
            self?.refresh()
            if ticks > 300 { t.invalidate() } // stop after 10 minutes
        }
    }
}
