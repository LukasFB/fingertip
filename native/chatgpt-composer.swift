import AppKit
import ApplicationServices

// Only the model picker in the main ChatGPT composer and its linked menus.
// Never read the editor's value or send global key events.
private typealias Element = AXUIElement

private func attribute(_ element: Element, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}

private func element(_ parent: Element, _ name: String) -> Element? {
    guard let value = attribute(parent, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! Element)
}

private func string(_ element: Element, _ name: String) -> String {
    (attribute(element, name) as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
}

private func label(_ element: Element) -> String {
    let title = string(element, "AXTitle")
    return title.isEmpty ? string(element, "AXDescription") : title
}

private func children(_ element: Element) -> [Element] {
    attribute(element, "AXChildren") as? [Element] ?? []
}

private func linked(_ element: Element) -> Element? {
    let links = attribute(element, "AXLinkedUIElements") as? [Element] ?? []
    return links.count == 1 ? links[0] : nil
}

private func flag(_ element: Element, _ name: String) -> Bool {
    attribute(element, name) as? Bool == true
}

private func press(_ element: Element) -> Bool {
    flag(element, "AXEnabled") && AXUIElementPerformAction(element, "AXPress" as CFString) == .success
}

private func waitFor(_ condition: () -> Bool) -> Bool {
    let limit = ProcessInfo.processInfo.systemUptime + 0.8
    repeat {
        if condition() { return true }
        Thread.sleep(forTimeInterval: 0.035)
    } while ProcessInfo.processInfo.systemUptime < limit
    return false
}

private func find(_ root: Element, limit: Int, match: (Element, String) -> Bool) -> Element? {
    var stack = [root]
    for _ in 0..<limit {
        guard let node = stack.popLast() else { break }
        let role = string(node, "AXRole")
        if match(node, role) { return node }
        // The composer follows the transcript in the accessibility tree.
        switch role {
        case "AXGroup", "AXWebArea", "AXWindow", "AXScrollArea", "AXSplitGroup", "AXMenu":
            stack.append(contentsOf: children(node))
        default: break
        }
    }
    return nil
}

private func modelID(_ name: String) -> String? {
    let slug = name.lowercased().replacingOccurrences(of: " ", with: "-")
    let id = slug.hasPrefix("gpt-") ? slug : "gpt-" + slug
    guard id.range(of: #"^gpt-[0-9]+(\.[0-9]+)?(-[a-z0-9]+)*$"#, options: .regularExpression) != nil else { return nil }
    return id
}

private let efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]
private let effortLabels = [
    "low": "low", "light": "low", "leicht": "low", "niedrig": "low", "gering": "low",
    "medium": "medium", "mittel": "medium", "high": "high", "hoch": "high",
    "extra high": "xhigh", "extra hoch": "xhigh", "sehr hoch": "xhigh",
    "max": "max", "maximal": "max", "ultra": "ultra",
]

private struct Selection: Encodable {
    let model: String
    let effort: String
    var fast: Bool?
    var target: String?
    var confirmed = false
}

private func frame(_ el: Element) -> CGRect? {
    guard let value = attribute(el, "AXFrame"), CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var rect = CGRect.zero
    guard AXValueGetValue(value as! AXValue, .cgRect, &rect) else { return nil }
    return rect
}

private func selection(_ picker: Element) -> Selection? {
    let texts = children(picker).filter { string($0, "AXRole") == "AXStaticText" && !string($0, "AXValue").isEmpty }
    guard texts.count == 2, let model = modelID(string(texts[0], "AXValue")),
          let effort = effortLabels[string(texts[1], "AXValue").lowercased()] else { return nil }
    var result = Selection(model: model, effort: effort)
    // The closed picker hides the lightning icon from AX. Compare the text
    // insets, relative to the control height, for passive display only. Writes
    // always use the actual menu checkmark, never this visual hint.
    if let button = frame(picker), let first = frame(texts[0]), let last = frame(texts[1]),
       button.height > 0, first.minX >= button.minX, last.maxX <= button.maxX {
        let inset = ((first.minX - button.minX) - (button.maxX - last.maxX)) / button.height
        if abs(inset) < 0.12 { result.fast = false }
        if (0.45...0.80).contains(inset) { result.fast = true }
    }
    return result
}

private struct Composer {
    let app: Element
    let window: Element
    let picker: Element
    let pid: pid_t

    init?() {
        let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "com.openai.codex")
        guard apps.count == 1 else { return nil }
        pid = apps[0].processIdentifier
        let application = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(application, 0.35)
        _ = attribute(application, "AXFocusedUIElement") // Wake Chromium accessibility.
        guard let main = element(application, "AXMainWindow"), string(main, "AXRole") == "AXWindow",
              !flag(main, "AXMinimized") else { return nil }
        var web: Element?
        guard waitFor({
            web = find(main, limit: 40) { _, role in role == "AXWebArea" }
            return web != nil
        }), let web, (attribute(web, "AXURL") as? URL)?.scheme == "app",
        let control = find(web, limit: 350, match: { node, role in
            guard role == "AXPopUpButton", selection(node) != nil,
                  let parent = element(node, "AXParent") else { return false }
            return children(parent).contains { string($0, "AXRole") == "AXTextArea" }
        }) else { return nil }
        app = application
        window = main
        picker = control
    }

    private var current: Bool {
        guard let main = element(app, "AXMainWindow"), CFEqual(main, window),
              let owner = element(picker, "AXWindow"), CFEqual(owner, main) else { return false }
        return flag(picker, "AXEnabled")
    }

    private func item(in root: Element? = nil, matching: (String) -> Bool) -> Element? {
        guard let menu = root ?? linked(picker) else { return nil }
        return find(menu, limit: 96) { node, role in role == "AXMenuItem" && matching(label(node).lowercased()) }
    }

    private func chooseModel(_ model: String) -> Bool {
        if selection(picker)?.model == model { return true }
        let matches: (String) -> Bool = { modelID($0) == model }
        if item(matching: matches) == nil {
            guard let list = item(matching: { ["select model", "modell auswählen", "modell wählen"].contains($0) }),
                  current, press(list), waitFor({ item(matching: matches) != nil }) else { return false }
        }
        guard let target = item(matching: matches), current, press(target) else { return false }
        return waitFor { selection(picker)?.model == model }
    }

    private func chooseEffort(_ effort: String, model: String) -> Bool {
        guard let target = efforts.firstIndex(of: effort) else { return false }
        for _ in efforts {
            guard current, let before = selection(picker), before.model == model,
                  let index = efforts.firstIndex(of: before.effort) else { return false }
            if index == target { return true }
            // Power exposes only keyboard adjustment. Confirm each step.
            guard waitFor({ power != nil }), selection(picker)?.model == model,
                  sendToPower(index < target ? 124 : 123) else { return false }
            guard waitFor({
                guard let after = selection(picker), after.model == model,
                      let next = efforts.firstIndex(of: after.effort) else { return false }
                return abs(next - target) < abs(index - target)
            }) else { return false }
        }
        return false
    }

    private var power: Element? {
        item { ["power", "leistung", "denkleistung"].contains($0) }
    }

    private func sendToPower(_ key: CGKeyCode) -> Bool {
        guard current, let slider = power, flag(slider, "AXEnabled"),
              AXUIElementSetAttributeValue(slider, "AXFocused" as CFString, kCFBooleanTrue) == .success,
              waitFor({ flag(slider, "AXFocused") }), current, flag(picker, "AXExpanded"),
              flag(slider, "AXFocused"),
              let down = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: true),
              let up = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: false) else { return false }
        down.flags = []
        up.flags = []
        down.postToPid(pid)
        up.postToPid(pid)
        return true
    }

    private func closePicker() -> Bool {
        guard current else { return false }
        if !flag(picker, "AXExpanded") { return true }
        // Pressing the trigger can reopen a foreground popover immediately.
        // Escape on the picker's own Power control also works in that case.
        if sendToPower(53), waitFor({ !flag(picker, "AXExpanded") }) { return true }
        return current && flag(picker, "AXExpanded") && press(picker) && waitFor { !flag(picker, "AXExpanded") }
    }

    private var fastSwitch: Element? {
        item { ["fast", "schnell"].contains($0) }
    }

    private var speed: Element? {
        item { $0.hasPrefix("speed ") || $0.hasPrefix("geschwindigkeit ") || $0.hasPrefix("tempo ") }
    }

    private func toggleFast() -> Bool? {
        if let toggle = fastSwitch, let enabled = attribute(toggle, "AXValue") as? Int, (0...1).contains(enabled) {
            guard current, press(toggle), waitFor({
                guard let next = fastSwitch else { return false }
                return attribute(next, "AXValue") as? Int == 1 - enabled
            }) else { return nil }
            return enabled == 0
        }
        // Multi-speed models have a submenu. Never cycle through Ultrafast.
        guard let speed, current, press(speed), waitFor({ linked(speed) != nil }),
              let menu = linked(speed), string(menu, "AXRole") == "AXMenu",
              let standard = item(in: menu, matching: { $0.hasPrefix("standard ") || $0 == "standard" }),
              let fast = item(in: menu, matching: { $0.hasPrefix("fast ") || $0.hasPrefix("schnell ") }) else { return nil }
        let checked = children(menu).filter { attribute($0, "AXValue") as? Int == 1 }
        guard checked.count == 1 else { return nil }
        let enable = CFEqual(checked[0], standard)
        guard current, press(enable ? fast : standard), waitFor({
            guard let value = self.speed else { return false }
            let name = label(value).lowercased()
            return enable ? name.hasSuffix(" fast") || name.hasSuffix(" schnell") : name.hasSuffix(" standard")
        }) else { return nil }
        return enable
    }

    // Pin a press to the same picker node if model discovery is still
    // pending. No title, thread content or URL is sent out of the helper.
    private var target: String? {
        guard let node = attribute(picker, "ChromeAXNodeId") else { return nil }
        let id = String(describing: node)
        return Int(id) == nil ? nil : "\(pid)-\(id)"
    }

    func run(_ args: [String]) -> Selection? {
        guard var before = selection(picker) else { return nil }
        before.target = target
        if args == ["read"] { return before }
        let toggle = args == ["toggle"]
        let modelCommand = (args.count == 3 || (args.count == 4 && args[3] == before.target))
            && args[0] == "model" && modelID(args[1]) == args[1] && efforts.contains(args[2])
        guard toggle || modelCommand,
              current, !flag(picker, "AXExpanded"), press(picker) else { return nil }
        var closed = false
        defer { if !closed { _ = closePicker() } }
        guard waitFor({ linked(picker) != nil && item(matching: { _ in true }) != nil }) else { return nil }
        var fast: Bool?
        if toggle {
            guard let confirmed = toggleFast() else { return nil }
            fast = confirmed
        } else {
            guard chooseModel(args[1]), chooseEffort(args[2], model: args[1]) else { return nil }
        }
        closed = closePicker()
        guard closed else { return nil }
        Thread.sleep(forTimeInterval: 0.12)
        // A change in model label width animates the button after the menu
        // closes. Let it settle before publishing the speed indicator.
        if !toggle && before.model != args[1] {
            _ = waitFor { selection(picker)?.fast != nil }
        }
        guard current, var result = selection(picker) else { return nil }
        if let fast {
            guard result.model == before.model, result.effort == before.effort,
                  result.fast == nil || result.fast == fast else { return nil }
            result.fast = fast
        } else if result.model != args[1] || result.effort != args[2] { return nil }
        result.confirmed = true
        result.target = target
        return result
    }
}

if !AXIsProcessTrusted() {
    print(#"{"error":"accessibility"}"#)
} else if let result = Composer()?.run(Array(CommandLine.arguments.dropFirst())) {
    print(String(decoding: try JSONEncoder().encode(result), as: UTF8.self))
} else {
    print(#"{"error":"unavailable"}"#)
}
