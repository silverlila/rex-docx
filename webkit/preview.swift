// rex-docx's preview window: a borderless WebKit window kept exactly over one Rex block.
//
// Adapted from leaf's WebKit pane (src/browser.swift in https://github.com/DeepanshuMishraa/leaf), under
// the license below. Kept from it: following the block, the window's level and focus, and Rex's key
// bindings. Left out: the address bar, find, downloads, the start page, pointing at elements, and
// dragging or resizing floating panes.
//
//   MIT License
//
//   Copyright (c) 2026 Deepanshu Mishra
//
//   Permission is hereby granted, free of charge, to any person obtaining a copy
//   of this software and associated documentation files (the "Software"), to deal
//   in the Software without restriction, including without limitation the rights
//   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
//   copies of the Software, and to permit persons to whom the Software is
//   furnished to do so, subject to the following conditions:
//
//   The above copyright notice and this permission notice shall be included in all
//   copies or substantial portions of the Software.
//
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
//   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
//   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
//   SOFTWARE.
//
// Rex draws its blocks itself and cannot host a native view, so this helper owns a window and follows
// the block: the session layout (fractions of the window) comes from `rex api call session.view`,
// refreshed whenever the session emits an event; the Rex window's frame comes from the window server
// every frame; the space Rex's own chrome takes (sidebar, toolbar, gaps, headers) comes from Rex's
// preferences. The page floats while Rex or this helper is frontmost; otherwise it sits just above Rex.
//
// Usage: rex-docx-preview URL, run in a Rex pane (REX_SESSION, REX_BLOCK). REX_DOCX_REX names the rex
// program. Each line on stdin, {"id": 1, "expression": "…"}, is evaluated in the page, and answered on
// stdout as {"id": 1, "json": "<the value as JSON>"} (absent for undefined) or {"id": 1, "error": "…"}.
// A line {"id": 2, "save": {"directory": "…", "name": "…", "message": "…" or null}} shows the save
// dialog over the page, starting there, and is answered {"id": 2, "path": "…"} with the file chosen,
// {"id": 2} when the user cancels, or {"id": 2, "error": "…"}.
// The helper exits when its block closes, when stdin closes, or when its parent exits.

import AppKit
import UniformTypeIdentifiers
import WebKit

// MARK: - Rex

enum Rex {
    static let program = ProcessInfo.processInfo.environment["REX_DOCX_REX"] ?? "rex"
    static let queue = DispatchQueue(label: "rex-docx.preview.rex", attributes: .concurrent)

    @discardableResult
    static func run(_ arguments: [String]) -> Data? {
        let task = Process()
        if program.contains("/") {
            task.executableURL = URL(fileURLWithPath: program)
            task.arguments = arguments
        } else {
            task.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            task.arguments = [program] + arguments
        }
        let pipe = Pipe()
        task.standardOutput = pipe
        task.standardError = FileHandle.nullDevice
        task.standardInput = FileHandle.nullDevice
        do { try task.run() } catch { return nil }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        task.waitUntilExit()
        return task.terminationStatus == 0 ? data : nil
    }

    static func call(_ method: String, _ input: [String: Any]) -> [String: Any]? {
        guard let body = try? JSONSerialization.data(withJSONObject: input),
              let text = String(data: body, encoding: .utf8),
              let data = run(["api", "call", method, text]) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    static func background(_ work: @escaping () -> Void) { queue.async(execute: work) }
}

/// Where a block sits in the active window, as fractions of the pane area.
struct Placement: Equatable {
    let rect: CGRect
    let focused: Bool
    let floating: Bool
    /// The correction for the gaps introduced by each split above the block.
    let gapOffset: CGRect
    /// The outer floating layer, in the same normalized coordinates as `rect`.
    let layerBounds: CGRect?
    var layerID: String? = nil
    var upperLayers: [CGRect] = []

    /// A step of a border being dragged: the block stays tiled in the same layer and no edge moves
    /// more than `dragStep` of the pane area. Rex animates the bigger changes (a split, a close, a
    /// zoom), which the window steps out of the way of; a drag it follows as it goes.
    func isDragStep(from old: Placement?) -> Bool {
        let dragStep: CGFloat = 0.08
        guard let old, !floating, !old.floating, layerID == old.layerID else { return false }
        return abs(rect.minX - old.rect.minX) <= dragStep && abs(rect.maxX - old.rect.maxX) <= dragStep &&
               abs(rect.minY - old.rect.minY) <= dragStep && abs(rect.maxY - old.rect.maxY) <= dragStep
    }

    /// The floating layer moved or changed size, but the block kept its slot within it.
    func followsLayer(from old: Placement?) -> Bool {
        guard let old, floating, old.floating, let layerID, old.layerID == layerID,
              let a = old.layerBounds, let b = layerBounds,
              a.width > 0, a.height > 0, b.width > 0, b.height > 0 else { return false }
        func same(_ x: CGFloat, _ y: CGFloat) -> Bool { abs(x - y) < 0.000001 }
        return same((old.rect.minX - a.minX) / a.width, (rect.minX - b.minX) / b.width) &&
               same((old.rect.minY - a.minY) / a.height, (rect.minY - b.minY) / b.height) &&
               same(old.rect.width / a.width, rect.width / b.width) &&
               same(old.rect.height / a.height, rect.height / b.height) &&
               old.gapOffset == gapOffset
    }
}

enum SessionView {
    struct BlockPlacement {
        let rect: CGRect
        let gapOffset: CGRect
    }

    static func rect(_ value: Any?) -> CGRect? {
        guard let numbers = value as? [NSNumber], numbers.count == 4 else { return nil }
        return CGRect(x: numbers[0].doubleValue, y: numbers[1].doubleValue,
                      width: numbers[2].doubleValue, height: numbers[3].doubleValue)
    }

    /// Finds a block in a layout tree and carries the split-gap correction back
    /// up to the layer's coordinate system. Rex's rects already include the
    /// layer's position, so a floating layer's bounds must not be applied again.
    static func find(_ block: String, in node: Any?) -> BlockPlacement? {
        if let object = node as? [String: Any] {
            if object["block_id"] as? String == block, let rect = rect(object["rect"]) {
                return BlockPlacement(rect: rect, gapOffset: .zero)
            }
            guard let split = object["split"] as? [String: Any] else { return nil }
            let parent = rect(object["rect"])
            for (branch, child) in [("before", split["before"]), ("after", split["after"])] {
                guard let found = find(block, in: child) else { continue }
                var gapOffset = found.gapOffset
                let after = branch == "after" ? 1.0 : 0.0
                if let parent, parent.width > 0, parent.height > 0 {
                    if split["direction"] as? String == "vertical" {
                        gapOffset.origin.y += after - (found.rect.minY - parent.minY) / parent.height
                        gapOffset.size.height -= found.rect.height / parent.height
                    } else {
                        gapOffset.origin.x += after - (found.rect.minX - parent.minX) / parent.width
                        gapOffset.size.width -= found.rect.width / parent.width
                    }
                }
                return BlockPlacement(rect: found.rect, gapOffset: gapOffset)
            }
        } else if let array = node as? [Any] {
            for child in array {
                if let found = find(block, in: child) { return found }
            }
        }
        return nil
    }

    static func contains(_ view: [String: Any], block: String) -> Bool {
        for window in view["windows"] as? [[String: Any]] ?? [] {
            for layer in window["layers"] as? [[String: Any]] ?? [] {
                for item in layer["blocks"] as? [[String: Any]] ?? [] where item["block_id"] as? String == block {
                    return true
                }
                if find(block, in: layer["layout"]) != nil { return true }
            }
        }
        return false
    }

    /// The block's place in the active window. Tiled and floating layers share
    /// the same normalized coordinate system in `session.view`.
    static func placement(_ view: [String: Any], block: String) -> Placement? {
        guard let active = view["active_window_id"] as? String,
              let window = (view["windows"] as? [[String: Any]])?.first(where: { $0["window_id"] as? String == active })
        else { return nil }
        let focused = window["focused_block_id"] as? String == block
        if let zoomed = window["zoomed_block_id"] as? String, !zoomed.isEmpty {
            let full = CGRect(x: 0, y: 0, width: 1, height: 1)
            return zoomed == block ? Placement(rect: full, focused: focused, floating: false, gapOffset: .zero, layerBounds: nil) : nil
        }
        let layers = window["layers"] as? [[String: Any]] ?? []
        for (index, layer) in layers.enumerated() {
            guard let kind = layer["kind"] as? String, kind == "tiled" || kind == "floating",
                  layer["state"] as? String != "minimized",
                  let found = find(block, in: layer["layout"]) else { continue }
            // Higher floating layers may cover the page.
            var upperLayers = [CGRect]()
            for upper in layers.dropFirst(index + 1) {
                guard upper["state"] as? String != "minimized", let layout = upper["layout"], !(layout is NSNull) else { continue }
                guard let bounds = rect(upper["bounds"]) else { return nil }
                upperLayers.append(bounds)
            }
            return Placement(rect: found.rect, focused: focused, floating: kind == "floating",
                             gapOffset: found.gapOffset, layerBounds: rect(layer["bounds"]),
                             layerID: layer["layer_id"] as? String, upperLayers: upperLayers)
        }
        return nil
    }
}

/// The space Rex's window chrome takes around and between tiled panes, read
/// from Rex's own preferences so it tracks the person's settings.
struct Chrome: Equatable {
    var top: CGFloat, left: CGFloat, right: CGFloat, bottom: CGFloat
    var gap: CGFloat, header: CGFloat, radius: CGFloat
    /// The top of Rex's floating canvas, which can include a title area that
    /// the tiled pane area does not have when tabs are vertical.
    var floatTop: CGFloat

    static let cardRadius: CGFloat = 10
    static let minimumBody = CGSize(width: 81, height: 61)
    static let domain = "com.superlogical.rex" as CFString

    static func setting(_ key: String) -> Any? {
        CFPreferencesCopyAppValue("Workspace.\(key)" as CFString, domain)
    }

    static func shownSession() -> String? {
        CFPreferencesAppSynchronize(domain)
        guard let value = setting("lastFocusedSession"),
              let data = value as? Data ?? (value as? String)?.data(using: .utf8),
              let info = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let id = info["sessionID"] as? String, !id.isEmpty else { return nil }
        return id
    }

    static func current() -> Chrome {
        CFPreferencesAppSynchronize(domain)
        let compact = setting("paneDensity") as? String == "compact"
        let edge: CGFloat = compact ? 0 : 8
        // Measured by leaf from Rex 0.1.0-preview.23. Compact panes are split
        // by a 1pt rule under a 34pt header.
        var chrome = Chrome(top: compact ? 41 : 46, left: edge, right: edge, bottom: edge,
                            gap: compact ? 1 : 8, header: compact ? 34 : 36, radius: compact ? 0 : cardRadius,
                            floatTop: compact ? 41 : 46)
        let headers = setting("paneHeaderVisibility") as? String
            ?? (((setting("showsPaneHeaders") as? NSNumber)?.boolValue ?? true) ? "always" : "never")
        if headers != "always" { chrome.header = 0 }
        let vertical = setting("tabStyle") as? String == "vertical"
        let toolbar = setting("toolbarBehavior") as? String ?? "alwaysShow"
        if vertical || toolbar != "alwaysShow" { chrome.top = edge }
        chrome.floatTop = chrome.top
        if vertical && toolbar == "alwaysShow" { chrome.floatTop += 34 }
        if vertical, !((setting("sidebarCollapsed") as? NSNumber)?.boolValue ?? false) {
            let width = CGFloat((setting("sidebarWidth") as? NSNumber)?.doubleValue ?? 240)
            if setting("sidebarPosition") as? String == "right" { chrome.right = width } else { chrome.left = width }
        }
        return chrome
    }

    /// Rex's light or dark choice; nil when it follows macOS.
    static func appearance() -> NSAppearance? {
        CFPreferencesAppSynchronize(domain)
        switch setting("appearance") as? String {
        case "light": return NSAppearance(named: .aqua)
        case "dark": return NSAppearance(named: .darkAqua)
        default: return nil
        }
    }

    /// The outer frame of a Rex floating layer in screen points, with a top-left origin.
    func floatingFrame(_ layer: CGRect, in window: CGRect) -> CGRect {
        let width = window.width - left - right
        let height = window.height - floatTop - bottom
        return CGRect(x: window.minX + left + layer.minX * width,
                      y: window.minY + floatTop + layer.minY * height,
                      width: layer.width * width, height: layer.height * height)
    }

    /// The block's body in screen points (top-left origin), inside `window`.
    func body(_ placement: Placement, in window: CGRect) -> CGRect? {
        let top = placement.floating ? floatTop : self.top
        let width = window.width - left - right
        let height = window.height - top - bottom
        let fraction = placement.rect
        let gapOffset = placement.gapOffset
        // Gap corrections are signed. CGRect's minX/width accessors standardize negative sizes.
        let x = window.minX + left + fraction.minX * width + gapOffset.origin.x * gap
        let y = window.minY + top + fraction.minY * height + gapOffset.origin.y * gap
        let right = x + fraction.width * width + gapOffset.size.width * gap
        let bottom = y + fraction.height * height + gapOffset.size.height * gap
        let border: CGFloat = radius > 0 || placement.floating ? 1 : 0
        let bodyX = x.rounded() + border
        let bodyY = y.rounded() + max(header, border)
        let body = CGRect(x: bodyX, y: bodyY, width: right.rounded() - border - bodyX,
                          height: bottom.rounded() - border - bodyY)
        guard body.size.width >= Self.minimumBody.width, body.size.height >= Self.minimumBody.height else { return nil }
        for layer in placement.upperLayers {
            if !floatingFrame(layer, in: window).intersection(body).isEmpty { return nil }
        }
        return body
    }
}

struct RexWindow {
    let number: CGWindowID
    let pid: pid_t
}

enum WindowServer {
    /// On-screen windows front to back.
    static func list() -> [[String: Any]] {
        CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    }

    static func above(_ number: CGWindowID) -> [[String: Any]] {
        CGWindowListCopyWindowInfo([.optionOnScreenAboveWindow], number) as? [[String: Any]] ?? []
    }

    static func rexWindows(_ list: [[String: Any]]) -> [RexWindow] {
        list.compactMap { item in
            guard let owner = item[kCGWindowOwnerName as String] as? String,
                  owner == "Rex" || owner.hasPrefix("Rex "),
                  item[kCGWindowLayer as String] as? Int == 0,
                  let number = item[kCGWindowNumber as String] as? CGWindowID,
                  let pid = item[kCGWindowOwnerPID as String] as? pid_t,
                  let dictionary = item[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: dictionary),
                  bounds.width > 200, bounds.height > 150 else { return nil }
            return RexWindow(number: number, pid: pid)
        }
    }

    /// One window's current bounds, if it's still on screen.
    static func bounds(of number: CGWindowID) -> CGRect? {
        let info = CGWindowListCopyWindowInfo([.optionIncludingWindow], number) as? [[String: Any]] ?? []
        guard let item = info.first, (item[kCGWindowIsOnscreen as String] as? Bool) ?? false,
              let dictionary = item[kCGWindowBounds as String] as? NSDictionary else { return nil }
        return CGRect(dictionaryRepresentation: dictionary)
    }
}

// MARK: - Rex key bindings

/// A key chord as Rex writes it, such as "shift+cmd+s".
struct Chord: Hashable {
    let modifiers: NSEvent.ModifierFlags.RawValue
    let key: String

    static let relevant: NSEvent.ModifierFlags = [.command, .shift, .option, .control]

    init?(_ text: String) {
        var flags: NSEvent.ModifierFlags = []
        var key: String?
        for part in text.lowercased().split(separator: "+", omittingEmptySubsequences: false) {
            switch part {
            case "cmd", "command", "super": flags.insert(.command)
            case "shift": flags.insert(.shift)
            case "alt", "opt", "option": flags.insert(.option)
            case "ctrl", "control": flags.insert(.control)
            case "": key = "+"
            default: key = String(part)
            }
        }
        guard let key else { return nil }
        modifiers = flags.rawValue
        self.key = key
    }

    init?(_ event: NSEvent) {
        let flags = event.modifierFlags.intersection(Chord.relevant)
        let special: [UInt16: String] = [
            123: "left", 124: "right", 125: "down", 126: "up", 49: "space", 36: "enter", 76: "enter",
            48: "tab", 53: "escape", 51: "backspace", 117: "delete", 115: "home", 119: "end",
            116: "pageup", 121: "pagedown",
        ]
        if let name = special[event.keyCode] {
            key = name
        } else if let base = event.charactersIgnoringModifiers?.lowercased(), !base.isEmpty {
            key = base
        } else {
            return nil
        }
        modifiers = flags.rawValue
    }
}

struct Binding {
    let keys: [Chord]
    let action: String
    let args: Any?
}

// MARK: - The window

final class PaneWindow: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

final class Preview: NSObject, WKNavigationDelegate {
    let session: String
    let block: String
    let page: URL
    let window: PaneWindow
    let root = NSView()
    let web: WKWebView

    // Layout tracking
    var chrome = Chrome.current()
    var placement: Placement?
    var rex: RexWindow?
    var shown = false
    var shownSession: String?
    var sessionIsShown: Bool { shownSession == nil || shownSession == session }
    var lastFrame = NSRect.zero
    var settleUntil = Date.distantPast
    var missing = 0
    var refreshing = false
    var refreshAgain = false
    var events: Process?
    let parent = getppid()

    // Focus and keys
    var wasFocusedInRex = false
    var appClient: String?
    var bindings: [Binding] = []
    /// The start of a multi-key binding.
    var pendingPrefix: [Chord]?
    var forwardedAt = Date.distantPast
    var lastExternalClick: (point: NSPoint, time: TimeInterval)?
    var focusRequestedByActivation: TimeInterval?
    var reclaimAfterRefresh: TimeInterval?
    /// Focus asked for before the window was first placed.
    var focusWhenShown = false
    var ticks = 0
    /// Rex's palette or another of its windows is over the pane.
    var coveredByRex = false

    init(session: String, block: String, page: URL) {
        self.session = session
        self.block = block
        self.page = page
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: .zero, configuration: configuration)
        window = PaneWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 480),
                            styleMask: [.borderless], backing: .buffered, defer: false)
        super.init()
        build()
    }

    func build() {
        window.isReleasedWhenClosed = false
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = false
        window.level = .normal
        // Transient: part of Rex's window, so Mission Control hides it rather
        // than laying it out as a window of its own.
        window.collectionBehavior = [.transient, .fullScreenAuxiliary, .ignoresCycle]
        window.title = "rex-docx"
        window.animationBehavior = .none

        root.wantsLayer = true
        root.layer?.masksToBounds = true
        root.layer?.cornerCurve = .continuous
        window.contentView = root
        web.navigationDelegate = self
        web.autoresizingMask = [.width, .height]
        web.underPageBackgroundColor = .clear
        web.allowsMagnification = true
        root.addSubview(web)
        web.load(URLRequest(url: page))
    }

    func followRexAppearance() {
        let wanted = Chrome.appearance()
        guard NSApp.appearance?.name != wanted?.name else { return }
        NSApp.appearance = wanted
    }

    // MARK: Page

    /// The preview stays on its page; a link in the document opens in the person's browser.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, url.host != page.host || url.port != page.port else {
            decisionHandler(.allow)
            return
        }
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        web.reload()
    }

    /// Answers one request from stdin: an expression to evaluate, or the save dialog to show.
    func answer(_ line: Data) {
        guard let request = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any],
              let id = request["id"] else { return }
        if let expression = request["expression"] as? String {
            evaluate(expression, id: id)
        } else if let save = request["save"] as? [String: Any] {
            askWhereToSave(save, id: id)
        } else {
            Preview.reply(["id": id, "error": "the request is neither an expression nor a save"])
        }
    }

    static func reply(_ reply: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: reply) else { return }
        FileHandle.standardOutput.write(data + Data("\n".utf8))
    }

    /// The expression's value as JSON, or what it threw.
    func evaluate(_ expression: String, id: Any) {
        web.callAsyncJavaScript("return JSON.stringify(await (\(expression)));", arguments: [:], in: nil, in: .page) { result in
            var reply: [String: Any] = ["id": id]
            switch result {
            case .success(let value):
                if let json = value as? String { reply["json"] = json }
            case .failure(let error):
                let message = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
                reply["error"] = message ?? error.localizedDescription
            }
            Preview.reply(reply)
        }
    }

    /// Shows the save dialog as a sheet on this window, which takes the focus so the person can type a
    /// name, and answers with the file chosen. macOS asks before a file is replaced.
    func askWhereToSave(_ options: [String: Any], id: Any) {
        guard shown else {
            Preview.reply(["id": id, "error": "the pane is not on screen, so it cannot show the save dialog; give rex-docx save a PATH"])
            return
        }
        guard window.attachedSheet == nil else {
            Preview.reply(["id": id, "error": "the save dialog is already open"])
            return
        }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "docx") ?? .data]
        panel.canCreateDirectories = true
        panel.isExtensionHidden = false
        if let directory = options["directory"] as? String { panel.directoryURL = URL(fileURLWithPath: directory, isDirectory: true) }
        if let name = options["name"] as? String { panel.nameFieldStringValue = name }
        if let message = options["message"] as? String { panel.message = message }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKey()
        panel.beginSheetModal(for: window) { response in
            var reply: [String: Any] = ["id": id]
            if response == .OK, let url = panel.url { reply["path"] = url.path }
            Preview.reply(reply)
        }
    }

    func listen() {
        var pending = Data()
        FileHandle.standardInput.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            if chunk.isEmpty {
                handle.readabilityHandler = nil
                DispatchQueue.main.async { self?.shutDown() }
                return
            }
            pending.append(chunk)
            while let end = pending.firstIndex(of: UInt8(ascii: "\n")) {
                let line = Data(pending[pending.startIndex..<end])
                pending.removeSubrange(pending.startIndex...end)
                DispatchQueue.main.async { self?.answer(line) }
            }
        }
    }

    // MARK: Following the block

    func start() {
        // Switching sessions in the Rex sidebar need not change this session's server-side layout.
        shownSession = Chrome.shownSession()
        let poll = Timer(timeInterval: 0.03, repeats: true) { [weak self] _ in
            guard let self else { return }
            self.shownSession = Chrome.shownSession()
            if !self.sessionIsShown {
                self.focusWhenShown = false
                self.focusRequestedByActivation = nil
                self.reclaimAfterRefresh = nil
                self.hide()
            }
        }
        RunLoop.main.add(poll, forMode: .common)
        NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]) { [weak self] event in
            guard let self, let point = event.cgEvent?.location, let primary = NSScreen.screens.first else { return }
            self.lastExternalClick = (CGPoint(x: point.x, y: primary.frame.height - point.y), event.timestamp)
        }
        Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in self?.follow() }
            .tolerance = 0.002
        Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
            guard let self else { return }
            if getppid() != self.parent { self.shutDown() }
            self.chrome = Chrome.current()
            self.followRexAppearance()
            self.refresh()
        }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification,
                                                          object: nil, queue: .main) { [weak self] note in
            self?.applicationActivated(note)
        }
        followRexAppearance()
        watchEvents()
        listen()
        refresh()
        loadBindings()
    }

    func watchEvents() {
        let task = Process()
        if Rex.program.contains("/") {
            task.executableURL = URL(fileURLWithPath: Rex.program)
            task.arguments = ["events", "--session", session, "--json"]
        } else {
            task.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            task.arguments = [Rex.program, "events", "--session", session, "--json"]
        }
        let pipe = Pipe()
        task.standardOutput = pipe
        task.standardError = FileHandle.nullDevice
        var pending = Data()
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            if chunk.isEmpty { return }
            pending.append(chunk)
            var relevant = false
            while let end = pending.firstIndex(of: UInt8(ascii: "\n")) {
                let line = pending[pending.startIndex..<end]
                pending.removeSubrange(pending.startIndex...end)
                if Preview.changesLayout(line) { relevant = true }
            }
            if relevant { DispatchQueue.main.async { self?.refresh() } }
        }
        task.terminationHandler = { [weak self] _ in
            pipe.fileHandleForReading.readabilityHandler = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self?.watchEvents() }
        }
        do { try task.run(); events = task } catch {
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in self?.watchEvents() }
        }
    }

    /// Every `rex` command, this helper's own included, connects as a client;
    /// refreshing on those events would refresh forever.
    static func changesLayout(_ line: Data) -> Bool {
        guard let object = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any],
              let payload = object["payload"] as? [String: Any],
              let event = payload["event"] as? [String: Any],
              let type = event["type"] as? String else { return true }
        return type != "client_connected" && type != "client_disconnected"
    }

    /// Fetches the session layout, one request at a time.
    func refresh() {
        if refreshing { refreshAgain = true; return }
        refreshing = true
        let session = session
        Rex.background {
            let view = Rex.call("session.view", ["session_id": session])
            DispatchQueue.main.async { self.apply(view) }
        }
    }

    func apply(_ view: [String: Any]?) {
        refreshing = false
        if let view {
            if SessionView.contains(view, block: block) {
                missing = 0
            } else {
                missing += 1
                // Closed in Rex: nothing is left to show.
                if missing >= 2 { shutDown() }
            }
            let next = SessionView.placement(view, block: block)
            // Rex animates panes into place. Following that animation would
            // lag it, so step out of the way and come back once it settles.
            let followsLayer = next?.followsLayer(from: placement) == true
            // Mid-settle, a small step still waits for the animation that started the settle.
            let dragStep = Date() >= settleUntil && next?.isDragStep(from: placement) == true
            if !followsLayer && !dragStep && (next?.rect != placement?.rect || next?.floating != placement?.floating || next?.gapOffset != placement?.gapOffset) {
                settleUntil = Date().addingTimeInterval(0.28)
                hide()
            }
            placement = next
            syncFocus()
        }
        if refreshAgain {
            refreshAgain = false
            refresh()
        } else if let requestedAt = reclaimAfterRefresh {
            reclaimAfterRefresh = nil
            if view != nil { reclaimFocusAfterActivation(at: requestedAt) }
        }
    }

    func requestFocusAfterRefresh(at time: TimeInterval = ProcessInfo.processInfo.systemUptime) {
        reclaimAfterRefresh = time
        refresh()
    }

    func pickRexWindow() -> RexWindow? {
        let windows = WindowServer.rexWindows(WindowServer.list())
        if let current = rex, let same = windows.first(where: { $0.number == current.number }) { return same }
        return windows.first
    }

    func follow() {
        guard sessionIsShown else { focusWhenShown = false; hide(); return }
        ticks &+= 1
        // Rex's window only moves while Rex (or this pane) is in front;
        // otherwise a few checks a second are enough.
        let watching = NSApp.isActive || rexIsActive
        if !watching && ticks % 10 != 0 { return }
        guard let placement, Date() >= settleUntil else { hide(); return }
        var bounds = rex.flatMap { WindowServer.bounds(of: $0.number) }
        if bounds == nil {
            rex = pickRexWindow()
            bounds = rex.flatMap { WindowServer.bounds(of: $0.number) }
        }
        guard let target = rex, let bounds, let primary = NSScreen.screens.first?.frame.height else { hide(); return }
        guard let body = chrome.body(placement, in: bounds) else { hide(); return }
        // Rex's palette and dialogs are windows of their own over the pane;
        // they must stay on top and keep the keyboard, so give way to them.
        if !shown || !watching || ticks % 3 == 0 {
            let covered = rexOverlay(covering: body, of: target)
            if !covered && coveredByRex && rexIsActive {
                focusWhenShown = false
                focusRequestedByActivation = nil
                requestFocusAfterRefresh()
            }
            coveredByRex = covered
        }
        if coveredByRex { hide(); return }
        let frame = NSRect(x: body.minX.rounded(), y: (primary - body.maxY).rounded(),
                           width: body.width.rounded(), height: body.height.rounded())
        if frame != lastFrame {
            if shown { updateSiblingLevel(covering: body) }
            window.setFrame(frame, display: true)
            web.frame = root.bounds
            lastFrame = frame
        }
        let radius = placement.floating ? Chrome.cardRadius : chrome.radius
        // Only the bottom corners are round: the pane's header sits above the page.
        if root.layer?.cornerRadius != radius {
            root.layer?.cornerRadius = radius
            root.layer?.maskedCorners = [.layerMinXMinYCorner, .layerMaxXMinYCorner]
        }
        if !shown {
            window.alphaValue = 0
            if let app = NSWorkspace.shared.frontmostApplication {
                updateLevel(for: app.processIdentifier, executable: app.executableURL, body: body)
            }
            if window.level == .floating { window.orderFront(nil) }
            else { window.order(.above, relativeTo: Int(target.number)) }
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.12
                window.animator().alphaValue = 1
            }
        } else if window.level == .normal && ticks % 10 == 0 && !directlyAbove(target.number) {
            window.order(.above, relativeTo: Int(target.number))
        }
        shown = true
        if focusWhenShown {
            focusWhenShown = false
            focusRequestedByActivation = nil
            takeFocus()
        } else if let requestedAt = focusRequestedByActivation {
            reclaimFocusAfterActivation(at: requestedAt)
        }
    }

    /// Whether another window of Rex's, in front of its main window, overlaps
    /// `body` (screen points, top-left origin): the palette, a dialog, or a
    /// second Rex window.
    func rexOverlay(covering body: CGRect, of rex: RexWindow) -> Bool {
        for item in WindowServer.list() {
            guard let number = item[kCGWindowNumber as String] as? CGWindowID else { continue }
            // The list runs front to back: past Rex's window, nothing covers it.
            if number == rex.number { return false }
            guard item[kCGWindowOwnerPID as String] as? pid_t == rex.pid,
                  let layer = item[kCGWindowLayer as String] as? Int,
                  layer == NSWindow.Level.normal.rawValue || layer == NSWindow.Level.floating.rawValue,
                  let dictionary = item[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: dictionary) else { continue }
            if bounds.intersects(body) { return true }
        }
        return false
    }

    /// Whether only preview windows lie between this window and Rex's.
    func directlyAbove(_ rexNumber: CGWindowID) -> Bool {
        let mine = CGWindowID(window.windowNumber)
        let ownName = ProcessInfo.processInfo.processName
        // `above` runs front to back; walk back from the window right above Rex.
        for item in WindowServer.above(rexNumber).reversed() {
            guard let number = item[kCGWindowNumber as String] as? CGWindowID else { continue }
            if number == mine { return true }
            let layer = item[kCGWindowLayer as String] as? Int ?? 0
            if layer != 0 { continue }
            if item[kCGWindowOwnerName as String] as? String != ownName { return false }
        }
        return false
    }

    /// Stops the `rex events` watcher, then exits: every way out goes here.
    func shutDown() -> Never {
        events?.terminationHandler = nil
        events?.terminate()
        exit(0)
    }

    func hide() {
        guard shown else { return }
        window.orderOut(nil)
        shown = false
    }

    // MARK: Focus

    var rexIsActive: Bool {
        guard let pid = rex?.pid else { return false }
        return NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
    }

    func syncFocus() {
        let focused = placement?.focused ?? false
        defer { wasFocusedInRex = focused }
        guard sessionIsShown else { return }
        if focused && !wasFocusedInRex && rexIsActive && reclaimAfterRefresh == nil {
            takeFocus()
        } else if !focused && wasFocusedInRex && NSApp.isActive {
            // Rex moved focus to another pane, by a forwarded key or its API.
            activateRex()
        }
    }

    func updateSiblingLevel(covering body: CGRect) {
        guard let app = NSWorkspace.shared.frontmostApplication, app.processIdentifier != getpid(),
              let executable = app.executableURL, executable == Bundle.main.executableURL else { return }
        updateLevel(for: app.processIdentifier, executable: executable, body: body)
    }

    // Rex raises its normal window before the activation notification arrives.
    func updateLevel(for pid: pid_t, executable: URL?, body: CGRect? = nil) {
        let sibling = executable != nil && executable == Bundle.main.executableURL
        var raise = pid == rex?.pid || pid == getpid()
        if !raise && sibling, let host = rex {
            let paneBody = body ?? placement.flatMap { placement in
                WindowServer.bounds(of: host.number).flatMap { chrome.body(placement, in: $0) }
            }
            // Activating an exposed sibling does not raise Rex through other apps.
            if let paneBody {
                raise = !Self.coveredByOtherApp(paneBody, above: WindowServer.above(host.number), host: host.pid, sibling: pid)
            }
        }
        let level: NSWindow.Level = raise ? .floating : .normal
        guard window.level != level else { return }
        window.level = level
        if level == .normal, shown, let number = rex?.number {
            window.order(.above, relativeTo: Int(number))
        }
    }

    static func coveredByOtherApp(_ body: CGRect, above windows: [[String: Any]], host: pid_t, sibling: pid_t) -> Bool {
        let levelsCovered = NSWindow.Level.normal.rawValue...NSWindow.Level.floating.rawValue
        return windows.contains { item in
            guard let layer = item[kCGWindowLayer as String] as? Int, levelsCovered.contains(layer),
                  let pid = item[kCGWindowOwnerPID as String] as? pid_t, pid != host, pid != sibling, pid != getpid(),
                  let dictionary = item[kCGWindowBounds as String] as? NSDictionary,
                  let bounds = CGRect(dictionaryRepresentation: dictionary), bounds.intersects(body) else { return false }
            return NSRunningApplication(processIdentifier: pid)?.executableURL != Bundle.main.executableURL
        }
    }

    func applicationActivated(_ note: Notification) {
        guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
        updateLevel(for: app.processIdentifier, executable: app.executableURL)
        guard app.processIdentifier == rex?.pid, sessionIsShown else { return }
        // The mouse-down and Rex's new focused block can arrive after activation.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
            guard let self, self.sessionIsShown, self.rexIsActive else { return }
            self.requestFocusAfterRefresh()
        }
    }

    func reclaimFocusAfterActivation(at requestedAt: TimeInterval = ProcessInfo.processInfo.systemUptime) {
        focusRequestedByActivation = nil
        guard sessionIsShown, placement?.focused == true, !coveredByRex, rexIsActive,
              Date().timeIntervalSince(forwardedAt) > 1 else { return }
        guard shown else {
            // During layout animation lastFrame still belongs to the previous placement.
            if Date() < settleUntil { focusRequestedByActivation = requestedAt }
            return
        }
        if !clickedOutsidePane(at: requestedAt) { takeFocus() }
    }

    func clickedOutsidePane(at time: TimeInterval) -> Bool {
        guard let click = lastExternalClick, time - click.time <= 0.75 else { return false }
        // Both are AppKit screen points: extend upwards from the body to include its header.
        var pane = lastFrame
        pane.size.height += chrome.header
        return !pane.contains(click.point)
    }

    func takeFocus() {
        guard sessionIsShown else { return }
        guard shown else { focusWhenShown = true; return }
        guard placement?.focused == true, !coveredByRex, rexIsActive || NSApp.isActive else { return }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKey()
        if window.firstResponder == nil || window.firstResponder === window { window.makeFirstResponder(web) }
    }

    func activateRex() {
        guard let pid = rex?.pid else { return }
        NSRunningApplication(processIdentifier: pid)?.activate()
    }

    /// Clicking into this window makes its block Rex's focused one.
    func windowBecameKey() {
        guard placement?.focused == false else { return }
        let session = session, block = block
        Rex.background { _ = Rex.call("session.focus_block", ["session_id": session, "block_id": block]) }
    }

    // MARK: Zoom

    /// The page zoom steps Cmd+= and Cmd+- move through, as in Safari.
    static let zoomSteps: [CGFloat] = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]

    @objc func zoomIn() { zoom(to: Preview.zoomSteps.first { $0 > web.pageZoom + 0.001 } ?? web.pageZoom) }
    @objc func zoomOut() { zoom(to: Preview.zoomSteps.last { $0 < web.pageZoom - 0.001 } ?? web.pageZoom) }
    @objc func actualSize() {
        web.magnification = 1
        zoom(to: 1)
    }

    /// Page zoom lays the page out again at the new size, so the preview measures its page breaks in
    /// the same units as before; the page shows the new zoom for a moment.
    func zoom(to level: CGFloat) {
        web.pageZoom = level
        web.evaluateJavaScript("window.rexDocxZoomed?.(\(level))")
    }

    @objc func closePane() {
        window.orderOut(nil)
        Rex.run(["block", "close", "--session", session, block])
        shutDown()
    }

    // MARK: Rex shortcuts

    /// Shortcuts that stay with the page even when Rex binds them.
    static let reserved: Set<Chord> = Set(["cmd+c", "cmd+a", "cmd+w", "cmd+q"].compactMap(Chord.init))

    func loadBindings() {
        let session = session
        Rex.background {
            var parsed: [Binding] = []
            if let data = Rex.run(["keymap", "--json"]),
               let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
                for item in object["bindings"] as? [[String: Any]] ?? [] {
                    guard let action = item["action"] as? String, action != "pane.send_key",
                          let keys = item["keys"] as? [String] else { continue }
                    // A key mode's bindings apply only while Rex is in that mode,
                    // which this window can't see; outside it the key is the page's.
                    if let mode = item["mode"] as? String, !mode.isEmpty { continue }
                    let chords = keys.compactMap(Chord.init)
                    guard !chords.isEmpty, chords.count == keys.count,
                          !(chords.count == 1 && Preview.reserved.contains(chords[0])) else { continue }
                    parsed.append(Binding(keys: chords, action: action, args: item["args"]))
                }
            }
            var client: String?
            if let list = Rex.call("client.list", [:])?["clients"] as? [[String: Any]] {
                let apps = list.filter { ($0["info"] as? [String: Any])?["kind"] as? String == "app" }
                client = (apps.first { ($0["session_ids"] as? [String] ?? []).contains(session) } ?? apps.first)?["client_id"] as? String
            }
            DispatchQueue.main.async {
                self.bindings = parsed
                self.appClient = client
            }
        }
    }

    /// Handles a key that Rex binds; false lets the page and menus have it.
    func handleRexKey(_ event: NSEvent) -> Bool {
        // Keys typed in the save dialog stay with it.
        guard event.window === window, let chord = Chord(event), !bindings.isEmpty else { return false }
        let typed = (pendingPrefix ?? []) + [chord]
        if let binding = bindings.first(where: { $0.keys == typed }) {
            pendingPrefix = nil
            perform(binding)
            return true
        }
        if bindings.contains(where: { $0.keys.count > typed.count && Array($0.keys.prefix(typed.count)) == typed }) {
            pendingPrefix = typed
            return true
        }
        let swallowed = pendingPrefix != nil
        pendingPrefix = nil
        return swallowed
    }

    /// The agent pane this document was opened beside, which Shift+Cmd+E sends the selection to.
    static let agent = ProcessInfo.processInfo.environment["REX_DOCX_BESIDE"].flatMap { $0.isEmpty ? nil : $0 }

    /// Runs a binding's action as Rex would for its key. An action from the config file, such as
    /// docx_send, runs on the server through `client.action`, and the app performs what it queues;
    /// the app's own actions, such as pane.zoom, only the app can perform, so they go to it directly.
    func perform(_ binding: Binding) {
        forwardedAt = Date()
        var input: [String: Any] = ["action": binding.action, "session_id": session, "block_id": block, "origin": "key"]
        if let args = binding.args, !(args is NSNull) {
            input["args"] = args
        } else if binding.action == "docx_send", let agent = Preview.agent {
            // Without a target it asks which pane in a picker, which this window's client cannot show.
            input["args"] = ["target": agent]
        }
        // Actions that open Rex UI need Rex in front to take the typing.
        let staysHere = binding.action.hasPrefix("pane.resize") || binding.action == "pane.zoom"
        if !staysHere { activateRex() }
        let client = appClient
        let session = session, block = block
        Rex.background {
            guard let client else { _ = Rex.call("client.action", input); return }
            func inApp(_ action: String, _ args: Any?) {
                var request: [String: Any] = ["client_id": client, "action": action, "session_id": session,
                                              "block_id": block, "origin": "key"]
                if let args, !(args is NSNull) { request["args"] = args }
                _ = Rex.call("client.perform", request)
            }
            if let answer = Rex.call("client.action", input) {
                for queued in answer["client_actions"] as? [[String: Any]] ?? [] {
                    if let action = queued["action"] as? String { inApp(action, queued["args"]) }
                }
            } else {
                inApp(binding.action, input["args"])
            }
        }
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let preview: Preview

    init(preview: Preview) {
        self.preview = preview
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = menu()
        preview.window.delegate = self
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self else { return event }
            return self.preview.handleRexKey(event) ? nil : event
        }
        preview.start()
        // Wait for the first layout so the window appears in place, focused.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { self.preview.takeFocus() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func windowDidBecomeKey(_ notification: Notification) { preview.windowBecameKey() }

    func menu() -> NSMenu {
        let main = NSMenu()
        func submenu(_ title: String, _ items: [NSMenuItem]) {
            let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            let menu = NSMenu(title: title)
            items.forEach(menu.addItem)
            holder.submenu = menu
            main.addItem(holder)
        }
        func item(_ title: String, _ action: Selector, _ key: String, target: AnyObject? = nil) -> NSMenuItem {
            let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
            entry.target = target
            return entry
        }
        submenu("rex-docx", [
            item("Close Pane", #selector(Preview.closePane), "w", target: preview),
            item("Quit", #selector(Preview.closePane), "q", target: preview),
        ])
        submenu("Edit", [
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        submenu("View", [
            item("Zoom In", #selector(Preview.zoomIn), "=", target: preview),
            item("Zoom Out", #selector(Preview.zoomOut), "-", target: preview),
            item("Actual Size", #selector(Preview.actualSize), "0", target: preview),
        ])
        return main
    }
}

// MARK: - Main

let environment = ProcessInfo.processInfo.environment
guard CommandLine.arguments.count == 2, let page = URL(string: CommandLine.arguments[1]),
      let session = environment["REX_SESSION"], !session.isEmpty,
      let block = environment["REX_BLOCK"], !block.isEmpty else {
    FileHandle.standardError.write(Data("usage: rex-docx-preview URL, in a Rex pane (REX_SESSION and REX_BLOCK set)\n".utf8))
    exit(2)
}
signal(SIGPIPE, SIG_IGN)
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let preview = Preview(session: session, block: block, page: page)
let delegate = AppDelegate(preview: preview)
app.delegate = delegate
app.run()
