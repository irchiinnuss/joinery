// Spike: the windows a process owns, as the window server sees them (layer, size, on screen).
import CoreGraphics
import Foundation
let pid = Int(CommandLine.arguments[1])!
let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as! [[String: Any]]
for w in list where (w[kCGWindowOwnerPID as String] as? Int) == pid {
    let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
    print("layer=\(w[kCGWindowLayer as String] ?? "?") onscreen=\(w[kCGWindowIsOnscreen as String] ?? 0) alpha=\(w[kCGWindowAlpha as String] ?? "?") w=\(b["Width"] ?? "?") h=\(b["Height"] ?? "?") x=\(b["X"] ?? "?") y=\(b["Y"] ?? "?")")
}
print("desktop level=\(CGWindowLevelForKey(.desktopWindow)) normal level=\(CGWindowLevelForKey(.normalWindow))")
