import AppKit
import ApplicationServices

private let ownerBundle = NSRunningApplication(processIdentifier: ownPid)?.bundleIdentifier

func isLiveOwner(_ pid: pid_t) -> Bool {
  if pid <= 0 || pid == ownPid || pid == getpid() { return true }
  guard let ownerBundle else { return false }
  return NSRunningApplication(processIdentifier: pid)?.bundleIdentifier == ownerBundle
}

func canDrive() -> Bool {
  !screenLocked() && AXIsProcessTrusted() && CGPreflightPostEventAccess() && CGPreflightScreenCaptureAccess()
}

private func liveFront() -> NSRunningApplication? {
  guard let app = NSWorkspace.shared.frontmostApplication, !isLiveOwner(app.processIdentifier),
    !app.isTerminated, app.isActive else { return nil }
  return app
}

private struct NamedControl {
  let window: CGWindowID
  let owner: pid_t
  let node: AXUIElement
  let bounds: CGRect
}

private var named: NamedControl?

private func findControl(_ name: String) -> NamedControl? {
  guard !name.isEmpty, name.utf16.count <= 160, let app = liveFront() else { return nil }
  let pid = app.processIdentifier
  let ax = AXUIElementCreateApplication(pid)
  AXUIElementSetMessagingTimeout(ax, 0.15)
  guard let root: AXUIElement = attribute(ax, kAXFocusedWindowAttribute),
    let bounds = frame(of: root) else { return nil }
  var stack = [root]
  var match: NamedControl?
  let deadline = ProcessInfo.processInfo.systemUptime + 0.95
  var seen = 0
  while let item = stack.popLast() {
    seen += 1
    guard seen <= maxGuard, ProcessInfo.processInfo.systemUptime < deadline else { return nil }
    if isProtected(item) { continue }
    guard let children = elements(item, kAXChildrenAttribute) else { return nil }
    stack.append(contentsOf: children)
    let label: String? = attribute(item, kAXTitleAttribute)
    let detail: String? = attribute(item, kAXDescriptionAttribute)
    guard [label, detail].contains(where: { $0?.localizedCaseInsensitiveCompare(name) == .orderedSame }),
      let box = frame(of: item), let owner: AXUIElement = attribute(item, kAXWindowAttribute),
      CFEqual(root, owner) else { continue }
    let rect = CGRect(x: box["x"]!, y: box["y"]!, width: box["width"]!, height: box["height"]!)
    guard !rect.isEmpty, let top = topWindow(at: CGPoint(x: rect.midX, y: rect.midY)),
      top.pid == pid, top.over == nil, rectInfo(top.bounds) == bounds, top.bounds.contains(rect)
    else { continue }
    if match != nil { return nil }
    match = NamedControl(window: top.number, owner: pid, node: item, bounds: rect)
  }
  return app.isActive ? match : nil
}

private func mouse(_ op: String, _ request: [String: Any]) -> String {
  func point(_ x: String, _ y: String) -> CGPoint? {
    guard let a = request[x] as? Double, let b = request[y] as? Double,
      a.isFinite, b.isFinite else { return nil }
    return CGPoint(x: a, y: b)
  }
  guard let at = point("x", "y"), let target = topWindow(at: at, includeDesktop: true),
    !isLiveOwner(target.pid), NSEvent.pressedMouseButtons == 0,
    let home = CGEvent(source: nil)?.location else { return "blocked" }
  if let expected = request["windowId"] as? String {
    defer { named = nil }
    guard let control = named, expected == String(control.window), target.number == control.window,
      target.pid == control.owner, liveFront()?.processIdentifier == control.owner,
      control.bounds.contains(at), frame(of: control.node) == rectInfo(control.bounds),
      !isProtected(control.node) else { return "none" }
  }
  var events = [CGEvent]()
  var end = at
  if op == "wheel" {
    guard let notches = request["notches"] as? Int32, (-60...60).contains(notches),
      let event = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1,
        wheel1: -notches, wheel2: 0, wheel3: 0) else { return "error" }
    event.location = at
    events.append(event)
  } else {
    let drag = op == "drag"
    let button = drag ? "left" : request["button"] as? String
    let right = button == "right"
    let key: CGMouseButton = right ? .right : .left
    guard right || button == "left", let count = drag ? 1 : request["count"] as? Int,
      count == 1 || count == 2 else { return "error" }
    if drag {
      guard let to = point("toX", "toY"), let dest = topWindow(at: to, includeDesktop: true),
        !isLiveOwner(dest.pid) else { return "blocked" }
      end = to
    }
    for click in 1...count {
      guard let down = CGEvent(mouseEventSource: nil, mouseType: right ? .rightMouseDown : .leftMouseDown,
        mouseCursorPosition: at, mouseButton: key),
        let up = CGEvent(mouseEventSource: nil, mouseType: right ? .rightMouseUp : .leftMouseUp,
        mouseCursorPosition: end, mouseButton: key) else { return "blocked" }
      down.setIntegerValueField(.mouseEventClickState, value: Int64(click))
      up.setIntegerValueField(.mouseEventClickState, value: Int64(click))
      events.append(down)
      if drag {
        for location in [CGPoint(x: (at.x + end.x) / 2, y: (at.y + end.y) / 2), end] {
          guard let move = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged,
            mouseCursorPosition: location, mouseButton: key) else { return "blocked" }
          events.append(move)
        }
      }
      events.append(up)
    }
  }
  guard topWindow(at: at, includeDesktop: true)?.number == target.number,
    NSEvent.pressedMouseButtons == 0, canDrive() else { return "blocked" }
  for event in events { event.post(tap: .cghidEventTap) }
  if let now = CGEvent(source: nil)?.location, now == at || now == end {
    CGWarpMouseCursorPosition(home)
  }
  return "ok"
}

private func openPage(_ value: String) -> String {
  guard value.utf16.count <= 2048, let url = URL(string: value),
    ["https", "http"].contains(url.scheme?.lowercased() ?? ""), url.host?.isEmpty == false,
    url.user == nil, url.password == nil else { return "error" }
  let workspace = NSWorkspace.shared
  let front = liveFront()?.bundleURL
  let browser = workspace.urlsForApplications(toOpen: url).first { $0 == front }
  guard let target = browser ?? workspace.urlForApplication(toOpen: url),
    let bundle = Bundle(url: target)?.bundleIdentifier, bundle != ownerBundle,
    canDrive(), launch(target, opening: url, foreground: true) != nil else { return "blocked" }
  return "ok"
}

func liveInput(_ id: Int, _ op: String, _ request: [String: Any]) {
  var reply: [String: Any] = ["id": id, "status": "blocked"]
  defer { emit(reply) }
  guard canDrive() else { return }
  switch op {
  case "named":
    guard liveFront() != nil else { return }
    named = findControl(request["name"] as? String ?? "")
    guard let control = named else { reply["status"] = "none"; return }
    reply["frame"] = rectInfo(control.bounds)
    reply["windowId"] = String(control.window)
    reply["status"] = "ok"
  case "openUrl":
    reply["status"] = openPage(request["url"] as? String ?? "")
  case "keys", "text":
    guard let app = liveFront(), let value = request[op] as? String else { return }
    reply["status"] = liveKeyboard(app, value, typing: op == "text")
  default:
    reply["status"] = mouse(op, request)
  }
}
