import AppKit

// Draws a simple app icon: pale lavender background, periwinkle note card, white lines.
let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let sizes: [(String, Int)] = [("AppIcon60x60@2x.png", 120), ("AppIcon60x60@3x.png", 180)]

func draw(size: Int) -> NSImage {
    let img = NSImage(size: NSSize(width: size, height: size))
    img.lockFocus()
    let s = CGFloat(size)
    let rect = NSRect(x: 0, y: 0, width: s, height: s)
    NSColor(red: 0.965, green: 0.957, blue: 1.0, alpha: 1).setFill()
    rect.fill()

    let card = NSRect(x: s * 0.18, y: s * 0.16, width: s * 0.64, height: s * 0.68)
    NSColor(red: 0.561, green: 0.549, blue: 0.765, alpha: 1).setFill()
    NSBezierPath(roundedRect: card, xRadius: s * 0.09, yRadius: s * 0.09).fill()

    NSColor.white.setFill()
    for i in 0..<3 {
        let y = s * 0.64 - CGFloat(i) * s * 0.15
        let line = NSRect(x: s * 0.30, y: y, width: s * 0.40 - CGFloat(i) * s * 0.06, height: s * 0.055)
        NSBezierPath(roundedRect: line, xRadius: s * 0.027, yRadius: s * 0.027).fill()
    }
    img.unlockFocus()
    return img
}

for (name, px) in sizes {
    let img = draw(size: px)
    guard let tiff = img.tiffRepresentation,
          let rep = NSBitmapImageRep(data: tiff),
          let png = rep.representation(using: .png, properties: [:]) else { continue }
    try png.write(to: URL(fileURLWithPath: outDir).appendingPathComponent(name))
}
print("icons done")
