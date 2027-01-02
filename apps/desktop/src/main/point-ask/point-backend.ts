import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type {
  HostScreenScope,
  LiveDriveError,
  ScreenDestination,
} from "@rakazo/adapters/host-screen";
import { deadlineSignal, isPrivateSurface, sliceWellFormed, withAbort } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { app, screen } from "electron";
import { t } from "../i18n.js";
import type { LinuxDesktop, LinuxWindow } from "./linux.js";
import {
  hyprctl,
  hyprlandWindows,
  linuxDesktop,
  rect,
  SWAY_TREE,
  swaymsg,
  swayWindows,
  topmostAt,
  x11Stack,
} from "./linux.js";
import { fromLayoutRect, toLayout } from "./linux-placer.js";
import type { Point, PointDisplay, Rect } from "./point-geometry.js";
import { clipTo, displayAt, surfaceOrigin } from "./point-geometry.js";
import type { RawElement, RawHit } from "./point-target.js";

export type CoveredWindow = {
  windowId?: string;
  pid: number;
  appId: string;
  app: string;
  title: string;
  frame: Rect;
  protected?: boolean;
};

export type PointBackend = {
  available?: boolean;
  live?: LiveBackend;
  switchApp?(
    name: ScreenDestination,
    signal: AbortSignal,
    botName?: string,
    foreground?: boolean,
  ): Promise<{ pid: number; appId: string; name: string; windowId?: string } | undefined>;
  application?: HostScreenScope["application"];
  fill?: HostScreenScope["fill"];
  hit(point: Point, signal: AbortSignal): Promise<RawHit>;
  focusedApp?(signal: AbortSignal): Promise<RawHit>;
  windowsIn(rect: Rect, signal: AbortSignal): Promise<CoveredWindow[] | null>;
  highlight?(
    pid: number,
    label: string,
    signal: AbortSignal,
    window: string,
    windowId?: string,
  ): Promise<Rect | undefined>;
  haptic?(): void;
  remember?(): Promise<void>;
  /** True until a slow helper can answer; reads made meanwhile wait for it. */
  starting?(): boolean;
  restore?(): Promise<void>;
  warm?(): void;
  stop(): void;
};

export type ScreenScale = {
  toDevice(point: Point): Point;
  toDeviceRect(rect: Rect): Rect;
  fromDeviceRect(rect: Rect, at?: Point): Rect;
};

type LiveReply<T = undefined> = { value: T; error?: never } | { error: LiveDriveError };

export type LiveBackend = {
  platform: "darwin" | "win32";
  scale: ScreenScale;
  click(
    point: Point,
    button: "left" | "right",
    count: 1 | 2,
    signal: AbortSignal,
    windowId?: string,
  ): Promise<LiveReply>;
  drag(from: Point, to: Point, signal: AbortSignal): Promise<LiveReply>;
  wheel(point: Point, notches: number, signal: AbortSignal): Promise<LiveReply>;
  keys(keys: string, signal: AbortSignal): Promise<LiveReply>;
  text(text: string, signal: AbortSignal): Promise<LiveReply>;
  openUrl(url: string, signal: AbortSignal): Promise<LiveReply>;
  front(signal: AbortSignal): Promise<CoveredWindow | undefined>;
  named(name: string, signal: AbortSignal): Promise<LiveReply<{ frame: Rect; windowId: string }>>;
};

const STATUSES = new Set([
  "ok",
  "none",
  "own",
  "denied",
  "ambiguous",
  "locked",
  "unsupported",
  "error",
]);

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function readRect(value: unknown): Rect | undefined {
  if (!value || typeof value !== "object") return;
  const { x, y, width, height } = value as Record<string, unknown>;
  return rect(x, y, width, height) ?? undefined;
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value ? sliceWellFormed(value, max) : undefined;
}

function readElement(element: Record<string, unknown>, place: (rect: Rect) => Rect): RawElement {
  const elementFrame = readRect(element.frame);
  return {
    role: text(element.role, 64) ?? "unknown",
    name: text(element.name, 4000),
    value: text(element.value, 4000),
    description: text(element.description, 4000),
    frame: elementFrame ? place(elementFrame) : undefined,
    protected: element.protected === true,
  };
}

function readHelperHit(reply: Record<string, unknown>, place: (rect: Rect) => Rect): RawHit {
  const status =
    typeof reply.status === "string" && STATUSES.has(reply.status) ? reply.status : "error";
  if (status !== "ok" && status !== "error") return { status: status as RawHit["status"] };
  const window = reply.window as Record<string, unknown> | undefined;
  const frame = readRect(window?.frame);
  if (!window || !frame || !finite(window.pid) || !Number.isInteger(window.pid) || window.pid <= 0)
    return { status: "error" };
  const chain: RawElement[] = [];
  const elements = status === "ok" ? reply.chain : [];
  if (!Array.isArray(elements) || elements.length > 8) return { status: "error" };
  for (const element of elements) {
    if (!element || typeof element !== "object") return { status: "error" };
    chain.push(readElement(element, place));
  }
  return {
    status: "ok",
    window: {
      pid: window.pid,
      windowId: text(window.windowId, 32),
      appId: text(window.appId, 256) ?? "",
      app: text(window.app, 256) ?? "",
      path: text(window.path, 4096),
      title: text(window.title, 4096) ?? "",
      frame: place(frame),
    },
    chain,
    pageTitle: text(reply.pageTitle, 200),
    pageUrl:
      typeof reply.pageUrl === "string" && reply.pageUrl.length <= 2048 ? reply.pageUrl : undefined,
  };
}

function readWindows(reply: Record<string, unknown>): CoveredWindow[] | null {
  if (reply.status !== "ok" || !Array.isArray(reply.windows)) return null;
  if (reply.windows.length > 512) return null;
  const windows: CoveredWindow[] = [];
  for (const item of reply.windows) {
    const frame = readRect(item?.frame);
    if (
      !frame ||
      !Number.isInteger(item.pid) ||
      item.pid <= 0 ||
      !item.appId ||
      typeof item.appId !== "string"
    )
      return null;
    windows.push({
      frame,
      pid: item.pid,
      windowId: text(item.windowId, 32),
      appId: item.appId,
      app: text(item.app, 256) ?? "",
      title: text(item.title, 4096) ?? "",
      ...(item.protected === true ? { protected: true } : {}),
    });
  }
  return windows;
}

function readLiveReply(reply: Record<string, unknown>): LiveReply {
  switch (reply.status) {
    case "ok":
      return { value: undefined };
    case "none":
      return { error: "not_found" };
    case "password":
    case "blocked":
      return { error: reply.status };
    default:
      return { error: "failed" };
  }
}

function liveBackend(helper: LineHelper, deviceScale: ScreenScale | null): LiveBackend {
  // Both AX and CGEvent use global screen points, including on Retina displays.
  const scale = deviceScale ?? scaled(1);
  const input = async (message: Record<string, unknown>, signal: AbortSignal) =>
    readLiveReply(await helper.request(message, signal));
  return {
    platform: deviceScale ? "win32" : "darwin",
    scale,
    click: (point, button, count, signal, windowId) =>
      input({ op: "click", ...point, button, count, windowId }, signal),
    drag: (from, to, signal) => input({ op: "drag", ...from, toX: to.x, toY: to.y }, signal),
    wheel: (point, notches, signal) => input({ op: "wheel", ...point, notches }, signal),
    keys: (keys, signal) => input({ op: "keys", keys }, signal),
    text: (text, signal) => input({ op: "text", text }, signal),
    openUrl: (url, signal) => input({ op: "openUrl", url }, signal),
    async front(signal) {
      const reply = await helper.request({ op: "frontInfo" }, signal);
      const window = readWindows({ status: reply.status, windows: [reply.window] })?.[0];
      if (window) return { ...window, frame: scale.fromDeviceRect(window.frame) };
    },
    async named(name, signal) {
      const reply = await helper.request({ op: "named", name }, signal);
      const status = readLiveReply(reply);
      if (status.error) return status;
      const frame = readRect(reply.frame);
      const windowId = text(reply.windowId, 32);
      return frame && windowId ? { value: { frame, windowId } } : { error: "failed" };
    },
  };
}

export function helperBackend(helper: LineHelper, scale: ScreenScale | null): PointBackend {
  const toDevice = (point: Point) => (scale ? scale.toDevice(point) : point);
  const place = (rect: Rect) => (scale ? scale.fromDeviceRect(rect) : rect);
  const backend: PointBackend = {
    live: scale ? liveBackend(helper, scale) : undefined,
    async switchApp(name, signal, botName, foreground) {
      const reply = await helper.request(
        typeof name === "string"
          ? { op: "switchApp", name, bot: botName, ...(foreground ? { foreground } : {}) }
          : { op: "openMaps", route: name.route },
        signal,
      );
      if (
        reply.status !== "ok" ||
        !finite(reply.pid) ||
        !Number.isSafeInteger(reply.pid) ||
        reply.pid <= 0 ||
        typeof reply.appId !== "string" ||
        !reply.appId ||
        typeof reply.app !== "string" ||
        !reply.app ||
        isPrivateSurface({ appId: reply.appId, title: "" })
      )
        return;
      return {
        pid: reply.pid,
        appId: reply.appId,
        name: reply.app,
        windowId: text(reply.windowId, 32),
      };
    },
    async highlight(pid, label, signal, window, windowId) {
      const reply = await helper.request({ op: "highlight", pid, label, window, windowId }, signal);
      const frame = reply.status === "ok" && readRect(reply.frame);
      return frame ? place(frame) : undefined;
    },
    async hit(point, signal) {
      const device = toDevice(point);
      const reply = await helper.request(
        { op: "hit", x: Math.round(device.x), y: Math.round(device.y) },
        signal,
      );
      return readHelperHit(reply, place);
    },
    async windowsIn(rect, signal) {
      const device = scale ? scale.toDeviceRect(rect) : rect;
      return readWindows(await helper.request({ op: "windows", ...device }, signal));
    },
    ...(scale
      ? {}
      : {
          async fill(
            pid: number,
            window: number,
            label: string,
            value: string,
            signal: AbortSignal,
          ) {
            const reply = await helper.request({ op: "fill", pid, window, label, value }, signal);
            return reply.status === "ok";
          },
          async focusedApp(signal: AbortSignal) {
            return readHelperHit(await helper.request({ op: "focusedApp" }, signal), place);
          },
          async application(pid: number, signal: AbortSignal) {
            const reply = await helper.request({ op: "application", pid }, signal);
            if (
              reply.status !== "ok" ||
              reply.pid !== pid ||
              typeof reply.appId !== "string" ||
              !reply.appId ||
              typeof reply.app !== "string" ||
              !reply.app
            )
              return;
            return { appId: reply.appId, name: reply.app };
          },
          haptic() {
            void bestEffort("point.haptic", helper.request({ op: "haptic" }, deadlineSignal(500)));
          },
        }),
    async remember() {
      // Windows compiles the helper before it can answer. The picker opens without waiting for a
      // slow start, and its first read waits instead.
      const front = await bestEffort(
        "point.front",
        helper.request({ op: "front" }, deadlineSignal(scale ? 2_000 : 800)),
      );
      if (!scale)
        backend.live =
          front?.status === "ok" && front.drive === true ? liveBackend(helper, null) : undefined;
    },
    ...(scale ? { starting: () => helper.starting() } : {}),
    async restore() {
      await bestEffort("point.restore", helper.request({ op: "restore" }, deadlineSignal(500)));
    },
    warm() {
      void bestEffort("point.warm", helper.request({ op: "ready" }, deadlineSignal(10_000)));
    },
    stop: () => helper.stop(),
  };
  return backend;
}

export function scaled(factor: number): ScreenScale {
  const by = (rect: Rect, k: number) => ({
    x: rect.x * k,
    y: rect.y * k,
    width: rect.width * k,
    height: rect.height * k,
  });
  return {
    toDevice: (point) => ({ x: point.x * factor, y: point.y * factor }),
    toDeviceRect: (rect) => by(rect, factor),
    fromDeviceRect: (rect) => by(rect, 1 / factor),
  };
}

export function layoutScale(displays: readonly PointDisplay[], monitors: unknown): ScreenScale {
  const toDeviceRect = (rect: Rect) => {
    const display = displayAt(displays, {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    });
    return display ? toLayout(rect, display.bounds, monitors) : rect;
  };
  return {
    toDevice: (point) => {
      const { x, y } = toDeviceRect({ ...point, width: 0, height: 0 });
      return { x, y };
    },
    toDeviceRect,
    fromDeviceRect: (rect, at) => fromLayoutRect(rect, displays, monitors, at) ?? rect,
  };
}

type LinuxStack = (
  point: Point | null,
  signal: AbortSignal,
) => Promise<{ list: LinuxWindow[]; space: ScreenScale } | null>;

function linuxStack(desktop: LinuxDesktop): LinuxStack {
  return async (point, signal) => {
    if (desktop === "hyprland") {
      const [clients, monitors] = await Promise.all(
        ["j/clients", "j/monitors"].map(async (what) => JSON.parse(await hyprctl(what, signal))),
      );
      return {
        list: hyprlandWindows(clients, monitors),
        space: layoutScale(screen.getAllDisplays(), monitors),
      };
    }
    if (desktop === "sway")
      return {
        list: swayWindows(await swaymsg(SWAY_TREE, "", signal)),
        space: scaled(1),
      };
    if (desktop !== "x11") return null;
    const space = scaled(screen.getPrimaryDisplay().scaleFactor);
    const list = await x11Stack(point && space.toDevice(point), signal);
    return list && { list, space };
  };
}

export function linuxBackend(deps: {
  wayland: boolean;
  atspi: LineHelper;
  ownPids: ReadonlySet<number>;
  stack: LinuxStack;
  screen: {
    getDisplayNearestPoint(point: Point): { scaleFactor: number };
    getDisplayMatching(rect: Rect): { scaleFactor: number };
  };
}): PointBackend {
  const { wayland, stack: windows } = deps;

  const apps = new Map<string, Promise<{ name?: string; icon?: string }>>();
  function appOf(appId: string) {
    let known = apps.get(appId);
    if (!known) {
      known = deps.atspi.request({ op: "app", appId }, deadlineSignal(1_000)).then(
        (reply) => {
          const name = text(reply.name, 120);
          if (!name) apps.delete(appId);
          return { name, icon: text(reply.icon, 4096) };
        },
        () => {
          apps.delete(appId);
          return {};
        },
      );
      apps.set(appId, known);
    }
    return known;
  }

  async function surfaceOf(window: LinuxWindow, signal: AbortSignal) {
    const target = { pid: window.pid, title: window.title.slice(0, 1024), wayland };
    const request = (message: Record<string, unknown>) =>
      deps.atspi.request({ ...target, ...message }, signal).catch((): Record<string, unknown> => {
        signal.throwIfAborted();
        return { status: "error" };
      });
    const box = wayland ? await request({ op: "window" }) : null;
    const origin = wayland
      ? surfaceOrigin(window.frame, (box?.status === "ok" && readRect(box.frame)) || null)
      : { x: 0, y: 0 };
    const ask = (op: string, at: Point, more: Record<string, unknown>) =>
      request({ op, ...more, x: Math.round(at.x - origin.x), y: Math.round(at.y - origin.y) });
    return { wayland, origin, ask };
  }

  return {
    async hit(point, signal) {
      const found = await windows(point, signal);
      if (!found) return { status: "unsupported" };
      const { list, space } = found;
      const device = space.toDevice(point);
      const top = topmostAt(list, device, deps.ownPids);
      if (!top) return { status: "none" };
      if (top.ambiguous) return { status: "ambiguous" };
      const { window } = top;
      const known = await appOf(window.appId);
      const surface = {
        pid: window.pid,
        appId: window.appId,
        app: known.name ?? window.appId,
        title: window.title,
        frame: space.fromDeviceRect(window.frame, device),
      };
      if (isPrivateSurface(window)) return { status: "ok", window: surface };
      const { wayland, origin, ask } = await surfaceOf(window, signal);
      const reply = await ask("hit", device, {
        scale: deps.screen.getDisplayNearestPoint(point).scaleFactor,
      });
      const readable = reply.status === "ok" && reply.relative === wayland;
      const frame = { ...window.frame, x: window.frame.x - origin.x, y: window.frame.y - origin.y };
      return readHelperHit(
        {
          ...(readable ? reply : { status: "error" }),
          window: { ...surface, frame, path: known.icon ?? `/proc/${window.pid}/exe` },
        },
        (rect) =>
          space.fromDeviceRect({ ...rect, x: rect.x + origin.x, y: rect.y + origin.y }, device),
      );
    },
    async windowsIn(rect, signal) {
      const found = await windows(null, signal);
      if (!found) return null;
      const device = found.space.toDeviceRect(rect);
      const scale = deps.screen.getDisplayMatching(rect).scaleFactor;
      const { width, height } = device;
      const covered: CoveredWindow[] = [];
      for (const window of found.list) {
        if (deps.ownPids.has(window.pid) || !clipTo(window.frame, device)) continue;
        const { pid, appId, title, frame } = window;
        const app = (await appOf(appId)).name ?? appId;
        const guard = isPrivateSurface(window)
          ? null
          : await (await surfaceOf(window, signal)).ask("guard", device, { scale, width, height });
        covered.push({
          pid,
          appId,
          app,
          title,
          frame,
          ...(guard?.status === "ok" && guard.protected === false ? {} : { protected: true }),
        });
      }
      return covered;
    },
    warm() {
      void bestEffort("point.warm", deps.atspi.request({ op: "ready" }, deadlineSignal(5_000)));
    },
    stop: () => deps.atspi.stop(),
  };
}

const MAX_REPLY = 256 * 1024;
const STUCK_MS = 400;
/** Windows compiles its helper on every start, which can take a busy computer this long. */
export const WINDOWS_START_MS = 45_000;
const WRITES = new Set([
  "fill",
  "control",
  "switchApp",
  "openMaps",
  "click",
  "drag",
  "wheel",
  "keys",
  "text",
  "openUrl",
]);

type Pending = {
  resolve: (reply: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
};

export function createLineHelper(
  start: () => ChildProcessWithoutNullStreams,
  startMsOrOnStop: number | (() => void) = 0,
  cooperativeStop = false,
) {
  const startMs = typeof startMsOrOnStop === "number" ? startMsOrOnStop : 0;
  const onStop = typeof startMsOrOnStop === "function" ? startMsOrOnStop : undefined;
  let child: ChildProcessWithoutNullStreams | null = null;
  let nextId = 1;
  /** When a helper that has not answered yet counts as stuck; null once it has. */
  let startsBy: number | null = null;
  const pending = new Map<number, Pending>();

  function stop() {
    const running = child;
    child = null;
    for (const request of pending.values()) {
      request.cleanup();
      request.reject(new Error("stopped"));
    }
    pending.clear();
    if (running) onStop?.();
    if (running && running.exitCode === null && !running.killed) running.kill();
  }

  function deliver(line: string) {
    let reply: unknown;
    try {
      reply = JSON.parse(line);
    } catch {
      return;
    }
    if (!reply || typeof reply !== "object" || !("id" in reply) || typeof reply.id !== "number")
      return;
    startsBy = null;
    // Request ids start at one. Zero is the control helper's takeover signal.
    if (reply.id === 0 && onStop) return stop();
    const request = pending.get(reply.id);
    if (!request) return;
    pending.delete(reply.id);
    request.cleanup();
    request.resolve(reply);
  }

  function ensure() {
    if (child && child.exitCode === null && !child.killed) return child;
    if (child) stop();
    const started = start();
    child = started;
    startsBy = Date.now() + startMs;
    const ended = () => {
      if (child === started) stop();
    };
    started.on("error", ended);
    started.on("exit", ended);
    started.stdout.on("error", ended);
    started.stderr.on("error", ended);
    started.stdin.on("error", ended);
    started.stderr.resume();
    let buffer = "";
    started.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (child !== started) return;
      buffer += chunk;
      let at = buffer.indexOf("\n");
      while (at >= 0) {
        if (at > MAX_REPLY) return stop();
        deliver(buffer.slice(0, at));
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf("\n");
      }
      if (buffer.length > MAX_REPLY) stop();
    });
    return started;
  }
  return {
    /** Whether the helper still has to give its first answer. */
    starting: () => child === null || startsBy !== null,
    request(message: Record<string, unknown>, signal: AbortSignal) {
      return new Promise<Record<string, unknown>>((resolve, reject) => {
        if (signal.aborted) return reject(new Error("aborted"));
        const process = ensure();
        const id = nextId++;
        const line = JSON.stringify({ ...message, id });
        const onAbort = () => {
          const request = pending.get(id);
          if (!request) return;
          // Dropping a late reply is enough for reads. A queued write must
          // not run after Stop or a switch to another app.
          if (typeof message.op === "string" && WRITES.has(message.op)) {
            if (!cooperativeStop) return stop();
            const stuck = setTimeout(stop, Math.max(STUCK_MS, (startsBy ?? 0) - Date.now()));
            const cleanup = request.cleanup;
            request.cleanup = () => {
              clearTimeout(stuck);
              cleanup();
            };
            process.stdin.write(`${JSON.stringify({ cancel: id })}\n`);
            return;
          }
          reject(new Error("aborted"));
          const stuck = setTimeout(
            () => {
              if (pending.has(id)) stop();
            },
            Math.max(STUCK_MS, (startsBy ?? 0) - Date.now()),
          );
          const settle = () => clearTimeout(stuck);
          pending.set(id, { resolve: settle, reject: settle, cleanup() {} });
        };
        signal.addEventListener("abort", onAbort, { once: true });
        pending.set(id, {
          resolve,
          reject,
          cleanup: () => signal.removeEventListener("abort", onAbort),
        });
        process.stdin.write(`${line}\n`);
      });
    },
    stop,
  };
}
export type LineHelper = ReturnType<typeof createLineHelper>;

export function windowsLineHelper(start: () => ChildProcessWithoutNullStreams): LineHelper {
  const helper = createLineHelper(start, WINDOWS_START_MS, true);
  let previous = Promise.resolve();
  let stopped = new AbortController();
  return {
    starting: helper.starting,
    request(message, signal) {
      const active = AbortSignal.any([signal, stopped.signal]);
      // Keep unsent commands in this process so Stop can discard them even when PowerShell
      // is still starting. Wait for an in-flight command to finish cleaning up before the next.
      const pending = previous.then(() => {
        active.throwIfAborted();
        return helper.request(message, active);
      });
      previous = pending.then(
        () => undefined,
        () => undefined,
      );
      return withAbort(pending, active);
    },
    stop() {
      stopped.abort();
      stopped = new AbortController();
      helper.stop();
    },
  };
}

function pointHelperPath(file: string): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "point", file)
    : file === "vnbot-point"
      ? path.join(app.getAppPath(), "build", "point", file)
      : path.join(app.getAppPath(), "native", "point", file);
}

export function macControlHelper(
  pid: number,
  windowId: number,
): LineHelper & { lifetime: AbortSignal } {
  const lifetime = new AbortController();
  const helper = createLineHelper(
    () => quiet(pointHelperPath("vnbot-point"), ["--control", String(pid), String(windowId)]),
    () => lifetime.abort(),
  );
  return { ...helper, lifetime: lifetime.signal };
}

export async function* liveWindowFrames(pid: number, windowId: number, signal: AbortSignal) {
  const file = pointHelperPath("vnbot-point");
  if (signal.aborted || !existsSync(file)) return;
  const helper = quiet(file, ["--live-window", String(pid), String(windowId)]);
  const lines = createInterface({ input: helper.stdout });
  helper.once("error", () => lines.close());
  helper.stderr.resume();
  const stop = () => helper.kill();
  signal.addEventListener("abort", stop, { once: true });
  try {
    for await (const frame of lines) {
      if (signal.aborted) return;
      let parsed: { jpeg: unknown; text: unknown; recognized: unknown };
      try {
        parsed = JSON.parse(frame);
      } catch {
        // A stopped capture can leave a partial line containing private text.
        return;
      }
      const { jpeg, text, recognized } = parsed;
      if (typeof jpeg !== "string" || typeof text !== "string" || typeof recognized !== "string")
        return;
      yield { jpeg, text, recognized };
    }
  } finally {
    signal.removeEventListener("abort", stop);
    lines.close();
    stop();
  }
}

function quiet(file: string, args: string[]) {
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "LOCALAPPDATA",
    "HOME",
    "PATH",
    "LANG",
    "LC_ALL",
    "DISPLAY",
    "XAUTHORITY",
    "WAYLAND_DISPLAY",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "AT_SPI_BUS_ADDRESS",
  ])
    if (process.env[key]) env[key] = process.env[key];
  if (process.platform === "win32" && process.env.PSModulePath)
    env.PSModulePath = process.env.PSModulePath;
  if (process.platform === "darwin") {
    env.VNBOT_CONTROL_TITLE = t("Allow VNBot to control this app briefly?");
    env.VNBOT_CONTROL_LATER = t("Later");
    env.VNBOT_CONTROL_ALLOW = t("Allow");
    env.VNBOT_CONTROL_UNNAMED = t("Unnamed bot");
  }
  return spawn(file, args, { stdio: "pipe", windowsHide: true, env });
}

function unavailable(): PointBackend {
  return {
    available: false,
    hit: async () => ({ status: "unsupported" }),
    windowsIn: async () => null,
    stop() {},
  };
}

export function createPointBackend(deps: {
  platform: NodeJS.Platform;
  ownPids: ReadonlySet<number>;
}): PointBackend {
  if (deps.platform === "darwin") {
    const file = pointHelperPath("vnbot-point");
    if (!existsSync(file)) return unavailable();
    const helper = createLineHelper(() => quiet(file, []));
    return helperBackend(helper, null);
  }
  if (deps.platform === "win32") {
    const script = pointHelperPath("point-windows.ps1");
    if (!existsSync(script)) return unavailable();
    const powershell = path.join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const helper = windowsLineHelper(() =>
      quiet(powershell, [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script,
        String(process.pid),
      ]),
    );
    return helperBackend(helper, {
      toDevice: (point) => screen.dipToScreenPoint(point),
      toDeviceRect: (rect) => screen.dipToScreenRect(null, rect),
      fromDeviceRect: (rect) => screen.screenToDipRect(null, rect),
    });
  }
  if (deps.platform === "linux") {
    const desktop = linuxDesktop(process.env);
    const script = pointHelperPath("point-linux.py");
    if (desktop === "wayland" || !existsSync(script)) return unavailable();
    const helper = createLineHelper(() => quiet("python3", ["-I", "-X", "utf8", script]));
    return linuxBackend({
      wayland: desktop !== "x11",
      atspi: helper,
      ownPids: deps.ownPids,
      stack: linuxStack(desktop),
      screen,
    });
  }
  return unavailable();
}
