import { abortableDelay, deadlineSignal, isPrivateSurface } from "@rakazo/core";
import { createLiveFrameGate } from "./live-frame-gate.js";
import type { LineHelper } from "./point-backend.js";
import { windowsFrameHelper } from "./point-backend.js";

export function createWindowsFrames(start: () => LineHelper) {
  let helper: LineHelper | undefined;
  let active: AbortController | undefined;
  let idle: NodeJS.Timeout | undefined;
  function retire(source: LineHelper) {
    clearTimeout(idle);
    idle = setTimeout(() => source.stop(), 15000);
    idle.unref();
  }
  function warm() {
    if (active) return;
    helper ??= start();
    helper.warm();
    retire(helper);
  }
  async function* watch(pid: number, windowId: string, signal: AbortSignal) {
    if (!/^w-[1-9]\d*$/.test(windowId) || signal.aborted) return;
    active?.abort();
    const session = new AbortController();
    active = session;
    const stopped = AbortSignal.any([session.signal, signal]);
    const keep = createLiveFrameGate();
    clearTimeout(idle);
    helper ??= start();
    const source = helper;
    try {
      for (let n = 0; n < 10 && !stopped.aborted; n++) {
        const deadline = deadlineSignal(4000, stopped);
        const { id, gray, title } = await source.request(
          { op: "frame", owner: pid, handle: windowId.slice(2) },
          deadline,
        );
        if (
          deadline.aborted ||
          typeof id !== "number" ||
          typeof gray !== "string" ||
          gray.length !== 7680 ||
          typeof title !== "string" ||
          isPrivateSurface({ appId: "window", title })
        ) {
          source.stop();
          return;
        }
        // Only a changed thumbnail pays for JPEG compression and local OCR.
        const changed = keep(Buffer.from(gray, "base64"));
        const result = await source.request(
          { op: changed ? "recognize" : "discard", frame: id },
          deadline,
        );
        if (deadline.aborted) return;
        if (changed) {
          const { jpeg, recognized } = result;
          if (
            typeof jpeg !== "string" ||
            jpeg.length > 700000 ||
            !jpeg.startsWith("/9j/") ||
            typeof recognized !== "string"
          )
            return;
          yield { jpeg, title, recognized };
        }
        await abortableDelay(1000, stopped);
      }
    } finally {
      if (active === session) {
        active = undefined;
        // Keep the compiled helper warm between utterances. No capture while idle.
        retire(source);
      }
    }
  }
  return { warm, watch };
}

export const windowsFrames =
  process.platform === "win32" && process.env.VNBOT_LIVE_WINDOW_FRAMES === "1"
    ? createWindowsFrames(windowsFrameHelper)
    : undefined;
