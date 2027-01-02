import type { LiveWindowTarget } from "../this-computer/host-screen.js";
import { createLiveDrive } from "./live-drive.js";
import type { PointBackend } from "./point-backend.js";

export function createPointLiveTarget(deps: {
  appId: string;
  pid: number;
  windowId: string | undefined;
  name: string;
  signal: AbortSignal;
  standalone: boolean;
  handsFree: boolean;
  windows: boolean;
  backend: PointBackend | null;
  ownPids: ReadonlySet<number>;
  onApp(name: string): void;
  screen: Omit<Parameters<typeof createLiveDrive>[0], "native" | "signal" | "switchApp">;
}): LiveWindowTarget {
  const { backend, screen, signal } = deps;
  const native = backend?.live;
  let currentWindow = new AbortController();
  let name = deps.name;
  const target: LiveWindowTarget = {
    appId: deps.appId,
    pid: deps.pid,
    windowId: deps.windowId,
    signal: AbortSignal.any([signal, currentWindow.signal]),
    application: backend?.application,
    fill: backend?.fill,
  };
  if (!deps.standalone) return target;

  const switchApp: NonNullable<PointBackend["switchApp"]> = async (app, request, botName) => {
    if (screen.locked() || signal.aborted || request.aborted) return;
    const previous = currentWindow;
    const next = await backend?.switchApp?.(
      app,
      AbortSignal.any([request, target.signal]),
      botName,
      native?.platform === "darwin",
    );
    if (
      !next ||
      deps.ownPids.has(next.pid) ||
      (deps.windows && !/^w-[0-9]+$/.test(next.windowId ?? "")) ||
      request.aborted ||
      signal.aborted ||
      previous !== currentWindow ||
      screen.locked()
    )
      return;
    previous.abort();
    currentWindow = new AbortController();
    target.signal = AbortSignal.any([signal, currentWindow.signal]);
    target.pid = next.pid;
    target.windowId = next.windowId;
    target.appId = next.appId;
    name = next.name;
    deps.onApp(name);
    return next;
  };

  if (native)
    target.drive = createLiveDrive({
      ...screen,
      native,
      signal,
      switchApp,
    });
  target.session = async (request, switchTo, botName) => {
    if (screen.locked() || signal.aborted || request.aborted) return;
    if (switchTo && !(await switchApp(switchTo, request, botName))) return;
    return {
      app: target.appId,
      name,
      ...(deps.handsFree ? { handsFree: true } : {}),
      ...(native ? { drive: true, platform: native.platform } : {}),
    };
  };
  return target;
}
