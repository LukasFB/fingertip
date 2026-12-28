import AppKit
import ApplicationServices

// Inspect just the selected T3 window's top-level document. Traversing the
// web area's descendants could mistake an embedded preview for a thread.
private typealias Element = AXUIElement
private func attribute(_ element: Element, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}

private func windowURL(_ instance: NSRunningApplication) -> URL? {
    let app = AXUIElementCreateApplication(instance.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 0.25)
    _ = attribute(app, "AXFocusedUIElement")
    guard let value = attribute(app, "AXMainWindow"), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    let window = value as! Element
    guard attribute(window, "AXRole") as? String == "AXWindow",
          attribute(window, "AXMinimized") as? Bool != true else { return nil }
    for _ in 0..<4 {
        var stack = [window]
        for _ in 0..<40 {
            guard let node = stack.popLast() else { break }
            switch attribute(node, "AXRole") as? String {
            case "AXWebArea": return attribute(node, "AXURL") as? URL
            case "AXWindow", "AXGroup", "AXScrollArea", "AXSplitGroup":
                stack.append(contentsOf: attribute(node, "AXChildren") as? [Element] ?? [])
            default: break
            }
        }
        Thread.sleep(forTimeInterval: 0.06)
    }
    return nil
}

let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "com.t3tools.t3code")
if apps.isEmpty {
    print("no-desktop")
} else if !AXIsProcessTrusted() {
    print("accessibility")
} else if let instance = apps.count == 1 ? apps.first : apps.first(where: { $0.isActive }),
          let url = windowURL(instance), url.scheme == "t3code", url.host == "app",
          let fragment = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedFragment {
    let path = fragment.prefix { $0 != "?" && $0 != "#" }
    let parts = path.split(separator: "/")
    if parts.count == 2 && parts.first != "draft" && parts.first != "settings" {
        print(path)
    } else {
        print("unavailable")
    }
} else {
    print("unavailable")
}
