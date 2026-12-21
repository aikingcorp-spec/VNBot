import { app, desktopCapturer, screen } from "electron";
import { createPointBackend } from "../src/main/point-ask/point-backend.js";
import { capturePointRegion } from "../src/main/point-ask/point-capture.js";
import { acceptHit } from "../src/main/point-ask/point-target.js";

import { windowsFrames } from "../src/main/point-ask/windows-live-frames.js";

void app.whenReady().then(async () => {
  const ownPids = new Set([process.pid]);
  const backend = createPointBackend({ platform: process.platform, ownPids });
  async function pick() {
    console.log("point-test start");
    await backend.remember?.();
    const display = screen.getPrimaryDisplay();
    const { x, y, width, height } = display.bounds;
    const point = { x: x + Math.floor(width / 2), y: y + Math.floor(height / 2) };
    for (const stage of ["hover", "click"]) {
      console.log(`point-test ${stage}`);
      const hit = await backend.hit(point, AbortSignal.timeout(3000));
      const outcome = acceptHit(hit, { ownPids, newKey: () => "test", point });
      if (outcome.kind !== "target") {
        console.log(`point-test ${outcome.kind === "refused" ? outcome.reason : "none"}`);
        return false;
      }
      if (hit.window?.appId.toLowerCase() !== "chrome") {
        console.log("point-test foreground");
        return false;
      }
      if (stage === "hover") continue;
      const { target } = outcome;
      console.log("point-test capture");
      const result = await capturePointRegion({
        backend,
        display,
        ownPids,
        signal: new AbortController().signal,
        windowKey: target.windowKey,
        rect: target.rect,
        own: () => [],
        hidden: (shoot) => shoot(),
        capture: async (thumbnailSize) => {
          console.log("point-test shoot");
          const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize });
          console.log(
            sources.some((s) => s.display_id === String(display.id) && !s.thumbnail.isEmpty())
              ? "point-test matched"
              : "point-test missing",
          );
          return sources;
        },
        screenAccess: () => "granted",
      });
      console.log(`point-test ${result.ok ? "captured" : result.reason}`);
      if (!result.ok || !result.crop.startsWith("data:image/png")) return false;
      if (process.env.VNBOT_LIVE_WINDOW_FRAMES !== "1") return true;
      if (!hit.window.windowId || !windowsFrames) return false;
      const start = performance.now();
      for await (const frame of windowsFrames.watch(
        hit.window.pid,
        hit.window.windowId,
        AbortSignal.timeout(8000),
      )) {
        if (!frame.recognized.toLowerCase().includes("pineapple")) return false;
        console.log(`point-test first-frame-ms ${Math.round(performance.now() - start)}`);
        return true;
      }
      return false;
    }
    return false;
  }
  const ok = await pick().catch((error) => {
    console.log(
      `point-test ${error?.message === "stopped" ? "stopped" : error?.message === "aborted" ? "timeout" : "exception"}`,
    );
    return false;
  });
  backend.stop();
  app.exit(ok ? 0 : 1);
});
