// Posts a system media key (play/pause = 16, next = 17, previous = 18), like the keyboard's media keys.
import Cocoa

guard CommandLine.arguments.count > 1, let key = Int(CommandLine.arguments[1]) else {
    FileHandle.standardError.write("usage: kdeko-mediakey <16|17|18>\n".data(using: .utf8)!)
    exit(2)
}
for down in [true, false] {
    let flags = NSEvent.ModifierFlags(rawValue: down ? 0xa00 : 0xb00)
    let data1 = (key << 16) | ((down ? 0xa : 0xb) << 8)
    let ev = NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: flags, timestamp: 0,
                                windowNumber: 0, context: nil, subtype: 8, data1: data1, data2: -1)
    ev?.cgEvent?.post(tap: .cghidEventTap)
}
