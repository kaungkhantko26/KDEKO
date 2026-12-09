// KDEKO for Mac: a window with the control deck, a menu bar icon, and the local server behind both.
import AppKit
import ServiceManagement

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let server = Server()
    private let accessibility = Accessibility()
    private let island = IslandController()
    private let updater = Updater()
    private lazy var deck = DeckWindowController()
    private var item: NSStatusItem!
    private let statusMenu = NSMenu()

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMainMenu()
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusMenu.delegate = self
        item.menu = statusMenu

        deck.onCheckForUpdates = { [weak self] in self?.updater.check(userInitiated: true) }
        server.onChange = { [weak self] in self?.serverChanged() }
        updater.onChange = { [weak self] in
            guard let self else { return }
            self.buildMainMenu()
            self.shareUpdateStatus()
            // The island shows a one-time alert for each new version, then a dot until it's installed.
            let version = self.updater.available?.version
            if let version, version != self.island.model.update { self.island.model.show(.update(version), for: 8) }
            self.island.model.update = version
        }
        accessibility.onChange = { [weak self] _ in self?.shareAccessibility() }
        island.model.onOpenKDEKO = { [weak self] in self?.openDeck() }
        island.model.onUpdate = { [weak self] in
            guard let self, let release = self.updater.available, !self.updater.busy else { return }
            self.updater.offer(release)
        }
        island.start()
        server.onAccessibilityRequest = { [weak self] in self?.accessibility.request() }
        server.onUpdateRequest = { [weak self] in
            guard let self, let release = self.updater.available, !self.updater.busy else { return }
            self.updater.offer(release)
        }
        serverChanged()
        server.start()
        updater.startSchedule()

        // Started at login: stay in the menu bar. Opened by the user: show the window.
        let atLogin = NSAppleEventManager.shared().currentAppleEvent?.paramDescriptor(forKeyword: keyAELaunchedAsLogInItem)?.booleanValue == true
        if !atLogin { deck.show() }
    }

    func applicationWillTerminate(_ note: Notification) { server.stop() }

    /// Closing the window keeps KDEKO running so phones stay connected; quit from the menu.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        deck.show()
        return true
    }

    private func serverChanged() {
        updateIcon()
        deck.serverChanged(port: port, message: statusText)
        island.model.connect(port: port)
        shareUpdateStatus()
        shareAccessibility()
    }

    /// Tells the server whether key presses will work, for Settings and clearer errors.
    private func shareAccessibility() {
        guard port != nil else { return }
        accessibility.refresh()
        server.send("KDEKO_ACCESSIBILITY \(accessibility.trusted ? 1 : 0)")
    }

    func applicationDidBecomeActive(_ note: Notification) {
        // Coming back from System Settings: pick up a newly granted permission straight away.
        let before = accessibility.trusted
        accessibility.refresh()
        if accessibility.trusted != before { shareAccessibility() }
    }

    /// Lets the server tell every device (iPad, iPhone, this window) that an update is available.
    private func shareUpdateStatus() {
        guard port != nil else { return }
        server.send("KDEKO_UPDATE \(updater.available?.version ?? "")")
    }

    // MARK: Status

    private var port: Int? {
        if case let .running(port, _) = server.state { return port }
        return nil
    }

    private var statusText: String {
        switch server.state {
        case .starting: return "KDEKO is starting…"
        case let .running(port, _): return "KDEKO is running on port \(port)"
        case let .failed(msg): return msg
        }
    }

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

    // MARK: Main menu (needed for ⌘C / ⌘V in text fields, ⌘W, ⌘Q)

    private func buildMainMenu() {
        let main = NSMenu()

        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About KDEKO", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(menuItem(updater.available.map { "Update to \($0.version)…" } ?? "Check for Updates…", #selector(checkForUpdates)))
        appMenu.addItem(.separator())
        appMenu.addItem(menuItem("Settings…", #selector(openSettings), key: ","))
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide KDEKO", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let others = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        others.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit KDEKO", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        main.addItem(submenu: appMenu, title: "KDEKO")

        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        main.addItem(submenu: edit, title: "Edit")

        let view = NSMenu(title: "View")
        view.addItem(menuItem("Control Deck", #selector(openDeck), key: "1"))
        view.addItem(menuItem("Monitor", #selector(openMonitor), key: "2"))
        view.addItem(menuItem("Apps", #selector(openApps), key: "3"))
        view.addItem(menuItem("Storage", #selector(openStorage), key: "4"))
        view.addItem(menuItem("Devices", #selector(openDevices), key: "5"))
        view.addItem(.separator())
        view.addItem(menuItem("Reload", #selector(reload), key: "r"))
        view.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f").keyEquivalentModifierMask = [.command, .control]
        main.addItem(submenu: view, title: "View")

        let window = NSMenu(title: "Window")
        window.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        window.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        window.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        main.addItem(submenu: window, title: "Window")
        NSApp.windowsMenu = window

        NSApp.mainMenu = main
    }

    private func menuItem(_ title: String, _ action: Selector, key: String = "", enabled: Bool = true) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: enabled ? action : nil, keyEquivalent: key)
        i.target = self
        i.isEnabled = enabled
        return i
    }

    // MARK: Menu bar icon menu

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let status = NSMenuItem(title: statusText, action: nil, keyEquivalent: "")
        status.isEnabled = false
        menu.addItem(status)
        if let release = updater.available { menu.addItem(menuItem("Update to \(release.version)…", #selector(checkForUpdates), enabled: !updater.busy)) }
        menu.addItem(.separator())

        let running = port != nil
        menu.addItem(menuItem("Open KDEKO", #selector(openDeck), key: "o"))
        menu.addItem(menuItem("Connect a Device…", #selector(openDevices), enabled: running))
        menu.addItem(menuItem("Monitor", #selector(openMonitor), enabled: running))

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
        let islandItem = menuItem("Show Dynamic Island", #selector(toggleIsland))
        islandItem.state = island.enabled ? .on : .off
        menu.addItem(islandItem)
        let login = menuItem("Start at Login", #selector(toggleLogin))
        login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        menu.addItem(login)
        let auto = menuItem("Check for Updates Automatically", #selector(toggleAutoUpdate))
        auto.state = updater.automatic ? .on : .off
        menu.addItem(auto)
        menu.addItem(menuItem("Check for Updates…", #selector(checkForUpdates), enabled: !updater.busy))
        menu.addItem(menuItem("Show Server Log", #selector(showLog)))
        menu.addItem(menuItem("Restart Server", #selector(restartServer)))
        menu.addItem(.separator())
        menu.addItem(menuItem("Quit KDEKO", #selector(quit), key: "q"))
    }

    // MARK: Actions

    @objc private func toggleIsland() { island.enabled.toggle() }

    @objc private func openDeck() { deck.show(page: port == nil ? nil : "deck") }
    @objc private func openDevices() { deck.show(page: "devices") }
    @objc private func openMonitor() { deck.show(page: "monitor") }
    @objc private func openApps() { deck.show(page: "apps") }
    @objc private func openStorage() { deck.show(page: "storage") }
    @objc private func openSettings() { deck.show(page: "settings") }
    @objc private func reload() { deck.reload() }

    @objc private func checkForUpdates() {
        if let release = updater.available { updater.offer(release) } else { updater.check(userInitiated: true) }
    }

    @objc private func toggleAutoUpdate() { updater.automatic.toggle() }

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

private extension NSMenu {
    func addItem(submenu: NSMenu, title: String) {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.submenu = submenu
        addItem(item)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular) // a real app: Dock icon, app menu and window
app.run()
