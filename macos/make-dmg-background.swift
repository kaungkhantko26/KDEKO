// Draws the KDEKO DMG window background at 1x and 2x, in the app's minimal Notion-style look.
//   swift macos/make-dmg-background.swift <output folder> <arm64|x86_64>
// Layout matches scripts/package-macos.sh: a 660 × 400 window with icon centers at (170, 190) and (490, 190).
import AppKit

let size = CGSize(width: 660, height: 400)
let ink = NSColor(srgbRed: 0x37 / 255, green: 0x35 / 255, blue: 0x2f / 255, alpha: 1) // Notion text color

/// Notion's muted palette: (tile fill, accent).
let palette: [(NSColor, NSColor)] = [
    (NSColor(srgbRed: 0xe7 / 255, green: 0xf3 / 255, blue: 0xf8 / 255, alpha: 1), NSColor(srgbRed: 0x33 / 255, green: 0x7e / 255, blue: 0xa9 / 255, alpha: 1)), // blue
    (NSColor(srgbRed: 0xfb / 255, green: 0xf3 / 255, blue: 0xdb / 255, alpha: 1), NSColor(srgbRed: 0xcb / 255, green: 0x91 / 255, blue: 0x2f / 255, alpha: 1)), // yellow
    (NSColor(srgbRed: 0xed / 255, green: 0xf3 / 255, blue: 0xec / 255, alpha: 1), NSColor(srgbRed: 0x44 / 255, green: 0x83 / 255, blue: 0x61 / 255, alpha: 1)), // green
    (NSColor(srgbRed: 0xfd / 255, green: 0xeb / 255, blue: 0xec / 255, alpha: 1), NSColor(srgbRed: 0xd4 / 255, green: 0x4c / 255, blue: 0x47 / 255, alpha: 1)), // red
    (NSColor(srgbRed: 0xf6 / 255, green: 0xf3 / 255, blue: 0xf9 / 255, alpha: 1), NSColor(srgbRed: 0x90 / 255, green: 0x65 / 255, blue: 0xb0 / 255, alpha: 1)), // purple
    (NSColor(srgbRed: 0xf1 / 255, green: 0xf1 / 255, blue: 0xef / 255, alpha: 1), NSColor(srgbRed: 0x78 / 255, green: 0x77 / 255, blue: 0x74 / 255, alpha: 1)), // gray
]

/// A small deck tile: a rounded card like a KDEKO button, holding the logo's 2×2 grid in the accent color.
func tile(_ context: CGContext, at center: CGPoint, angle: CGFloat, colors: (NSColor, NSColor), scale: CGFloat = 1) {
    context.saveGState()
    context.translateBy(x: center.x, y: center.y)
    context.rotate(by: angle)
    context.scaleBy(x: scale, y: scale)
    context.setShadow(offset: CGSize(width: 0, height: -1.5), blur: 5, color: NSColor.black.withAlphaComponent(0.10).cgColor)
    context.beginTransparencyLayer(auxiliaryInfo: nil)

    let card = CGRect(x: -22, y: -22, width: 44, height: 44)
    context.addPath(CGPath(roundedRect: card, cornerWidth: 10, cornerHeight: 10, transform: nil))
    context.setFillColor(colors.0.cgColor)
    context.fillPath()
    context.addPath(CGPath(roundedRect: card.insetBy(dx: 0.5, dy: 0.5), cornerWidth: 10, cornerHeight: 10, transform: nil))
    context.setStrokeColor(ink.withAlphaComponent(0.08).cgColor)
    context.setLineWidth(1)
    context.strokePath()

    let cell: CGFloat = 8.5, gap: CGFloat = 3
    for (i, (cx, cy)) in [(0, 1), (1, 1), (0, 0), (1, 0)].enumerated() {
        let r = CGRect(x: -cell - gap / 2 + CGFloat(cx) * (cell + gap), y: -cell - gap / 2 + CGFloat(cy) * (cell + gap), width: cell, height: cell)
        context.addPath(CGPath(roundedRect: r, cornerWidth: 2, cornerHeight: 2, transform: nil))
        context.setFillColor(colors.1.withAlphaComponent(i == 3 ? 0.45 : 1).cgColor)
        context.fillPath()
    }
    context.endTransparencyLayer()
    context.restoreGState()
}

func draw(scale: CGFloat, arch: String) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * scale), pixelsHigh: Int(size.height * scale),
                               bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = size // points; the context maps them to pixels
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let context = NSGraphicsContext.current!.cgContext

    // Warm off-white, like a Notion page, a touch deeper toward the bottom.
    let gradient = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB),
                              colors: [NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 1).cgColor,
                                       NSColor(srgbRed: 0.968, green: 0.968, blue: 0.961, alpha: 1).cgColor] as CFArray,
                              locations: [0, 1])!
    context.drawLinearGradient(gradient, start: CGPoint(x: 0, y: size.height), end: .zero, options: [])

    // Dotted arrow from the app to Applications (Finder y = 190 is y = 210 here, measured from the bottom).
    let y: CGFloat = 210
    context.setStrokeColor(ink.withAlphaComponent(0.22).cgColor)
    context.setLineWidth(4)
    context.setLineCap(.round)
    context.setLineDash(phase: 0, lengths: [1, 11])
    context.move(to: CGPoint(x: 262, y: y))
    context.addLine(to: CGPoint(x: 384, y: y))
    context.strokePath()
    context.setLineDash(phase: 0, lengths: [])
    context.setLineJoin(.round)
    context.move(to: CGPoint(x: 382, y: y + 11))
    context.addLine(to: CGPoint(x: 396, y: y))
    context.addLine(to: CGPoint(x: 382, y: y - 11))
    context.strokePath()

    // Scattered deck tiles, kept clear of the two icons and their labels.
    tile(context, at: CGPoint(x: 330, y: 328), angle: 0.08, colors: palette[0])
    tile(context, at: CGPoint(x: 70, y: 334), angle: -0.22, colors: palette[1], scale: 0.85)
    tile(context, at: CGPoint(x: 596, y: 326), angle: 0.26, colors: palette[2], scale: 0.9)
    tile(context, at: CGPoint(x: 62, y: 112), angle: 0.18, colors: palette[3], scale: 0.75)
    tile(context, at: CGPoint(x: 600, y: 106), angle: -0.2, colors: palette[4], scale: 0.8)
    tile(context, at: CGPoint(x: 330, y: 112), angle: -0.1, colors: palette[5], scale: 0.7)

    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = .center
    NSAttributedString(string: "Drag KDEKO to Applications to install", attributes: [
        .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
        .foregroundColor: ink.withAlphaComponent(0.75),
        .paragraphStyle: paragraph,
    ]).draw(in: CGRect(x: 0, y: 40, width: size.width, height: 20))
    let chip = arch == "x86_64" ? "Intel" : "Apple silicon"
    NSAttributedString(string: "Free · \(chip) · macOS 13 or later", attributes: [
        .font: NSFont.systemFont(ofSize: 11),
        .foregroundColor: ink.withAlphaComponent(0.45),
        .paragraphStyle: paragraph,
    ]).draw(in: CGRect(x: 0, y: 22, width: size.width, height: 16))

    NSGraphicsContext.restoreGraphicsState()
    return rep
}

let args = CommandLine.arguments
let folder = URL(fileURLWithPath: args.count > 1 ? args[1] : ".")
let arch = args.count > 2 ? args[2] : "arm64"
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
for (scale, name) in [(CGFloat(1), "background.png"), (2, "background@2x.png")] {
    try draw(scale: scale, arch: arch).representation(using: .png, properties: [:])!.write(to: folder.appendingPathComponent(name))
}
