// Renders the KDEKO app icon (the 2×2 grid mark) into an .iconset folder for iconutil.
// usage: swift make-icon.swift <output.iconset>
import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

func render(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(px)
    // macOS icon grid: ~80% body with rounded corners, leaving room for the system shadow.
    let inset = s * 0.1
    let body = NSRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
    NSColor(srgbRed: 0x37 / 255, green: 0x35 / 255, blue: 0x2f / 255, alpha: 1).setFill()
    NSBezierPath(roundedRect: body, xRadius: body.width * 0.225, yRadius: body.width * 0.225).fill()
    let cell = body.width * 0.22
    let gap = body.width * 0.06
    let origin = body.midX - cell - gap / 2
    for (i, (cx, cy)) in [(0, 1), (1, 1), (0, 0), (1, 0)].enumerated() {
        let r = NSRect(x: origin + CGFloat(cx) * (cell + gap), y: origin + CGFloat(cy) * (cell + gap), width: cell, height: cell)
        NSColor.white.withAlphaComponent(i == 3 ? 0.45 : 1).setFill()
        NSBezierPath(roundedRect: r, xRadius: cell * 0.2, yRadius: cell * 0.2).fill()
    }
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

for size in [16, 32, 128, 256, 512] {
    try render(size).write(to: out.appendingPathComponent("icon_\(size)x\(size).png"))
    try render(size * 2).write(to: out.appendingPathComponent("icon_\(size)x\(size)@2x.png"))
}
