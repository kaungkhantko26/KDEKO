import SwiftUI

/// Deko, a small original pixel creature that lives in the island. Pet it by moving the pointer
/// back and forth over it or clicking it; it remembers how happy it is between launches.
final class PetState: ObservableObject {
    @Published private(set) var happiness: Double
    @Published private(set) var hearts: [Heart] = []
    @Published private(set) var bounce = false
    private var lastX: CGFloat?
    private var travelled: CGFloat = 0

    struct Heart: Identifiable { let id = UUID(); let x: CGFloat; let born = Date() }

    private static let key = "petHappiness", timeKey = "petHappinessAt"

    init() {
        let d = UserDefaults.standard
        let saved = d.object(forKey: Self.key) as? Double ?? 70
        let at = d.object(forKey: Self.timeKey) as? Date ?? Date()
        // Loses about 1 point every 10 minutes it's left alone.
        happiness = max(0, saved - Date().timeIntervalSince(at) / 600)
    }

    var mood: Mood { happiness > 66 ? .happy : happiness > 25 ? .content : .sleepy }
    enum Mood { case happy, content, sleepy }

    /// Pointer movement over the pet; enough back-and-forth counts as a stroke.
    func stroke(at x: CGFloat) {
        if let last = lastX { travelled += abs(x - last) }
        lastX = x
        if travelled > 40 {
            travelled = 0
            pet()
        }
    }

    func endStroke() { lastX = nil; travelled = 0 }

    func pet() {
        happiness = min(100, happiness + 6)
        save()
        hearts.append(Heart(x: .random(in: -14...14)))
        hearts.removeAll { Date().timeIntervalSince($0.born) > 1.4 }
        bounce = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) { self.bounce = false }
    }

    private func save() {
        UserDefaults.standard.set(happiness, forKey: Self.key)
        UserDefaults.standard.set(Date(), forKey: Self.timeKey)
    }
}

struct PixelPet: View {
    @ObservedObject var pet: PetState
    var size: CGFloat = 56
    var interactive = true

    // 16×16 sprite. b body, d dark outline, e eye, c cheek, w highlight, p paw. Original design.
    private static let body: [String] = [
        "................",
        "...dd......dd...",
        "..dbbd....dbbd..",
        "..dbbbddddbbbd..",
        ".dbbbbbbbbbbbbd.",
        ".dbwbbbbbbbbbbd.",
        "dbbwbbbbbbbbbbbd",
        "dbbbbbbbbbbbbbbd",
        "dbbbbbbbbbbbbbbd",
        "dbbbbbbbbbbbbbbd",
        "dbbbbbbbbbbbbbbd",
        ".dbbbbbbbbbbbbd.",
        ".dbbbbbbbbbbbbd.",
        "..dbpbddddbpbd..",
        "...dd......dd...",
        "................",
    ]

    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.15)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            let blink = interactive && pet.mood != .sleepy && Int(t * 10) % 37 == 0
            ZStack {
                Canvas { g, sz in
                    let px = sz.width / 16
                    // Gentle breathing.
                    let breathe = pet.mood == .sleepy ? 0 : CGFloat(sin(t * 2.2)) * px * 0.25
                    func cell(_ x: Int, _ y: Int, _ color: Color) {
                        g.fill(Path(CGRect(x: CGFloat(x) * px, y: CGFloat(y) * px + breathe, width: px + 0.5, height: px + 0.5)), with: .color(color))
                    }
                    let bodyColor = Color(red: 0.80, green: 0.93, blue: 0.86)
                    for (y, row) in Self.body.enumerated() {
                        for (x, ch) in row.enumerated() {
                            switch ch {
                            case "d": cell(x, y, Color(white: 0.12))
                            case "b": cell(x, y, bodyColor)
                            case "w": cell(x, y, .white)
                            case "p": cell(x, y, Color(red: 0.62, green: 0.82, blue: 0.72))
                            default: break
                            }
                        }
                    }
                    // Face, drawn per mood.
                    let eye = Color(white: 0.1)
                    switch (pet.mood, blink) {
                    case (_, true), (.sleepy, _):
                        for x in [4, 5] { cell(x, 8, eye) }
                        for x in [10, 11] { cell(x, 8, eye) }
                    case (.happy, _):
                        // ^ ^
                        cell(4, 8, eye); cell(5, 7, eye); cell(6, 8, eye)
                        cell(9, 8, eye); cell(10, 7, eye); cell(11, 8, eye)
                    case (.content, _):
                        for (x, y) in [(5, 7), (5, 8), (10, 7), (10, 8)] { cell(x, y, eye) }
                    }
                    let cheek = Color(red: 1, green: 0.6, blue: 0.65).opacity(pet.mood == .sleepy ? 0.4 : 0.9)
                    cell(3, 9, cheek); cell(12, 9, cheek)
                    // Mouth: a small smile, or an "o" while sleepy.
                    if pet.mood == .sleepy { cell(7, 10, eye); cell(8, 10, eye) }
                    else { cell(7, 10, eye); cell(8, 10, eye); cell(6, 9, eye); cell(9, 9, eye) }
                }
                .frame(width: size, height: size)
                .scaleEffect(pet.bounce ? 1.12 : 1, anchor: .bottom)
                .animation(.spring(response: 0.2, dampingFraction: 0.5), value: pet.bounce)

                if pet.mood == .sleepy && interactive {
                    Text("z").font(.system(size: size * 0.2, weight: .bold, design: .monospaced)).foregroundStyle(.white.opacity(0.7))
                        .offset(x: size * 0.42, y: -size * 0.42 + CGFloat(sin(t)) * 2)
                }
                ForEach(pet.hearts) { h in
                    let age = ctx.date.timeIntervalSince(h.born)
                    if age < 1.4 {
                        Image(systemName: "heart.fill")
                            .font(.system(size: size * 0.2))
                            .foregroundStyle(Color(red: 1, green: 0.42, blue: 0.5))
                            .opacity(1 - age / 1.4)
                            .offset(x: h.x, y: -size * 0.35 - CGFloat(age) * 26)
                    }
                }
            }
        }
        .frame(width: size, height: size)
        .contentShape(Rectangle())
        .onContinuousHover { phase in
            guard interactive else { return }
            switch phase {
            case let .active(p): pet.stroke(at: p.x)
            case .ended: pet.endStroke()
            }
        }
        .onTapGesture { if interactive { pet.pet() } }
        .accessibilityLabel("Deko, your pixel pet. Click or move the pointer over it to pet it.")
    }
}
