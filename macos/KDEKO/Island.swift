import AppKit
import Combine
import SwiftUI

/// A Dynamic Island for the Mac: a black pill at the top centre of the screen (around the notch on
/// MacBooks) that shows what's playing and expands on hover into controls, a pixel pet, lock and
/// update alerts.
final class IslandController {
    let model = IslandModel()
    let pet = PetState()
    private var panel: NSPanel?
    private var expanded = false
    private var collapseTimer: Timer?
    private var observers: [Any] = []

    static let enabledKey = "islandEnabled"
    var enabled: Bool {
        get { UserDefaults.standard.object(forKey: Self.enabledKey) as? Bool ?? true }
        set {
            UserDefaults.standard.set(newValue, forKey: Self.enabledKey)
            newValue ? show() : hide()
        }
    }

    init() {
        let dnc = DistributedNotificationCenter.default()
        observers.append(dnc.addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in
            // Shown right after unlocking, like the lock animation on iPhone.
            self?.model.show(.unlocked, for: 2.6)
        })
        observers.append(NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            self?.layout(animated: false)
        })
        model.$banner.receive(on: RunLoop.main).sink { [weak self] _ in self?.layout(animated: true) }.store(in: &bag)
        // Rows can appear while expanded (a notice, an update): resize to fit.
        Publishers.Merge3(model.$blocked.map { _ in () }, model.$update.map { _ in () }, model.$track.map { $0?.duration ?? 0 }.removeDuplicates().map { _ in () })
            .receive(on: RunLoop.main)
            .sink { [weak self] in if self?.expanded == true { self?.layout(animated: true) } }
            .store(in: &bag)
    }
    private var bag = Set<AnyCancellable>()

    func start() { if enabled { show() } }

    private func show() {
        guard panel == nil else { return }
        let p = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = false
        // Above the menu bar so it can sit over the notch area.
        p.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.mainMenuWindow)) + 2)
        p.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        p.isMovable = false
        p.becomesKeyOnlyIfNeeded = true
        p.hidesOnDeactivate = false

        let hover = HoverView()
        hover.onEnter = { [weak self] in self?.setExpanded(true) }
        hover.onExit = { [weak self] in self?.scheduleCollapse() }
        let host = FirstClickHostingView(rootView: IslandView(model: model, pet: pet, geometry: geometry()))
        host.translatesAutoresizingMaskIntoConstraints = false
        hover.addSubview(host)
        NSLayoutConstraint.activate([
            host.leadingAnchor.constraint(equalTo: hover.leadingAnchor), host.trailingAnchor.constraint(equalTo: hover.trailingAnchor),
            host.topAnchor.constraint(equalTo: hover.topAnchor), host.bottomAnchor.constraint(equalTo: hover.bottomAnchor),
        ])
        p.contentView = hover
        panel = p
        hostView = host
        layout(animated: false)
        p.orderFrontRegardless()
    }
    private var hostView: FirstClickHostingView<IslandView>?

    private func hide() {
        panel?.orderOut(nil)
        panel = nil
        hostView = nil
    }

    private func setExpanded(_ on: Bool) {
        collapseTimer?.invalidate()
        guard expanded != on else { return }
        expanded = on
        layout(animated: true)
    }

    private func scheduleCollapse() {
        collapseTimer?.invalidate()
        collapseTimer = Timer.scheduledTimer(withTimeInterval: 0.35, repeats: false) { [weak self] _ in self?.setExpanded(false) }
    }

    /// Where the notch (or the middle of the menu bar) is on the main screen.
    struct Geometry {
        var notchWidth: CGFloat
        var topInset: CGFloat
        var hasNotch: Bool
    }

    private func geometry() -> Geometry {
        guard let screen = NSScreen.screens.first else { return Geometry(notchWidth: 0, topInset: 0, hasNotch: false) }
        let inset = screen.safeAreaInsets.top
        if inset > 0, let left = screen.auxiliaryTopLeftArea, let right = screen.auxiliaryTopRightArea {
            return Geometry(notchWidth: screen.frame.width - left.width - right.width, topInset: inset, hasNotch: true)
        }
        return Geometry(notchWidth: 0, topInset: NSStatusBar.system.thickness, hasNotch: false)
    }

    private func layout(animated: Bool) {
        guard let panel, let screen = NSScreen.screens.first else { return }
        let g = geometry()
        let open = expanded || model.banner != nil
        let collapsed = CGSize(width: g.hasNotch ? g.notchWidth + 96 : 210, height: g.hasNotch ? g.topInset : 30)
        // Expanded height follows the rows shown: base, progress bar, notice line, update row.
        var expandedHeight: CGFloat = 150
        if (model.track?.duration ?? 0) > 0 { expandedHeight += 22 }
        if !model.blocked.isEmpty || model.track?.limited == true { expandedHeight += 26 }
        if model.update != nil { expandedHeight += 32 }
        let size = open ? CGSize(width: max(collapsed.width, 470), height: (model.banner != nil && !expanded ? 84 : expandedHeight) + (g.hasNotch ? g.topInset : 8)) : collapsed
        let top = screen.frame.maxY - (g.hasNotch ? 0 : 4)
        let frame = NSRect(x: screen.frame.midX - size.width / 2, y: top - size.height, width: size.width, height: size.height)
        hostView?.rootView = IslandView(model: model, pet: pet, geometry: g, expanded: expanded)
        if animated {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.28
                ctx.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.25, 1)
                panel.animator().setFrame(frame, display: true)
            }
        } else {
            panel.setFrame(frame, display: true)
        }
    }
}

// MARK: - AppKit helpers

/// Reports the pointer entering and leaving, whether or not KDEKO is the active app.
final class HoverView: NSView {
    var onEnter: (() -> Void)?
    var onExit: (() -> Void)?
    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseEntered(with event: NSEvent) { onEnter?() }
    override func mouseExited(with event: NSEvent) { onExit?() }
}

/// Buttons work on the first click even though the island never becomes the active window.
final class FirstClickHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// MARK: - Views

struct IslandView: View {
    @ObservedObject var model: IslandModel
    @ObservedObject var pet: PetState
    var geometry: IslandController.Geometry
    var expanded = false

    var body: some View {
        let open = expanded || model.banner != nil
        ZStack(alignment: .top) {
            IslandShape(radius: open ? 30 : (geometry.hasNotch ? 12 : 15), topRadius: geometry.hasNotch ? 0 : (open ? 30 : 15))
                .fill(Color.black)
            Group {
                if expanded { ExpandedIsland(model: model, pet: pet) }
                else if let banner = model.banner { BannerView(model: model, banner: banner) }
                else { CollapsedIsland(model: model, pet: pet, geometry: geometry) }
            }
            .padding(.top, open ? (geometry.hasNotch ? geometry.topInset + 6 : 14) : 0)
            .transition(.opacity)
        }
        .foregroundStyle(.white)
        .environment(\.colorScheme, .dark)
        .animation(.easeOut(duration: 0.2), value: expanded)
        .animation(.easeOut(duration: 0.2), value: model.banner)
    }
}

/// Rounded at the bottom; square at the top when it merges with the notch.
struct IslandShape: Shape {
    var radius: CGFloat
    var topRadius: CGFloat
    func path(in r: CGRect) -> Path {
        // Drawn by hand: uneven corner radii in SwiftUI need macOS 13.3, KDEKO supports 13.0.
        let t = min(topRadius, r.height / 2, r.width / 2), b = min(radius, r.height / 2, r.width / 2)
        var p = Path()
        p.move(to: CGPoint(x: r.minX + t, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX - t, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY + t), control: CGPoint(x: r.maxX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - b))
        p.addQuadCurve(to: CGPoint(x: r.maxX - b, y: r.maxY), control: CGPoint(x: r.maxX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX + b, y: r.maxY))
        p.addQuadCurve(to: CGPoint(x: r.minX, y: r.maxY - b), control: CGPoint(x: r.minX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX, y: r.minY + t))
        p.addQuadCurve(to: CGPoint(x: r.minX + t, y: r.minY), control: CGPoint(x: r.minX, y: r.minY))
        p.closeSubpath()
        return p
    }
}

struct Artwork: View {
    @ObservedObject var model: IslandModel
    var size: CGFloat
    var body: some View {
        Group {
            if let img = model.artwork {
                Image(nsImage: img).resizable().aspectRatio(contentMode: .fill)
            } else {
                ZStack {
                    Color.white.opacity(0.12)
                    Image(systemName: model.track?.app == "YouTube" ? "play.rectangle.fill" : "music.note").font(.system(size: size * 0.42))
                        .foregroundStyle(model.track?.app == "YouTube" ? Color(red: 1, green: 0.2, blue: 0.2) : .white.opacity(0.7))
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.22, style: .continuous))
    }
}

/// Animated level bars, like the iPhone's playing indicator.
struct Bars: View {
    var playing: Bool
    var color: Color = Color(red: 0.55, green: 0.92, blue: 0.7)
    var body: some View {
        TimelineView(.animation(minimumInterval: 0.08, paused: !playing)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            HStack(alignment: .center, spacing: 2) {
                ForEach(0..<4, id: \.self) { i in
                    let h = playing ? 4 + 9 * abs(sin(t * (3 + Double(i) * 0.9) + Double(i))) : 3
                    Capsule().fill(color).frame(width: 2.5, height: h)
                }
            }
            .frame(height: 14)
        }
    }
}

struct CollapsedIsland: View {
    @ObservedObject var model: IslandModel
    @ObservedObject var pet: PetState
    var geometry: IslandController.Geometry
    var body: some View {
        HStack(spacing: 0) {
            Group {
                if model.track != nil { Artwork(model: model, size: 20) }
                else { PixelPet(pet: pet, size: 20, interactive: false) }
            }
            .padding(.leading, 12)
            Spacer(minLength: geometry.hasNotch ? geometry.notchWidth : 8)
            Group {
                if model.update != nil {
                    Circle().fill(Color(red: 0.3, green: 0.6, blue: 1)).frame(width: 8, height: 8)
                } else if let t = model.track {
                    Bars(playing: t.playing)
                }
            }
            .padding(.trailing, 14)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct ExpandedIsland: View {
    @ObservedObject var model: IslandModel
    @ObservedObject var pet: PetState
    var body: some View {
        VStack(spacing: 10) {
            HStack(alignment: .center, spacing: 12) {
                if model.track != nil { Artwork(model: model, size: 58) }
                VStack(alignment: .leading, spacing: 2) {
                    if let t = model.track {
                        Text(t.title).font(.system(size: 14, weight: .semibold)).lineLimit(1)
                        Text(t.artist).font(.system(size: 12)).foregroundStyle(.white.opacity(0.6)).lineLimit(1)
                        Text(t.app == "YouTube" ? "YouTube · \(t.browser ?? "Browser")" : t.app).font(.system(size: 10)).foregroundStyle(.white.opacity(0.4))
                    } else {
                        Text("Nothing playing").font(.system(size: 14, weight: .semibold))
                        Text("Play something in Music, Spotify or YouTube.").font(.system(size: 12)).foregroundStyle(.white.opacity(0.6))
                    }
                }
                Spacer(minLength: 4)
                VStack(spacing: 2) {
                    PixelPet(pet: pet, size: 52)
                    HappinessBar(value: pet.happiness)
                }
            }

            if let t = model.track, t.duration > 0 { Progress(model: model, duration: t.duration) }

            HStack(spacing: 14) {
                SourceSwitcher(model: model)
                Spacer()
                IconButton(symbol: "backward.fill", size: 16, label: "Previous") { model.control("previous") }.disabled(model.track == nil)
                IconButton(symbol: model.track?.playing == true ? "pause.fill" : "play.fill", size: 22, label: model.track?.playing == true ? "Pause" : "Play") { model.control("playpause") }.disabled(model.track == nil)
                IconButton(symbol: "forward.fill", size: 16, label: "Next") { model.control("next") }.disabled(model.track == nil)
                Spacer()
                IconButton(symbol: "lock.fill", size: 13, label: "Lock screen") { ScreenLock.lock() }
                IconButton(symbol: "square.grid.2x2.fill", size: 13, label: "Open KDEKO") { model.onOpenKDEKO?() }
            }

            if !model.blocked.isEmpty {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Color(red: 1, green: 0.75, blue: 0.3))
                    Text("Allow KDEKO to see YouTube in \(model.blocked.joined(separator: " and "))")
                        .font(.system(size: 11, weight: .medium)).lineLimit(1)
                    Spacer()
                    Button("Open Settings") { model.openAutomationSettings() }.buttonStyle(PillButton(prominent: false))
                }
                .help("System Settings → Privacy & Security → Automation → KDEKO: turn on \(model.blocked.joined(separator: " and ")).")
            } else if model.track?.limited == true {
                Text("Title only: turn on “Allow JavaScript from Apple Events” in \(model.track?.browser ?? "the browser") for full control.")
                    .font(.system(size: 10)).foregroundStyle(.white.opacity(0.45)).lineLimit(1)
            }

            if let v = model.update {
                HStack {
                    Image(systemName: "arrow.down.circle.fill").foregroundStyle(Color(red: 0.4, green: 0.65, blue: 1))
                    Text("KDEKO \(v) is available").font(.system(size: 12, weight: .medium))
                    Spacer()
                    Button("Update") { model.onUpdate?() }.buttonStyle(PillButton())
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 14)
    }
}

struct Progress: View {
    @ObservedObject var model: IslandModel
    var duration: Double
    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { ctx in
            let p = model.position(at: ctx.date)
            HStack(spacing: 8) {
                Text(clock(p)).font(.system(size: 10).monospacedDigit()).foregroundStyle(.white.opacity(0.5))
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.white.opacity(0.15))
                        Capsule().fill(Color.white.opacity(0.85)).frame(width: geo.size.width * CGFloat(p / max(duration, 1)))
                    }
                }
                .frame(height: 4)
                Text("-" + clock(duration - p)).font(.system(size: 10).monospacedDigit()).foregroundStyle(.white.opacity(0.5))
            }
        }
    }
    private func clock(_ s: Double) -> String {
        let t = max(0, Int(s))
        return "\(t / 60):" + String(format: "%02d", t % 60)
    }
}

/// Switch between Music, Spotify and YouTube when more than one is open.
struct SourceSwitcher: View {
    @ObservedObject var model: IslandModel
    var body: some View {
        HStack(spacing: 4) {
            if model.sources.count > 1 {
                ForEach(model.sources, id: \.app) { s in
                    let on = s.app == model.track?.app
                    Button { model.choose(source: s.app) } label: {
                        Image(systemName: symbol(s.app)).font(.system(size: 11, weight: .semibold))
                            .frame(width: 24, height: 22)
                            .background(on ? Color.white.opacity(0.22) : Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 6))
                    }
                    .buttonStyle(.plain)
                    .help(s.app)
                    .accessibilityLabel("Show \(s.app)")
                }
            }
        }
        .frame(minWidth: 60, alignment: .leading)
    }
    private func symbol(_ app: String) -> String {
        switch app { case "Spotify": return "dot.radiowaves.left.and.right"; case "YouTube": return "play.rectangle.fill"; default: return "music.note" }
    }
}

struct HappinessBar: View {
    var value: Double
    var body: some View {
        HStack(spacing: 2) {
            ForEach(0..<5, id: \.self) { i in
                Image(systemName: Double(i) * 20 < value ? "heart.fill" : "heart").font(.system(size: 6))
                    .foregroundStyle(Color(red: 1, green: 0.45, blue: 0.55).opacity(Double(i) * 20 < value ? 1 : 0.4))
            }
        }
        .accessibilityLabel("Happiness \(Int(value)) percent")
    }
}

struct BannerView: View {
    @ObservedObject var model: IslandModel
    var banner: IslandModel.Banner
    @State private var opened = false
    var body: some View {
        HStack(spacing: 12) {
            switch banner {
            case .unlocked:
                ZStack {
                    Image(systemName: "faceid").font(.system(size: 26, weight: .light)).opacity(opened ? 0 : 1).scaleEffect(opened ? 0.6 : 1)
                    Image(systemName: "lock.open.fill").font(.system(size: 22)).foregroundStyle(Color(red: 0.55, green: 0.92, blue: 0.7)).opacity(opened ? 1 : 0).scaleEffect(opened ? 1 : 0.6)
                }
                .frame(width: 34)
                Text("Welcome back").font(.system(size: 14, weight: .semibold))
                Spacer()
            case let .update(v):
                Image(systemName: "arrow.down.circle.fill").font(.system(size: 22)).foregroundStyle(Color(red: 0.4, green: 0.65, blue: 1))
                VStack(alignment: .leading, spacing: 1) {
                    Text("KDEKO \(v) is available").font(.system(size: 13, weight: .semibold))
                    Text("Installs in a few seconds and keeps your settings.").font(.system(size: 11)).foregroundStyle(.white.opacity(0.6))
                }
                Spacer()
                Button("Later") { model.dismissBanner() }.buttonStyle(PillButton(prominent: false))
                Button("Update") { model.dismissBanner(); model.onUpdate?() }.buttonStyle(PillButton())
            }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 12)
        .onAppear { withAnimation(.spring(response: 0.45, dampingFraction: 0.7).delay(0.5)) { opened = true } }
    }
}

struct IconButton: View {
    var symbol: String
    var size: CGFloat
    var label: String
    var action: () -> Void
    @Environment(\.isEnabled) private var isEnabled
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: size, weight: .semibold))
                .frame(width: size + 18, height: size + 14)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(isEnabled ? 1 : 0.3)
        .help(label)
        .accessibilityLabel(label)
    }
}

struct PillButton: ButtonStyle {
    var prominent = true
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12, weight: .semibold))
            .padding(.horizontal, 12).padding(.vertical, 5)
            .background(prominent ? Color(red: 0.2, green: 0.5, blue: 1) : Color.white.opacity(0.14), in: Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}
