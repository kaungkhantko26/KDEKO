import AppKit
import Combine

/// What the island shows about a music source. Mirrors the server's NowPlaying (only the fields used here).
struct IslandTrack: Decodable, Equatable {
    let app: String
    let state: String
    let title: String
    let artist: String
    let album: String
    let duration: Double
    let position: Double
    let key: String
    let artwork: String?
    let thumbnail: String?
    let limited: Bool?
    let browser: String?

    var playing: Bool { state == "playing" }
}

private struct NowPlayingMessage: Decodable {
    let type: String
    let np: IslandTrack?
    let all: [IslandTrack]?
    let preferred: String?
    let blocked: [String]?
}

/// Live state for the island, fed by a WebSocket to KDEKO's own server on this Mac (it's the host,
/// so no pairing is needed), plus events from the app: updates, screen unlock.
final class IslandModel: ObservableObject {
    enum Banner: Equatable {
        case update(String)
        case unlocked
    }

    @Published private(set) var track: IslandTrack?
    @Published private(set) var sources: [IslandTrack] = []
    @Published private(set) var preferred: String?
    /// Browsers that refused to let KDEKO read their YouTube tabs (macOS Automation permission).
    @Published private(set) var blocked: [String] = []
    /// When `track` was received, so progress can advance locally between updates.
    @Published private(set) var receivedAt = Date()
    @Published private(set) var artwork: NSImage?
    @Published var update: String?
    /// A short-lived banner that expands the island on its own.
    @Published var banner: Banner?

    var onOpenKDEKO: (() -> Void)?
    var onUpdate: (() -> Void)?

    private var port: Int?
    private var socket: URLSessionWebSocketTask?
    private var retry: Timer?
    private var artworkKey: String?
    private var bannerTimer: Timer?

    // MARK: Connection

    func connect(port: Int?) {
        guard port != self.port else { return }
        self.port = port
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        guard let port else { return }
        open(port: port)
    }

    private func open(port: Int) {
        var req = URLRequest(url: URL(string: "ws://localhost:\(port)/ws")!)
        req.setValue("http://localhost:\(port)", forHTTPHeaderField: "Origin")
        let task = URLSession.shared.webSocketTask(with: req)
        socket = task
        task.resume()
        send(["type": "nowplaying", "on": true])
        receive(task)
    }

    private func receive(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self, task === self.socket else { return }
            switch result {
            case let .success(.string(text)):
                self.handle(text)
                self.receive(task)
            case .success:
                self.receive(task)
            case .failure:
                DispatchQueue.main.async { self.scheduleReconnect() }
            }
        }
    }

    private func scheduleReconnect() {
        retry?.invalidate()
        retry = Timer.scheduledTimer(withTimeInterval: 2, repeats: false) { [weak self] _ in
            guard let self, let port = self.port else { return }
            self.open(port: port)
        }
    }

    private func handle(_ text: String) {
        guard let data = text.data(using: .utf8),
              let msg = try? JSONDecoder().decode(NowPlayingMessage.self, from: data),
              msg.type == "nowplaying" else { return }
        DispatchQueue.main.async {
            self.track = msg.np
            self.sources = msg.all ?? (msg.np.map { [$0] } ?? [])
            self.preferred = msg.preferred
            self.blocked = msg.blocked ?? []
            self.receivedAt = Date()
            self.loadArtwork(for: msg.np)
        }
    }

    private func send(_ obj: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj), let text = String(data: data, encoding: .utf8) else { return }
        socket?.send(.string(text)) { _ in }
    }

    // MARK: Controls

    func control(_ op: String) {
        guard let app = track?.app else { return }
        send(["type": "player", "app": app, "op": op])
    }

    func choose(source app: String?) {
        send(["type": "player-prefer", "app": app as Any])
    }

    /// Opens the Automation list in System Settings, where KDEKO can be allowed to read each browser.
    func openAutomationSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation") { NSWorkspace.shared.open(url) }
    }

    // MARK: Artwork

    private func loadArtwork(for t: IslandTrack?) {
        guard let t else { artwork = nil; artworkKey = nil; return }
        guard t.key != artworkKey else { return }
        artworkKey = t.key
        artwork = nil
        var url: URL?
        if let path = t.artwork, let port { url = URL(string: "http://localhost:\(port)\(path)") }
        else if let thumb = t.thumbnail, thumb.hasPrefix("https://i.ytimg.com/") { url = URL(string: thumb) }
        guard let url else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data, let image = NSImage(data: data) else { return }
            DispatchQueue.main.async { if self?.artworkKey == t.key { self?.artwork = image } }
        }.resume()
    }

    // MARK: Banners

    func show(_ banner: Banner, for seconds: TimeInterval) {
        bannerTimer?.invalidate()
        self.banner = banner
        bannerTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            self?.banner = nil
        }
    }

    func dismissBanner() {
        bannerTimer?.invalidate()
        banner = nil
    }

    /// Progress of the current track, advanced locally between server updates.
    func position(at now: Date) -> Double {
        guard let t = track else { return 0 }
        let p = t.position + (t.playing ? now.timeIntervalSince(receivedAt) : 0)
        return t.duration > 0 ? min(t.duration, p) : p
    }
}

/// Locks the screen the way the Lock Screen menu item does.
enum ScreenLock {
    static func lock() {
        typealias Fn = @convention(c) () -> Void
        if let handle = dlopen("/System/Library/PrivateFrameworks/login.framework/Versions/Current/login", RTLD_LAZY),
           let sym = dlsym(handle, "SACLockScreenImmediate") {
            unsafeBitCast(sym, to: Fn.self)()
            return
        }
        // Fallback: the standard ⌃⌘Q shortcut (needs Accessibility).
        let src = CGEventSource(stateID: .hidSystemState)
        for down in [true, false] {
            let e = CGEvent(keyboardEventSource: src, virtualKey: 12, keyDown: down) // Q
            e?.flags = [.maskCommand, .maskControl]
            e?.post(tap: .cghidEventTap)
        }
    }
}
