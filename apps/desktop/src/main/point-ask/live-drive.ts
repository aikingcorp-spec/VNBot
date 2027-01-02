import type {
  HostScreen,
  LiveDriveError,
  LiveDriveResult,
  LiveStep,
} from "@rakazo/adapters/host-screen";
import { abortableDelay, requestDeadline, withAbort } from "@rakazo/core";
import { bestEffort, getLogger } from "@rakazo/logging";
import type { LiveWindowTarget } from "../this-computer/host-screen.js";
import type { LiveBackend, PointBackend, ScreenScale } from "./point-backend.js";
import type { Shot, ShotSize } from "./point-capture.js";
import type { Point, PointDisplay, Rect } from "./point-geometry.js";
import { clipTo, deviceSize, displayAt } from "./point-geometry.js";

export type LivePointer = {
  id: number;
  from: Point;
  to: Point;
  duration: number;
  outline?: Rect;
  click?: boolean;
};

/** Letters go in one by one, as fast as Notepad takes them. Longer texts are pasted. */
const PASTE_FROM = 120;

/** The longest a picture waits for the screen to come to rest after a step. */
const SETTLE_MS = 500;
/** The share of the screen that may keep moving: a video, a caret or a clock never rests. */
const MOVING = 0.02;

/** Whether two small pictures show the same screen, apart from what always moves. */
function still(now: Buffer, before: Buffer): boolean {
  if (now.length !== before.length) return false;
  let changed = 0;
  // Four bytes a pixel; the green one says enough.
  for (let at = 1; at < now.length; at += 4)
    if (Math.abs(now[at]! - before[at]!) > 24) changed += 1;
  return changed <= (now.length / 4) * MOVING;
}

type DriveRequest = Parameters<NonNullable<HostScreen["drive"]>>[1];
type Target = { at: Point; pixel: Point };

const centre = ({ x, y, width, height }: Rect): Point => ({
  x: x + width / 2,
  y: y + height / 2,
});

function drivePoint(
  display: PointDisplay,
  scale: ScreenScale,
  grid: Partial<Point>,
  fallback: Point,
): Target {
  const dip = display.bounds;
  const device = scale.toDeviceRect(dip);
  const axis = (value: number | undefined, extent: number, offset: number, span: number) =>
    Math.round(
      Math.max(0, Math.min(extent - 1, ((value ?? (offset * 1000) / span) * extent) / 1000)),
    );
  const x = axis(grid.x, device.width, fallback.x - dip.x, dip.width);
  const y = axis(grid.y, device.height, fallback.y - dip.y, dip.height);
  return {
    pixel: { x: device.x + x, y: device.y + y },
    at: { x: dip.x + (x * dip.width) / device.width, y: dip.y + (y * dip.height) / device.height },
  };
}

export function livePanelPosition(panel: Rect, path: Rect, displays: readonly PointDisplay[]) {
  for (const { workArea: area } of displays) {
    if (panel.width > area.width || panel.height > area.height) continue;
    for (const y of [area.y, area.y + area.height - panel.height]) {
      for (const x of [area.x, area.x + area.width - panel.width]) {
        const candidate = { ...panel, x, y };
        if (!clipTo(candidate, path)) return candidate;
      }
    }
  }
}

function pictureSize(size: ShotSize, longestEdge: number): ShotSize {
  const ratio = Math.min(1, longestEdge / Math.max(size.width, size.height));
  return {
    width: Math.max(1, Math.round(size.width * ratio)),
    height: Math.max(1, Math.round(size.height * ratio)),
  };
}

export function createLiveDrive(deps: {
  native: LiveBackend;
  /** Puts a long text on the clipboard; the result, if it could, puts back what was there. */
  clip(text: string): Promise<(() => Promise<void>) | undefined>;
  signal: AbortSignal;
  locked(): boolean;
  pointer(): Point;
  motion(): boolean;
  displays(): PointDisplay[];
  displayNear(rect: Rect): PointDisplay;
  switchApp: NonNullable<PointBackend["switchApp"]>;
  makeRoom(path: Rect): boolean;
  show(pointer: LivePointer | null): void;
  shoot(display: PointDisplay, size: ShotSize, signal: AbortSignal): Promise<Shot[]>;
}): NonNullable<LiveWindowTarget["drive"]> {
  const { native } = deps;
  let lastPicture: number | undefined;
  let lastPointer: Point | undefined;
  let motionId = 0;
  let previous = Promise.resolve();
  /** Something ran since the last picture, so the next one waits for the screen to settle. */
  let changed = false;
  let afterOpen = 0;

  deps.signal.addEventListener("abort", () => deps.show(null), { once: true });

  const displayFor = (frame?: Rect) => {
    const at = deps.pointer();
    return frame ? deps.displayNear(frame) : deps.displayNear({ ...at, width: 1, height: 1 });
  };

  async function thumbnail(display: PointDisplay, edge: number, signal: AbortSignal) {
    signal.throwIfAborted();
    if (deps.locked()) return;
    const sources = await withAbort(
      deps.shoot(display, pictureSize(deviceSize(display), edge), signal),
      signal,
    );
    const image = sources.find((source) => source.display_id === String(display.id))?.thumbnail;
    if (image?.isEmpty() === false && !deps.locked()) return image;
  }

  async function settled(display: PointDisplay, afterOpen: number, signal: AbortSignal) {
    const deadline = requestDeadline(SETTLE_MS, "Display still changing.", signal);
    try {
      await abortableDelay(Math.max(0, afterOpen - performance.now()), deadline.signal);
      let last: Buffer | undefined;
      while (!deadline.signal.aborted) {
        const pixels = (await thumbnail(display, 160, deadline.signal))?.toBitmap();
        if (last && pixels && still(pixels, last)) return;
        last = pixels;
        await abortableDelay(40, deadline.signal);
      }
    } catch (error) {
      if (!deadline.signal.aborted) throw error;
    } finally {
      deadline.dispose();
    }
  }

  async function move(from: Point, to: Point, signal: AbortSignal, outline?: Rect) {
    signal.throwIfAborted();
    const distance = Math.hypot(from.x - to.x, from.y - to.y);
    const duration = deps.motion() ? Math.round(60 + Math.min(60, distance / 12)) : 0;
    const frame = { id: ++motionId, from, to, duration, outline };
    deps.show(frame);
    lastPointer = to;
    if (duration) await abortableDelay(duration + 16, signal);
    signal.throwIfAborted();
    return frame;
  }

  async function pointStep(
    step: Extract<LiveStep, { kind: "click" | "clickName" | "drag" | "scroll" }>,
    signal: AbortSignal,
  ): Promise<LiveDriveError | undefined> {
    let start: Target;
    let end: Target | undefined;
    let outline: Rect | undefined;
    let windowId: string | undefined;
    if (step.kind === "clickName") {
      const named = await native.named(step.name, signal);
      if (named.error) return named.error;
      const { frame } = named.value;
      windowId = named.value.windowId;
      outline = native.scale.fromDeviceRect(frame);
      const { x, y } = centre(frame);
      start = { at: centre(outline), pixel: { x: Math.floor(x), y: Math.floor(y) } };
      if (!displayAt(deps.displays(), start.at)) return "not_found";
    } else {
      const onFront = step.kind === "scroll" && step.x === undefined && step.y === undefined;
      const displayed = deps.displays().find(({ id }) => id === lastPicture);
      const front =
        !displayed || onFront || step.x === undefined || step.y === undefined
          ? await native.front(signal)
          : undefined;
      const display = (onFront ? undefined : displayed) ?? displayFor(front?.frame);
      const visible = front && clipTo(front.frame, display.bounds);
      start = drivePoint(display, native.scale, step, centre(visible || display.bounds));
      if (step.kind === "drag")
        end = drivePoint(display, native.scale, { x: step.toX, y: step.toY }, start.at);
    }
    const { at, pixel } = start;
    const to = end?.at ?? at;
    const path = {
      x: Math.min(at.x, to.x),
      y: Math.min(at.y, to.y),
      width: Math.abs(at.x - to.x) + 1,
      height: Math.abs(at.y - to.y) + 1,
    };
    signal.throwIfAborted();
    if (!deps.makeRoom(path)) return "failed";
    const pointer = await move(lastPointer ?? deps.pointer(), at, signal, outline);
    if (deps.locked() || !deps.makeRoom(path)) return "failed";
    if (step.kind === "drag" && end) {
      const result = await native.drag(pixel, end.pixel, signal);
      if (!result.error) await move(at, end.at, signal);
      return result.error;
    }
    if (step.kind === "scroll") return (await native.wheel(pixel, step.notches, signal)).error;
    if (step.kind === "drag") return "failed";
    const result = await native.click(
      pixel,
      step.kind === "click" ? (step.button ?? "left") : "left",
      step.kind === "click" ? (step.count ?? 1) : 1,
      signal,
      windowId,
    );
    if (!result.error && !signal.aborted) deps.show({ ...pointer, click: true });
    return result.error;
  }

  async function type(text: string, signal: AbortSignal): Promise<LiveDriveError | undefined> {
    const restore = text.length < PASTE_FROM ? undefined : await deps.clip(text);
    if (!restore) return (await native.text(text, signal)).error;
    try {
      const { error } = await native.keys(
        native.platform === "darwin" ? "cmd+v" : "ctrl+v",
        signal,
      );
      if (error) return error;
      // The app reads the clipboard a moment after the keys.
      await abortableDelay(350, signal);
    } finally {
      await bestEffort("live-drive.clipboard.restore", restore());
    }
  }

  async function run(
    { steps = [], look }: DriveRequest,
    signal: AbortSignal,
  ): Promise<LiveDriveResult> {
    signal.throwIfAborted();
    const result: LiveDriveResult = { completed: 0 };
    for (const step of steps) {
      signal.throwIfAborted();
      if (deps.locked()) return { ...result, error: "failed" };
      let error: LiveDriveError | undefined;
      changed = true;
      try {
        switch (step.kind) {
          case "click":
          case "clickName":
          case "drag":
          case "scroll":
            error = await pointStep(step, signal);
            break;
          case "press":
            error = (await native.keys(step.keys, signal)).error;
            break;
          case "type":
            error = await type(step.text, signal);
            break;
          case "open":
            if (await deps.switchApp(step.app, signal)) afterOpen = performance.now() + 120;
            else error = "not_found";
            break;
          case "url":
            error = (await native.openUrl(step.url, signal)).error;
            if (!error) afterOpen = performance.now() + 120;
            break;
          case "wait":
            await abortableDelay(step.ms, signal);
            break;
        }
      } catch {
        signal.throwIfAborted();
        error = "failed";
      }
      if (error) {
        result.error = error;
        break;
      }
      result.completed++;
    }
    signal.throwIfAborted();
    if (deps.locked()) return { ...result, error: result.error ?? "failed" };
    try {
      const front = await native.front(signal);
      if (front && !deps.locked()) {
        result.app = front.app;
        result.title = front.title;
      }
      if (look) {
        const display = displayFor(front?.frame);
        if (changed) await settled(display, afterOpen, signal);
        changed = false;
        // Until there is a new picture, no point refers to any.
        lastPicture = undefined;
        const image = await thumbnail(display, 1366, signal);
        if (image) {
          const size = image.getSize();
          const fitted = pictureSize(size, 1366);
          const jpeg =
            fitted.width < size.width || fitted.height < size.height ? image.resize(fitted) : image;
          signal.throwIfAborted();
          if (!deps.locked()) {
            result.image = {
              mimeType: "image/jpeg",
              data: jpeg.toJPEG(70).toString("base64"),
              ...jpeg.getSize(),
            };
            lastPicture = display.id;
          }
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      // A refresh failure must preserve the count of steps already performed.
      getLogger().warn("live-drive.refresh_failed", {
        kind: error instanceof Error ? error.name : "unknown",
      });
    }
    if (deps.locked()) return { completed: result.completed, error: result.error ?? "failed" };
    return result;
  }

  return (request, signal) => {
    const active = AbortSignal.any([signal, deps.signal]);
    const pending = previous.then(() => run(request, active));
    previous = pending.then(
      () => undefined,
      () => undefined,
    );
    return withAbort(pending, active);
  };
}
