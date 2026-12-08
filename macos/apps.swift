// Lists and controls the Mac's open (Dock) apps using NSWorkspace, which needs no extra permissions.
// usage: kdeko-apps list
//        kdeko-apps activate|quit|forcequit <pid>
import AppKit

let args = CommandLine.arguments
let command = args.count > 1 ? args[1] : ""

switch command {
case "list":
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
    // Skip apps still launching or already gone (pid -1), and KDEKO itself.
    let apps = NSWorkspace.shared.runningApplications.filter {
        $0.activationPolicy == .regular && $0.processIdentifier > 0 && $0.bundleIdentifier != "app.kdeko.KDEKO"
    }
    let list: [[String: Any]] = apps.map { app in
        [
            "pid": Int(app.processIdentifier),
            "name": app.localizedName ?? app.bundleURL?.deletingPathExtension().lastPathComponent ?? "App",
            "bundleId": app.bundleIdentifier ?? "",
            "path": app.bundleURL?.path ?? "",
            "active": app.processIdentifier == front,
            "hidden": app.isHidden,
            "launched": app.launchDate?.timeIntervalSince1970 ?? 0,
        ]
    }
    let data = try JSONSerialization.data(withJSONObject: list)
    FileHandle.standardOutput.write(data)

case "activate", "quit", "forcequit":
    // Only ordinary Dock apps can be targeted, never background processes.
    guard args.count > 2, let pid = Int32(args[2]),
          let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy == .regular else { exit(3) }
    let ok: Bool
    switch command {
    case "quit": ok = app.terminate() // normal quit: the app can still ask to save
    case "forcequit": ok = app.forceTerminate()
    default: ok = app.activate(options: [.activateAllWindows])
    }
    exit(ok ? 0 : 1)

default:
    FileHandle.standardError.write("usage: kdeko-apps list | activate|quit|forcequit <pid>\n".data(using: .utf8)!)
    exit(2)
}
