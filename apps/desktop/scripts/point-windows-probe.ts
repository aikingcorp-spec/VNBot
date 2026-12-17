import { app, desktopCapturer, screen } from "electron";
import { createPointBackend } from "../src/main/point-ask/point-backend.js";
import { capturePointRegion } from "../src/main/point-ask/point-capture.js";
import { acceptHit } from "../src/main/point-ask/point-target.js";

void app.whenReady().then(async () => {
  const ownPids = new Set([process.pid]);
  const backend = createPointBackend({ platform: process.platform, ownPids });
  async function pick() {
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
      const result = await capturePointRegion({
        backend,
        display,
        ownPids,
        signal: new AbortController().signal,
        windowKey: target.windowKey,
        rect: target.rect,
        own: () => [],
        hidden: (shoot) => shoot(),
        capture: (thumbnailSize) =>
          desktopCapturer.getSources({ types: ["screen"], thumbnailSize }),
        screenAccess: () => "granted",
      });
      console.log(`point-test ${result.ok ? "captured" : result.reason}`);
      return result.ok && result.crop.startsWith("data:image/png");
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
