import AppKit
import Carbon

// Virtual key positions for shortcuts. Dictation uses Unicode independently of the input source.
private let keys: [String: CGKeyCode] = [
  "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
  "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
  "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28,
  "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "enter": 36, "l": 37,
  "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46,
  ".": 47, "tab": 48, "space": 49, "\u{60}": 50, "backspace": 51, "escape": 53,
  "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100,
  "f9": 101, "f10": 109, "f11": 103, "f12": 111, "home": 115, "pageup": 116,
  "delete": 117, "end": 119, "pagedown": 121, "left": 123, "right": 124, "down": 125, "up": 126,
]

private let modifiers: [String: (CGKeyCode, CGEventFlags)] = [
  "fn": (63, .maskSecondaryFn), "cmd": (55, .maskCommand), "shift": (56, .maskShift),
  "alt": (58, .maskAlternate), "ctrl": (59, .maskControl),
]

private func chord(_ value: String) -> [CGEvent]? {
  let media = ["volumeup": 0, "volumedown": 1, "mute": 7, "playpause": 16]
  if let key = media[value] {
    var events = [CGEvent]()
    for state in [0xA00, 0xB00] {
      guard let event = NSEvent.otherEvent(with: .systemDefined, location: .zero,
        modifierFlags: NSEvent.ModifierFlags(rawValue: UInt(state)), timestamp: 0,
        windowNumber: 0, context: nil, subtype: 8, data1: (key << 16) | state, data2: -1)?.cgEvent
      else { return nil }
      events.append(event)
    }
    return events
  }
  var parts = value.components(separatedBy: "+")
  guard let name = parts.popLast(), let key = keys[name], parts.count <= 3 else { return nil }
  var flags = CGEventFlags()
  var events = [CGEvent]()
  for part in parts {
    guard let (code, flag) = modifiers[part], !flags.contains(flag),
      let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true) else { return nil }
    flags.insert(flag)
    event.flags = flags
    events.append(event)
  }
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: down) else { return nil }
    event.flags = flags
    events.append(event)
  }
  for part in parts.reversed() {
    guard let (code, flag) = modifiers[part],
      let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else { return nil }
    flags.remove(flag)
    event.flags = flags
    events.append(event)
  }
  return events
}

func liveKeyboard(_ app: NSRunningApplication, _ value: String, typing: Bool) -> String {
  guard !value.isEmpty, value.utf16.count <= 2000 else { return "error" }
  let system = AXUIElementCreateSystemWide()
  AXUIElementSetMessagingTimeout(system, 0.15)
  func send(_ events: [CGEvent]?) -> String {
    guard let events, !screenLocked() else { return "blocked" }
    if IsSecureEventInputEnabled() { return "password" }
    var pid: pid_t = 0
    guard let element: AXUIElement = attribute(system, kAXFocusedUIElementAttribute),
      AXUIElementGetPid(element, &pid) == .success, pid == app.processIdentifier else { return "blocked" }
    if isProtected(element) || IsSecureEventInputEnabled() { return "password" }
    guard app.isActive, !screenLocked() else { return "blocked" }
    for event in events { event.post(tap: .cghidEventTap) }
    return "ok"
  }
  if !typing { return send(chord(value)) }
  // A Quartz event holds up to 20 UTF-16 units. Never split a surrogate pair or
  // send text after a tab or newline without checking the new focus.
  var units = [UniChar]()
  func flush() -> String {
    guard !units.isEmpty else { return "ok" }
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true),
      let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)
    else { return "blocked" }
    for event in [down, up] {
      event.flags = []
      event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
    }
    units.removeAll(keepingCapacity: true)
    return send([down, up])
  }
  for character in value {
    let special = character.isNewline || character == "\t"
    let next = String(character).utf16
    if special || units.count + next.count > 20 {
      let result = flush()
      if result != "ok" { return result }
    }
    if special {
      let result = send(chord(character.isNewline ? "enter" : "tab"))
      if result != "ok" { return result }
    } else {
      guard next.count <= 20 else { return "error" }
      units.append(contentsOf: next)
    }
  }
  return flush()
}
