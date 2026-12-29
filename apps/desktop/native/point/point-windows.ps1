param([Parameter(Mandatory = $true)][int]$OwnPid)

$ErrorActionPreference = "Stop"
# Finding a command by name makes PowerShell read every module on the computer, which can take
# longer than a person waits. Add-Type is the only one used here, so load its module directly.
$PSModuleAutoLoadingPreference = "None"
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1"
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions
$references = @(
  [System.Windows.Automation.AutomationElement].Assembly.Location
  [System.Windows.Automation.AutomationProperty].Assembly.Location
  [System.Windows.Point].Assembly.Location
  [System.Web.Script.Serialization.JavaScriptSerializer].Assembly.Location
  [System.Diagnostics.Process].Assembly.Location
)
Add-Type -ReferencedAssemblies $references -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;
using System.Web.Script.Serialization;

public static class RakazoPoint {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PROCESSENTRY32 {
    public uint dwSize, cntUsage, th32ProcessID;
    public IntPtr th32DefaultHeapID;
    public uint th32ModuleID, cntThreads, th32ParentProcessID;
    public int pcPriClassBase;
    public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
  }
  [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hWnd, int command);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr obj, int index, StringBuilder info, int length, out int needed);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint attach, uint to, bool on);
  [DllImport("user32.dll")] static extern bool PeekMessage(out MSG message, IntPtr window, uint min, uint max, uint remove);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32First(IntPtr snapshot, ref PROCESSENTRY32 entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32Next(IntPtr snapshot, ref PROCESSENTRY32 entry);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attribute, out int value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attribute, out RECT value, int size);

  const uint GW_HWNDNEXT = 2;
  const int GWL_EXSTYLE = -20;
  const int WS_EX_TRANSPARENT = 0x20;
  const int WS_EX_TOOLWINDOW = 0x80;
  const int WS_EX_LAYERED = 0x00080000;
  const int WS_EX_NOREDIRECTIONBITMAP = 0x00200000;
  const int WS_EX_NOACTIVATE = 0x08000000;
  const int SW_RESTORE = 9;
  const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
  const int DWMWA_CLOAKED = 14;
  const int MAX_CHAIN = 8;
  const int MAX_TEXT = 4000;
  const int MAX_DEPTH = 64;
  const int MAX_CHILDREN = 400;
  const int MAX_SCAN = 4096;
  const int MAX_VISITS = 4096;
  const int MAX_BRANCHES = 4;
  const uint TH32CS_SNAPPROCESS = 0x00000002;
  static IntPtr remembered = IntPtr.Zero;
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 1 << 20 };

  static bool Locked() {
    IntPtr desktop = OpenInputDesktop(0, false, 0x0001);
    if (desktop == IntPtr.Zero) return true;
    try {
      var name = new StringBuilder(256);
      int needed;
      if (!GetUserObjectInformation(desktop, 2, name, name.Capacity * 2, out needed)) return true;
      return !string.Equals(name.ToString(), "Default", StringComparison.OrdinalIgnoreCase);
    } finally { CloseDesktop(desktop); }
  }

  static Dictionary<string, object> Rect(RECT r) {
    return new Dictionary<string, object> { { "x", r.Left }, { "y", r.Top }, { "width", r.Right - r.Left }, { "height", r.Bottom - r.Top } };
  }

  static bool Shown(IntPtr hWnd, out RECT rect, bool includeMinimized) {
    rect = new RECT();
    if (!IsWindowVisible(hWnd) || (!includeMinimized && IsIconic(hWnd))) return false;
    int cloaked;
    if (DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return false;
    if (includeMinimized && IsIconic(hWnd)) return true;
    if (DwmGetWindowAttribute(hWnd, DWMWA_EXTENDED_FRAME_BOUNDS, out rect, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(hWnd, out rect)) return false;
    return rect.Right > rect.Left && rect.Bottom > rect.Top;
  }

  static bool Contains(RECT r, int x, int y) { return x >= r.Left && x < r.Right && y >= r.Top && y < r.Bottom; }
  static bool Intersects(RECT a, RECT b) { return a.Left < b.Right && b.Left < a.Right && a.Top < b.Bottom && b.Top < a.Bottom; }

  static Dictionary<string, object> WindowInfo(IntPtr hWnd, uint pid, RECT rect) {
    string exe;
    string name;
    string file = "";
    using (var process = Process.GetProcessById((int)pid)) {
      name = exe = process.ProcessName;
      try {
        using (var module = process.MainModule) {
          file = module.FileName ?? "";
          if (!string.IsNullOrEmpty(module.FileVersionInfo.FileDescription)) name = module.FileVersionInfo.FileDescription;
        }
      } catch (System.ComponentModel.Win32Exception) { file = ""; }
    }
    var title = new StringBuilder(4096);
    if (GetWindowText(hWnd, title, title.Capacity) == title.Capacity - 1) throw new InvalidOperationException();
    return new Dictionary<string, object> { { "pid", (int)pid }, { "windowId", "w-" + hWnd.ToInt64() }, { "path", file }, { "appId", exe }, { "app", name }, { "title", title.ToString() }, { "frame", Rect(rect) } };
  }

  static IEnumerable<KeyValuePair<IntPtr, RECT>> Windows(int ownPid, bool includeMinimized = false) {
    IntPtr hWnd = GetTopWindow(IntPtr.Zero);
    for (int i = 0; hWnd != IntPtr.Zero && i < 4096; i++, hWnd = GetWindow(hWnd, GW_HWNDNEXT)) {
      RECT rect;
      if (!Shown(hWnd, out rect, includeMinimized)) continue;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      if ((int)pid == ownPid) continue;
      yield return new KeyValuePair<IntPtr, RECT>(hWnd, rect);
    }
    if (hWnd != IntPtr.Zero) throw new InvalidOperationException();
  }

  static string Bounded(string text) {
    if (string.IsNullOrEmpty(text)) return null;
    return text.Length > MAX_TEXT ? text.Substring(0, MAX_TEXT) : text;
  }

  static Dictionary<string, object> Describe(AutomationElement element) {
    var current = element.Current;
    var item = new Dictionary<string, object> { { "role", current.ControlType.ProgrammaticName.Replace("ControlType.", "") } };
    var r = current.BoundingRectangle;
    if (!r.IsEmpty && !double.IsInfinity(r.Width)) item["frame"] = new Dictionary<string, object> { { "x", r.X }, { "y", r.Y }, { "width", r.Width }, { "height", r.Height } };
    if (current.ControlType == ControlType.Document || current.ControlType == ControlType.Window) return item;
    var name = Bounded(current.Name);
    if (name != null) item["name"] = name;
    var help = Bounded(current.HelpText);
    if (help != null) item["description"] = help;
    object pattern;
    if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) {
      var value = Bounded(((ValuePattern)pattern).Current.Value);
      if (value != null && value != name) item["value"] = value;
    }
    return item;
  }

  static double Area(System.Windows.Rect r) {
    return r.IsEmpty || double.IsInfinity(r.Width) || double.IsInfinity(r.Height) ? double.PositiveInfinity : r.Width * r.Height;
  }

  static bool BelongsToProcess(int childPid, int ownerPid, int ownPid) {
    if (childPid <= 0 || childPid == ownPid) return false;
    if (childPid == ownerPid) return true;
    IntPtr snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return false;
    try {
      var parents = new Dictionary<int, int>();
      var entry = new PROCESSENTRY32 { dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32)) };
      if (Process32First(snap, ref entry)) {
        do { parents[(int)entry.th32ProcessID] = (int)entry.th32ParentProcessID; }
        while (Process32Next(snap, ref entry));
      }
      int cur = childPid;
      for (int hop = 0; hop < 8; hop++) {
        int parent;
        if (!parents.TryGetValue(cur, out parent) || parent <= 0 || parent == cur) return false;
        if (parent == ownPid) return false;
        if (parent == ownerPid) return true;
        cur = parent;
      }
      return false;
    } finally { CloseHandle(snap); }
  }

  static AutomationElement Deepest(AutomationElement root, int x, int y) {
    var point = new System.Windows.Point(x, y);
    int visits = 0;
    return Descend(root, point, x, y, 0, ref visits);
  }

  static AutomationElement Descend(AutomationElement element, System.Windows.Point point, int x, int y, int depth, ref int visits) {
    if (depth >= MAX_DEPTH) throw new InvalidOperationException();
    var walker = TreeWalker.ControlViewWalker;
    var matches = new List<KeyValuePair<AutomationElement, double>>();
    AutomationElement child;
    try { child = walker.GetFirstChild(element); } catch (ElementNotAvailableException) { return element; }
    for (int i = 0; child != null; i++) {
      if (i >= MAX_CHILDREN && matches.Count > 0) break;
      if (i >= MAX_SCAN || visits >= MAX_VISITS) throw new InvalidOperationException();
      visits++;
      try {
        var current = child.Current;
        var r = current.BoundingRectangle;
        if (!r.IsEmpty && r.Contains(point) && x < r.Right && y < r.Bottom && !current.IsOffscreen) {
          matches.Add(new KeyValuePair<AutomationElement, double>(child, Area(r)));
        }
      } catch (ElementNotAvailableException) { }
      try { child = walker.GetNextSibling(child); } catch (ElementNotAvailableException) { break; }
    }
    if (matches.Count == 0) return element;
    if (matches.Count == 1) return Descend(matches[0].Key, point, x, y, depth + 1, ref visits);
    // Reverse first so later siblings (higher z-order) win equal-area ties, then try smallest boxes first.
    matches.Reverse();
    matches.Sort((a, b) => a.Value.CompareTo(b.Value));
    AutomationElement best = null;
    double bestArea = double.PositiveInfinity;
    int limit = Math.Min(matches.Count, MAX_BRANCHES);
    for (int i = 0; i < limit; i++) {
      if (best != null && visits >= MAX_VISITS) break;
      AutomationElement candidate;
      try { candidate = Descend(matches[i].Key, point, x, y, depth + 1, ref visits); }
      catch (InvalidOperationException) { if (best != null) break; throw; }
      double area;
      try { area = Area(candidate.Current.BoundingRectangle); } catch (ElementNotAvailableException) { continue; }
      if (best == null || area < bestArea) { best = candidate; bestArea = area; }
      if (area < matches[i].Value * 0.5) break;
    }
    return best ?? element;
  }

  static string Handle(Dictionary<string, object> request, int ownPid, CancellationToken stop) {
    var id = Convert.ToInt32(request["id"]);
    var reply = new Dictionary<string, object> { { "id", id }, { "status", "error" } };
    try {
      if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero) throw new InvalidOperationException();
      if (Locked()) { reply["status"] = "locked"; return Json.Serialize(reply); }
      stop.ThrowIfCancellationRequested();
      string op = Convert.ToString(request["op"]);
      if (op == "hit") Hit(reply, Convert.ToInt32(request["x"]), Convert.ToInt32(request["y"]), ownPid);
      else if (op == "highlight") Highlight(reply, Convert.ToInt32(request["pid"]), Convert.ToString(request["label"]), Convert.ToString(request["window"]), Convert.ToString(request["windowId"]), ownPid);
      else if (op == "windows") ListWindows(reply, request, ownPid);
      else if (op == "openMaps") OpenMaps(reply, request, ownPid, stop);
      else if (op == "switchApp") SwitchApp(reply, Convert.ToString(request["name"]), ownPid, stop);
      else if (op == "front") Front(reply, ownPid);
      else if (op == "restore") Restore(reply);
      else if (op == "frontInfo") FrontInfo(reply, ownPid);
      else if (op == "named") NamedControl(reply, Convert.ToString(request["name"]), ownPid, stop);
      else if (op == "openUrl") OpenUrl(reply, Convert.ToString(request["url"]), ownPid, stop);
      else if (op == "keys" || op == "text") Keyboard(reply, request, op, ownPid, stop);
      else if (op == "click" || op == "drag" || op == "wheel") Mouse(reply, request, op, ownPid, stop);
      else reply["status"] = "unsupported";
    } catch (Exception) { reply["status"] = "error"; }
    return Json.Serialize(reply);
  }

  static bool ClickThrough(IntPtr hWnd) {
    int ex = GetWindowLong(hWnd, GWL_EXSTYLE);
    return (ex & WS_EX_TRANSPARENT) != 0 && (ex & (WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP)) != 0;
  }

  static void Hit(Dictionary<string, object> reply, int x, int y, int ownPid) {
    IntPtr top = IntPtr.Zero;
    RECT frame = new RECT();
    bool ambiguous = false;
    foreach (var window in Windows(ownPid)) {
      if (!Contains(window.Value, x, y)) continue;
      if (ClickThrough(window.Key)) continue;
      int ex = GetWindowLong(window.Key, GWL_EXSTYLE);
      if ((ex & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT)) != 0) ambiguous = true;
      top = window.Key; frame = window.Value; break;
    }
    if (top == IntPtr.Zero) { reply["status"] = "none"; return; }
    uint pid;
    GetWindowThreadProcessId(top, out pid);
    if (ambiguous) { reply["status"] = "ambiguous"; return; }
    reply["window"] = WindowInfo(top, pid, frame);
    var root = AutomationElement.FromHandle(top);
    var element = Deepest(root, x, y);
    if (!BelongsToProcess(element.Current.ProcessId, (int)pid, ownPid)) { reply["status"] = "error"; return; }
    var chain = new List<AutomationElement>();
    var walker = TreeWalker.ControlViewWalker;
    var at = element;
    for (int depth = 0; at != null && depth <= MAX_DEPTH; depth++, at = walker.GetParent(at)) {
      if (at.Current.IsPassword) {
        reply["chain"] = new object[] { new Dictionary<string, object> { { "protected", true } } };
        reply["status"] = "ok";
        return;
      }
      if (Automation.Compare(at, root)) break;
      if (at.Current.ControlType == ControlType.Document) reply["pageTitle"] = Bounded(at.Current.Name);
      if (chain.Count < MAX_CHAIN) chain.Add(at);
    }
    if (at == null || !Automation.Compare(at, root)) { reply["status"] = "error"; return; }
    reply["chain"] = chain.ConvertAll(Describe);
    reply["status"] = "ok";
  }

  static void Highlight(Dictionary<string, object> reply, int target, string label, string title, string windowId, int ownPid) {
    reply["status"] = "none";
    var above = new List<RECT>();
    foreach (var window in Windows(ownPid)) {
      if (ClickThrough(window.Key)) continue;
      uint pid;
      GetWindowThreadProcessId(window.Key, out pid);
      if ((int)pid != target || "w-" + window.Key.ToInt64() != windowId) { above.Add(window.Value); continue; }
      var actual = new StringBuilder(4096);
      GetWindowText(window.Key, actual, actual.Capacity);
      // Empty is an exact title too. The duplicate check below still requires a unique match.
      if (actual.ToString() != title) { above.Add(window.Value); continue; }
      foreach (var other in Windows(ownPid)) {
        if (other.Key == window.Key) continue;
        uint owner;
        GetWindowThreadProcessId(other.Key, out owner);
        if ((int)owner != target) continue;
        actual.Clear();
        GetWindowText(other.Key, actual, actual.Capacity);
        if (actual.ToString() == title) return;
      }
      var named = new PropertyCondition(AutomationElement.NameProperty, label);
      var matches = AutomationElement.FromHandle(window.Key).FindAll(TreeScope.Descendants, named);
      if (matches.Count != 1) return;
      var item = matches[0].Current;
      var r = item.BoundingRectangle;
      if (item.IsPassword || item.IsOffscreen || !BelongsToProcess(item.ProcessId, target, ownPid) || r.IsEmpty) return;
      int x = (int)(r.X + r.Width / 2), y = (int)(r.Y + r.Height / 2);
      if (!Contains(window.Value, x, y) || above.Exists(box => Contains(box, x, y))) return;
      reply["frame"] = new Dictionary<string, object> { { "x", r.X }, { "y", r.Y }, { "width", r.Width }, { "height", r.Height } };
      reply["status"] = "ok";
      return;
    }
  }

  // "Word" is listed as "Microsoft Word", and people say the short name.
  static bool Named(string app, string name) {
    return !string.IsNullOrEmpty(app) && !string.IsNullOrEmpty(name) &&
      (string.Equals(app, name, StringComparison.OrdinalIgnoreCase) ||
        app.EndsWith(" " + name, StringComparison.OrdinalIgnoreCase));
  }

  static object Call(object target, string member, params object[] args) {
    return target.GetType().InvokeMember(member, BindingFlags.InvokeMethod | BindingFlags.GetProperty, null, target, args);
  }

  // Opens an installed app by its Start menu name, never a path or a command line.
  static bool Launch(string name, int ownPid, CancellationToken stop, out IntPtr target, out uint pid) {
    target = IntPtr.Zero;
    pid = 0;
    var before = new HashSet<IntPtr>();
    foreach (var window in Windows(ownPid, includeMinimized: true)) before.Add(window.Key);
    object shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
    object items = Call(Call(shell, "NameSpace", "shell:AppsFolder"), "Items");
    object exact = null, close = null;
    bool several = false;
    int count = Convert.ToInt32(Call(items, "Count"));
    for (int i = 0; i < count; i++) {
      stop.ThrowIfCancellationRequested();
      object item = Call(items, "Item", i);
      string label = Convert.ToString(Call(item, "Name"));
      if (string.Equals(label, name, StringComparison.OrdinalIgnoreCase)) { exact = item; break; }
      if (!Named(label, name)) continue;
      several = close != null;
      close = item;
    }
    object chosen = exact ?? (several ? null : close);
    if (chosen == null) return false;
    if (!CanInput(stop)) return false;
    Call(chosen, "InvokeVerb");
    var timer = Stopwatch.StartNew();
    while (timer.ElapsedMilliseconds < 7000) {
      Pause(100, stop);
      foreach (var window in Windows(ownPid)) {
        if (before.Contains(window.Key)) continue;
        int ex = GetWindowLong(window.Key, GWL_EXSTYLE);
        if ((ex & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) != 0) continue;
        if (GetWindowTextLength(window.Key) == 0) continue;
        target = window.Key;
        GetWindowThreadProcessId(target, out pid);
        return pid != 0;
      }
    }
    return false;
  }

  static void OpenMaps(Dictionary<string, object> reply, Dictionary<string, object> request, int ownPid, CancellationToken stop) {
    reply["status"] = "none";
    string url = "https://www.google.com/maps";
    object route;
    if (request.TryGetValue("route", out route)) {
      var points = route as Dictionary<string, object>;
      object from, to;
      if (points == null || !points.TryGetValue("origin", out from) ||
          !points.TryGetValue("destination", out to)) return;
      string origin = from as string, destination = to as string;
      if (string.IsNullOrWhiteSpace(origin) || string.IsNullOrWhiteSpace(destination) ||
          origin.Length > 120 || destination.Length > 120) return;
      url += "/dir/?api=1&origin=" + Uri.EscapeDataString(origin) + "&destination=" + Uri.EscapeDataString(destination);
    }
    foreach (var folder in new[] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.LocalApplicationData }) {
      string root = Environment.GetFolderPath(folder);
      if (string.IsNullOrEmpty(root)) continue;
      string chrome = System.IO.Path.Combine(root, @"Google\Chrome\Application\chrome.exe");
      if (!System.IO.File.Exists(chrome)) continue;
      if (!CanInput(stop)) return;
      using (Process.Start(new ProcessStartInfo(chrome, url) { UseShellExecute = false })) {
        var timer = Stopwatch.StartNew();
        do {
          SwitchApp(reply, "chrome", ownPid, stop, chrome);
          if (Convert.ToString(reply["status"]) == "ok") return;
          Pause(50, stop);
        } while (timer.ElapsedMilliseconds < 2000);
      }
      return;
    }
  }

  static void SwitchApp(Dictionary<string, object> reply, string name, int ownPid, CancellationToken stop, string path = null) {
    reply["status"] = "none";
    IntPtr target = IntPtr.Zero;
    uint selected = 0;
    foreach (var pair in Windows(ownPid, includeMinimized: true)) {
      uint pid;
      GetWindowThreadProcessId(pair.Key, out pid);
      if (pid == 0) continue;
      // Front to back: the first open window wins, whichever copy of the app it belongs to.
      // A page that was just opened may be in any copy, so a path has to mean one process.
      if (selected != 0 && (path == null || pid == selected) && (!IsIconic(target) || IsIconic(pair.Key))) continue;
      if (pid == selected) { target = pair.Key; continue; }
      Dictionary<string, object> info;
      try { info = WindowInfo(pair.Key, pid, pair.Value); }
      catch (ArgumentException) { continue; }
      if (path != null) {
        try {
          using (var process = Process.GetProcessById((int)pid))
            if (!string.Equals(process.MainModule.FileName, path, StringComparison.OrdinalIgnoreCase)) continue;
        } catch { continue; }
      } else if (!Named((string)info["app"], name) && !Named((string)info["appId"], name)) continue;
      if (selected != 0 && path != null) return;
      selected = pid;
      target = pair.Key;
      reply["appId"] = info["appId"];
      reply["app"] = info["app"];
      reply["pid"] = info["pid"];
    }
    if (!CanInput(stop)) return;
    if (selected == 0) {
      if (path != null || !Launch(name, ownPid, stop, out target, out selected)) return;
      RECT frame;
      if (!GetWindowRect(target, out frame)) return;
      var opened = WindowInfo(target, selected, frame);
      reply["appId"] = opened["appId"];
      reply["app"] = opened["app"];
      reply["pid"] = opened["pid"];
    }
    if (IsIconic(target) && CanInput(stop)) {
      if (!ShowWindowAsync(target, SW_RESTORE)) return;
      var timer = Stopwatch.StartNew();
      while (IsIconic(target) && timer.ElapsedMilliseconds < 500) Pause(10, stop);
    }
    uint owner;
    GetWindowThreadProcessId(target, out owner);
    if (owner == selected && !IsIconic(target) && CanInput(stop)) {
      reply["windowId"] = "w-" + target.ToInt64();
      Activate(reply, target);
      for (int i = 0; i < 10 && GetForegroundWindow() != target; i++) Pause(15, stop);
      if (GetForegroundWindow() != target) reply["status"] = "error";
    }
  }

  static void Front(Dictionary<string, object> reply, int ownPid) {
    IntPtr front = GetForegroundWindow();
    uint pid;
    uint thread = GetWindowThreadProcessId(front, out pid);
    remembered = thread != 0 && pid != (uint)ownPid ? front : IntPtr.Zero;
    reply["status"] = "ok";
  }

  static void Restore(Dictionary<string, object> reply) {
    IntPtr target = remembered;
    remembered = IntPtr.Zero;
    if (target == IntPtr.Zero || !IsWindow(target) || IsIconic(target)) { reply["status"] = "none"; return; }
    Activate(reply, target);
  }

  static void Activate(Dictionary<string, object> reply, IntPtr target) {
    uint pid;
    uint front = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    uint own = GetCurrentThreadId();
    MSG ignored;
    PeekMessage(out ignored, IntPtr.Zero, 0, 0, 0);
    bool attached = front != 0 && front != own && AttachThreadInput(own, front, true);
    try { reply["status"] = SetForegroundWindow(target) ? "ok" : "error"; }
    finally { if (attached) AttachThreadInput(own, front, false); }
  }

  static bool Guarded(IntPtr hWnd, RECT area) {
    try {
      var password = new PropertyCondition(AutomationElement.IsPasswordProperty, true);
      foreach (AutomationElement field in AutomationElement.FromHandle(hWnd).FindAll(TreeScope.Descendants, password)) {
        var r = field.Current.BoundingRectangle;
        if (!r.IsEmpty && r.Left < area.Right && area.Left < r.Right && r.Top < area.Bottom && area.Top < r.Bottom) return true;
      }
    } catch (ElementNotAvailableException) { return true; }
    return false;
  }

  static void ListWindows(Dictionary<string, object> reply, Dictionary<string, object> request, int ownPid) {
    var area = new RECT();
    area.Left = Convert.ToInt32(request["x"]);
    area.Top = Convert.ToInt32(request["y"]);
    area.Right = area.Left + Convert.ToInt32(request["width"]);
    area.Bottom = area.Top + Convert.ToInt32(request["height"]);
    var found = new List<object>();
    foreach (var window in Windows(ownPid)) {
      if (!Intersects(window.Value, area)) continue;
      uint pid;
      GetWindowThreadProcessId(window.Key, out pid);
      var info = WindowInfo(window.Key, pid, window.Value);
      if (Guarded(window.Key, area)) info["protected"] = true;
      found.Add(info);
      if (found.Count > 512) { reply["status"] = "error"; return; }
    }
    reply["windows"] = found;
    reply["status"] = "ok";
  }
  [StructLayout(LayoutKind.Sequential)] struct POINT {
    public int X, Y;
    public POINT(int x, int y) { X = x; Y = y; }
  }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {
    public int x, y, data;
    public uint flags, time;
    public IntPtr extra;
  }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT {
    public ushort key, scan;
    public uint flags, time;
    public IntPtr extra;
  }
  [StructLayout(LayoutKind.Explicit)] struct InputData {
    [FieldOffset(0)] public MOUSEINPUT mouse;
    [FieldOffset(0)] public KEYBDINPUT keyboard;
  }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputData data; }
  [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO {
    public uint size, flags;
    public IntPtr active, focus, capture, menu, moveSize, caret;
    public RECT caretRect;
  }
  [StructLayout(LayoutKind.Sequential)] struct MSG {
    public IntPtr window;
    public uint message;
    public IntPtr wParam, lParam;
    public uint time;
    public POINT at;
    public uint reserved;
  }

  [DllImport("user32.dll")] static extern uint SendInput(uint count, INPUT[] input, int size);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT point);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int metric);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr data, int size, out int needed);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);

  static readonly int InputSize = Marshal.SizeOf(typeof(INPUT));
  static readonly int Integrity = IntegrityOf((uint)Process.GetCurrentProcess().Id);
  static readonly int[] MouseButtons = { 1, 2, 4, 5, 6 };
  static readonly Dictionary<string, ushort> Keys = new Dictionary<string, ushort> {
    { "ctrl", 0x11 }, { "alt", 0x12 }, { "shift", 0x10 }, { "win", 0x5B },
    { "space", 0x20 }, { "enter", 0x0D }, { "tab", 0x09 }, { "escape", 0x1B },
    { "backspace", 0x08 }, { "delete", 0x2E }, { "home", 0x24 }, { "end", 0x23 },
    { "left", 0x25 }, { "right", 0x27 }, { "up", 0x26 }, { "down", 0x28 },
    { "pageup", 0x21 }, { "pagedown", 0x22 }, { "playpause", 0xB3 },
    { "volumeup", 0xAF }, { "volumedown", 0xAE }, { "mute", 0xAD },
    { ",", 0xBC }, { ".", 0xBE }, { "/", 0xBF }, { "=", 0xBB }, { "-", 0xBD },
    { "[", 0xDB }, { "]", 0xDD }, { ";", 0xBA }, { "'", 0xDE }, { "`", 0xC0 }, { @"\", 0xDC }
  };
  static readonly HashSet<string> Browsers = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
    "chrome", "msedge", "brave", "browser", "firefox", "opera", "vivaldi"
  };
  static Task<AutomationElement> namedSearch;
  static AutomationElement namedControl;

  static void Pause(int ms, CancellationToken stop) {
    if (stop.WaitHandle.WaitOne(ms)) stop.ThrowIfCancellationRequested();
  }

  static bool CanInput(CancellationToken stop) {
    stop.ThrowIfCancellationRequested();
    return !Locked();
  }

  static uint Owner(IntPtr window) {
    uint pid;
    GetWindowThreadProcessId(window, out pid);
    return pid;
  }

  static int IntegrityOf(uint pid) {
    IntPtr process = OpenProcess(0x1000, false, pid);
    if (process == IntPtr.Zero) return -1;
    try {
      IntPtr token;
      if (!OpenProcessToken(process, 8, out token)) return -1;
      try {
        int needed;
        GetTokenInformation(token, 25, IntPtr.Zero, 0, out needed);
        if (needed <= 0) return -1;
        IntPtr data = Marshal.AllocHGlobal(needed);
        try {
          if (!GetTokenInformation(token, 25, data, needed, out needed)) return -1;
          IntPtr sid = Marshal.ReadIntPtr(data);
          uint last = (uint)(Marshal.ReadByte(GetSidSubAuthorityCount(sid)) - 1);
          return Marshal.ReadInt32(GetSidSubAuthority(sid, last));
        } finally { Marshal.FreeHGlobal(data); }
      } finally { CloseHandle(token); }
    } finally { CloseHandle(process); }
  }

  static bool CanSend(IntPtr window) {
    int level = IntegrityOf(Owner(window));
    return level >= 0 && level <= Integrity;
  }

  static IntPtr LiveFront(int ownPid) {
    IntPtr front = GetForegroundWindow();
    IntPtr desktop = GetShellWindow();
    if (front == IntPtr.Zero || front == desktop) return IntPtr.Zero;
    RECT frame;
    if (Owner(front) != (uint)ownPid) return Shown(front, out frame, false) ? front : IntPtr.Zero;
    foreach (var pair in Windows(ownPid))
      if (pair.Key != desktop && (GetWindowLong(pair.Key, GWL_EXSTYLE) & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) == 0 &&
          GetWindowTextLength(pair.Key) > 0) return pair.Key;
    return IntPtr.Zero;
  }

  static void FrontInfo(Dictionary<string, object> reply, int ownPid) {
    reply.Remove("window");
    IntPtr front = LiveFront(ownPid);
    RECT frame;
    reply["status"] = "none";
    if (front == IntPtr.Zero || !Shown(front, out frame, false)) return;
    uint pid = Owner(front);
    if (pid == 0 || pid == (uint)ownPid) return;
    reply["window"] = WindowInfo(front, pid, frame);
    reply["status"] = "ok";
  }

  static void OpenUrl(Dictionary<string, object> reply, string url, int ownPid, CancellationToken stop) {
    Uri uri;
    if (url.Length > 2048 || !Uri.TryCreate(url, UriKind.Absolute, out uri) ||
        (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) ||
        uri.Host.Length == 0 || uri.UserInfo.Length != 0) return;
    var before = new Dictionary<string, object>();
    FrontInfo(before, ownPid);
    string browser = null;
    var window = before.ContainsKey("window") ? (Dictionary<string, object>)before["window"] : null;
    if (window != null && Browsers.Contains((string)window["appId"])) browser = (string)window["path"];
    if (!CanInput(stop)) return;
    var address = uri.AbsoluteUri.Replace("\"", "%22").Replace("\\", "%5C");
    var start = string.IsNullOrEmpty(browser)
      ? new ProcessStartInfo(address) { UseShellExecute = true }
      : new ProcessStartInfo(browser, "\"" + address + "\"") { UseShellExecute = false };
    using (Process.Start(start)) {
      var timer = Stopwatch.StartNew();
      do {
        Pause(80, stop);
        if (!CanInput(stop)) return;
        FrontInfo(reply, ownPid);
        var after = reply.ContainsKey("window") ? (Dictionary<string, object>)reply["window"] : null;
        if (after != null && (window == null || !object.Equals(after["windowId"], window["windowId"]) ||
            !object.Equals(after["title"], window["title"]))) break;
      } while (timer.ElapsedMilliseconds < 640);
      reply["status"] = "ok";
    }
  }

  static void NamedControl(Dictionary<string, object> reply, string name, int ownPid, CancellationToken stop) {
    name = name.Trim();
    if (name.Length == 0 || name.Length > 160) return;
    IntPtr front = LiveFront(ownPid);
    if (front == IntPtr.Zero) { reply["status"] = "none"; return; }
    if (!CanSend(front)) { reply["status"] = "blocked"; return; }
    // A stalled accessibility provider must neither hold up input nor accumulate search threads.
    if (namedSearch != null && !namedSearch.IsCompleted) return;
    RECT frame;
    if (!Shown(front, out frame, false)) return;
    namedSearch = Task.Run(() => FindNamedControl(front, frame, name, stop));
    if (!namedSearch.Wait(950, stop) || LiveFront(ownPid) != front || !CanInput(stop)) return;
    namedControl = namedSearch.Result;
    if (namedControl == null) { reply["status"] = "none"; return; }
    var r = namedControl.Cached.BoundingRectangle;
    reply["frame"] = new Dictionary<string, object> { { "x", r.X }, { "y", r.Y }, { "width", r.Width }, { "height", r.Height } };
    reply["windowId"] = "w-" + front.ToInt64();
    reply["status"] = "ok";
  }

  // "Save (Ctrl+S)" is Save. "Save as" is not, and neither is "Don't save".
  static bool Same(string label, string name) {
    string rest = label.Substring(name.Length).TrimStart();
    return rest.Length == 0 || "([:.,\u2026".IndexOf(rest[0]) >= 0 ||
      rest.StartsWith("Ctrl", StringComparison.OrdinalIgnoreCase) || rest.StartsWith("Alt+", StringComparison.OrdinalIgnoreCase);
  }

  static readonly HashSet<IntPtr> readBefore = new HashSet<IntPtr>();

  // A browser builds the names of a page only once somebody asks for them, so the first look at
  // a window goes on for a moment before the name counts as missing.
  static AutomationElement FindNamedControl(IntPtr window, RECT frame, string name, CancellationToken stop) {
    var timer = Stopwatch.StartNew();
    bool first = readBefore.Add(window);
    while (true) {
      var found = LookForControl(window, frame, name, stop);
      if (found != null || !first || timer.ElapsedMilliseconds > 700) return found;
      Pause(100, stop);
    }
  }

  static AutomationElement LookForControl(IntPtr window, RECT frame, string name, CancellationToken stop) {
    var request = new CacheRequest();
    request.Add(AutomationElement.NameProperty);
    request.Add(AutomationElement.BoundingRectangleProperty);
    var visible = new AndCondition(
      Automation.ControlViewCondition,
      new PropertyCondition(AutomationElement.IsEnabledProperty, true),
      new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    AutomationElementCollection controls;
    using (request.Activate()) controls = AutomationElement.FromHandle(window).FindAll(TreeScope.Descendants, visible);
    AutomationElement exact = null, partial = null;
    int partialCount = 0;
    foreach (AutomationElement control in controls) {
      stop.ThrowIfCancellationRequested();
      string label = (control.Cached.Name ?? "").Trim();
      if (!label.StartsWith(name, StringComparison.OrdinalIgnoreCase)) continue;
      var r = control.Cached.BoundingRectangle;
      if (r.IsEmpty || r.Width <= 0 || r.Height <= 0 || double.IsInfinity(r.Width) || double.IsInfinity(r.Height) ||
          !Contains(frame, (int)(r.X + r.Width / 2), (int)(r.Y + r.Height / 2))) continue;
      if (string.Equals(label, name, StringComparison.OrdinalIgnoreCase)) {
        if (exact != null) return null;
        exact = control;
      } else if (Same(label, name)) {
        partialCount++;
        partial = control;
      }
    }
    return exact ?? (partialCount == 1 ? partial : null);
  }

  // A page can move while the pointer glides: the control has to be where it was found.
  static bool StillAt(AutomationElement control, POINT at, CancellationToken stop) {
    if (control == null) return false;
    var look = Task.Run(() => {
      try {
        var now = control.Current;
        return !now.IsOffscreen && now.IsEnabled && now.Name == control.Cached.Name && now.BoundingRectangle.Contains(at.X, at.Y);
      } catch (Exception) { return false; }
    });
    return look.Wait(400, stop) && look.Result;
  }

  static bool Pressed(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }
  static bool MouseHeld() { return Array.Exists(MouseButtons, Pressed); }

  static IntPtr MouseTarget(POINT point) {
    IntPtr target = GetAncestor(WindowFromPoint(point), 2);
    if (target != IntPtr.Zero && !ClickThrough(target)) return target;
    foreach (var pair in Windows(0))
      if (Contains(pair.Value, point.X, point.Y) && !ClickThrough(pair.Key)) return pair.Key;
    return IntPtr.Zero;
  }

  static INPUT MouseEvent(uint flags, int data = 0, POINT at = default(POINT)) {
    return new INPUT { data = new InputData { mouse = new MOUSEINPUT { flags = flags, data = data, x = at.X, y = at.Y } } };
  }

  // Absolute mouse input uses the entire virtual desktop, including monitors left of the primary.
  static INPUT Move(POINT at) {
    int left = GetSystemMetrics(76), top = GetSystemMetrics(77);
    int width = GetSystemMetrics(78), height = GetSystemMetrics(79);
    var normalized = new POINT(
      (int)(((long)(at.X - left) * 65536 + 32768) / width),
      (int)(((long)(at.Y - top) * 65536 + 32768) / height));
    return MouseEvent(0xE001, 0, normalized);
  }

  static bool Send(INPUT[] sequence) {
    return SendInput((uint)sequence.Length, sequence, InputSize) == (uint)sequence.Length;
  }

  static void Mouse(Dictionary<string, object> reply, Dictionary<string, object> request, string op, int ownPid, CancellationToken stop) {
    var at = new POINT(Convert.ToInt32(request["x"]), Convert.ToInt32(request["y"]));
    var timer = Stopwatch.StartNew();
    while (MouseHeld() && timer.ElapsedMilliseconds < 5000) Pause(25, stop);
    if (MouseHeld() || !CanInput(stop)) return;
    IntPtr target = MouseTarget(at);
    if (target == IntPtr.Zero || Owner(target) == (uint)ownPid) return;
    object expected;
    if (request.TryGetValue("windowId", out expected) && expected != null && !object.Equals(expected, "w-" + target.ToInt64())) {
      reply["status"] = "none";
      return;
    }
    if (expected != null && !StillAt(namedControl, at, stop)) { reply["status"] = "none"; return; }
    if (!CanSend(target)) { reply["status"] = "blocked"; return; }
    POINT home;
    if (!GetCursorPos(out home) || !SetCursorPos(at.X, at.Y)) return;
    POINT last = at, hand = new POINT();
    try {
      Pause(op == "wheel" ? 100 : 15, stop);
      if (MouseHeld() || !CanInput(stop) || MouseTarget(at) != target) return;
      var events = new List<INPUT> { Move(at) };
      POINT end = at;
      uint up = 0;
      if (op == "wheel") {
        int notches = Convert.ToInt32(request["notches"]);
        if (notches < -60 || notches > 60) return;
        if (notches != 0) events.Add(MouseEvent(0x0800, -120 * notches));
      } else if (op == "drag") {
        end = new POINT(Convert.ToInt32(request["toX"]), Convert.ToInt32(request["toY"]));
        IntPtr destination = MouseTarget(end);
        if (destination == IntPtr.Zero || Owner(destination) == (uint)ownPid) return;
        if (!CanSend(destination)) { reply["status"] = "blocked"; return; }
        events.Add(MouseEvent(2));
        events.Add(Move(new POINT(at.X + (end.X - at.X) / 2, at.Y + (end.Y - at.Y) / 2)));
        events.Add(Move(end));
        up = 4;
        events.Add(MouseEvent(up));
      } else {
        var button = Convert.ToString(request["button"]);
        int count = Convert.ToInt32(request["count"]);
        if ((button != "left" && button != "right") || count < 1 || count > 2) return;
        up = button == "right" ? 16u : 4u;
        for (int i = 0; i < count; i++) {
          events.Add(MouseEvent(up / 2));
          events.Add(MouseEvent(up));
        }
      }
      if (GetCursorPos(out hand)) { hand.X -= at.X; hand.Y -= at.Y; }
      if (!CanInput(stop) || MouseHeld()) { hand = new POINT(); return; }
      if (!Send(events.ToArray())) {
        if (up != 0) Send(new[] { MouseEvent(up) });
        hand = new POINT();
        reply["status"] = "blocked";
        return;
      }
      last = end;
      reply["status"] = "ok";
      Pause(30, stop);
    } finally {
      POINT now;
      if (!Locked() && GetCursorPos(out now)) SetCursorPos(home.X + now.X - last.X + hand.X, home.Y + now.Y - last.Y + hand.Y);
    }
  }

  static INPUT KeyEvent(ushort value, bool up, bool unicode = false) {
    uint flags = up ? 2u : 0;
    if (unicode) flags |= 4;
    else if ((value >= 0x21 && value <= 0x28) || value == 0x2E || value == 0x5B || value >= 0xAD && value <= 0xB3) flags |= 1;
    return new INPUT { type = 1, data = new InputData { keyboard = new KEYBDINPUT {
      key = unicode ? (ushort)0 : value, scan = unicode ? value : (ushort)0, flags = flags
    } } };
  }

  static bool Chord(string keys, out List<ushort> chord) {
    chord = new List<ushort>();
    string[] parts = keys.Split('+');
    if (parts.Length > 4) return false;
    for (int i = 0; i < parts.Length; i++) {
      string part = parts[i];
      bool modifier = part == "ctrl" || part == "alt" || part == "shift" || part == "win";
      if (i < parts.Length - 1 ? !modifier : modifier && part != "win") return false;
      ushort value;
      int fn;
      if (Keys.TryGetValue(part, out value)) { }
      else if (part.Length == 1 && (part[0] >= 'a' && part[0] <= 'z' || part[0] >= '0' && part[0] <= '9'))
        value = char.ToUpperInvariant(part[0]);
      else if (part.StartsWith("f", StringComparison.Ordinal) && int.TryParse(part.Substring(1), out fn) && fn >= 1 && fn <= 12)
        value = (ushort)(0x6F + fn);
      else return false;
      if (!chord.Contains(value)) chord.Add(value);
    }
    return true;
  }

  static bool SendKeys(List<ushort> values, bool unicode = false) {
    var events = new List<INPUT>();
    var release = new List<INPUT>();
    foreach (ushort value in values) {
      events.Add(KeyEvent(value, false, unicode));
      var up = KeyEvent(value, true, unicode);
      if (unicode) events.Add(up);
      else release.Insert(0, up);
    }
    events.AddRange(release);
    uint count = SendInput((uint)events.Count, events.ToArray(), InputSize);
    if (count == (uint)events.Count) return true;
    // A short write may have inserted downs whose corresponding ups were lost.
    if (unicode && (count & 1) != 0) Send(new[] { events[(int)count] });
    int pressed = Math.Min((int)count, values.Count);
    if (!unicode && pressed > 0) Send(release.GetRange(release.Count - pressed, pressed).ToArray());
    return false;
  }

  static bool PasswordFocused(IntPtr front) {
    uint pid;
    uint thread = GetWindowThreadProcessId(front, out pid);
    var info = new GUITHREADINFO { size = (uint)Marshal.SizeOf(typeof(GUITHREADINFO)) };
    if (GetGUIThreadInfo(thread, ref info) && info.focus != IntPtr.Zero) {
      var name = new StringBuilder(64);
      GetClassName(info.focus, name, name.Capacity);
      if (name.ToString().IndexOf("Edit", StringComparison.OrdinalIgnoreCase) >= 0 &&
          (GetWindowLong(info.focus, -16) & 0x20) != 0) return true;
    }
    var focus = AutomationElement.FocusedElement;
    if (focus == null) throw new InvalidOperationException();
    return focus.Current.IsPassword;
  }

  // A plain character, or a paste.
  static bool EntersText(List<ushort> chord) {
    ushort key = chord[chord.Count - 1];
    bool ctrl = chord.Contains(0x11), alt = chord.Contains(0x12), win = chord.Contains(0x5B);
    if (ctrl && key == 0x56 || chord.Contains(0x10) && key == 0x2D) return true;
    return !ctrl && !alt && !win && (key >= 0x30 && key <= 0x5A || key >= 0xBA && key <= 0xDE);
  }

  static void Keyboard(Dictionary<string, object> reply, Dictionary<string, object> request, string op, int ownPid, CancellationToken stop) {
    IntPtr front = LiveFront(ownPid);
    if (front == IntPtr.Zero) { reply["status"] = "none"; return; }
    if (!CanSend(front)) { reply["status"] = "blocked"; return; }
    if (GetForegroundWindow() != front) {
      if (Owner(GetForegroundWindow()) != (uint)ownPid || !CanInput(stop)) return;
      Activate(reply, front);
      for (int i = 0; i < 10 && GetForegroundWindow() != front; i++) Pause(15, stop);
    }
    reply["status"] = "error";
    if (GetForegroundWindow() != front || !CanInput(stop)) return;
    if (op == "keys") {
      List<ushort> chord;
      if (!Chord(Convert.ToString(request["keys"]), out chord) || chord.Exists(key => Pressed(key))) return;
      if (EntersText(chord) && PasswordFocused(front)) { reply["status"] = "password"; return; }
      reply["status"] = SendKeys(chord) ? "ok" : "blocked";
      return;
    }
    string text = Convert.ToString(request["text"]);
    if (text.Length == 0 || text.Length > 2000) return;
    for (int i = 0; i < text.Length; i++) {
      if (GetForegroundWindow() != front || !CanInput(stop)) return;
      // Asking an app what has the focus is slow, and the focus rarely moves between two letters.
      if (i % 12 == 0 && PasswordFocused(front)) { reply["status"] = "password"; return; }
      char c = text[i];
      bool newline = c == '\r' || c == '\n';
      var values = new List<ushort> { newline ? (ushort)0x0D : c };
      if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
      else if (char.IsHighSurrogate(c) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1])) values.Add(text[++i]);
      if (!SendKeys(values, !newline)) { reply["status"] = "blocked"; return; }
      // Notepad can lose Unicode packet input when it is sent in one burst.
      if (i + 1 < text.Length) Pause(15, stop);
    }
    reply["status"] = "ok";
  }

  public static void Run(int ownPid) {
    var queue = new BlockingCollection<Action>();
    var pending = new Dictionary<int, CancellationTokenSource>();
    var worker = new Thread(() => {
      foreach (var work in queue.GetConsumingEnumerable()) work();
    });
    worker.SetApartmentState(ApartmentState.STA);
    worker.Start();
    var reader = new JavaScriptSerializer();
    string line;
    while ((line = Console.ReadLine()) != null) {
      if (line.Length > 16384) continue;
      Dictionary<string, object> request;
      try { request = reader.DeserializeObject(line) as Dictionary<string, object>; }
      catch (ArgumentException) { continue; }
      if (request == null) continue;
      object cancellation, id;
      if (request.TryGetValue("cancel", out cancellation) && cancellation is int) {
        lock (pending) {
          CancellationTokenSource running;
          if (pending.TryGetValue((int)cancellation, out running)) running.Cancel();
        }
      } else if (request.TryGetValue("id", out id) && id is int && request.ContainsKey("op")) {
        int key = (int)id;
        var stop = new CancellationTokenSource();
        lock (pending) pending.Add(key, stop);
        queue.Add(() => {
          try {
            Console.WriteLine(Handle(request, ownPid, stop.Token));
            Console.Out.Flush();
          } finally {
            lock (pending) pending.Remove(key);
            stop.Dispose();
          }
        });
      }
    }
    lock (pending) foreach (var stop in pending.Values) stop.Cancel();
    queue.CompleteAdding();
    worker.Join();
  }
}
'@

[RakazoPoint]::Run($OwnPid)
