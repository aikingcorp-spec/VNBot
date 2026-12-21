import { expect, it, vi } from "vitest";
import { createWindowsFrames } from "./windows-live-frames.js";

function fixture(title = "Board") {
  const events: string[] = [];
  const stop = vi.fn();
  let index = 0;
  const watch = createWindowsFrames(() => ({
    stop,
    async request(message) {
      events.push(String(message.op));
      if (message.op === "frame") {
        expect(message).toMatchObject({ owner: 41, handle: "8" });
        const gray = Buffer.alloc(96 * 60, index < 2 ? 80 : 110).toString("base64");
        return { id: ++index, title, gray };
      }
      expect(message.frame).toBe(index);
      return message.op === "recognize" ? { jpeg: `/9j/${index}`, recognized: "screen" } : {};
    },
  }));
  const controller = new AbortController();
  return { events, controller, stop, stream: watch(41, "w-8", controller.signal) };
}

it("skips encoding and OCR on an unchanged window and stops capturing on revocation", async () => {
  vi.useFakeTimers();
  try {
    const { events, controller, stream } = fixture();
    expect((await stream.next()).value).toMatchObject({ jpeg: "/9j/1" });
    const next = stream.next();
    await vi.advanceTimersByTimeAsync(2000);
    expect((await next).value).toMatchObject({ jpeg: "/9j/3" });
    controller.abort();
    expect((await stream.next()).done).toBe(true);
    expect(events).toEqual(["frame", "recognize", "frame", "discard", "frame", "recognize"]);
  } finally {
    vi.useRealTimers();
  }
});

it("discards a private window before requesting pixels or reading its text", async () => {
  const { events, stream, stop } = fixture("Chrome (Ẩn danh)");
  expect((await stream.next()).done).toBe(true);
  expect(events).toEqual(["frame"]);
  expect(stop).toHaveBeenCalledOnce();
});
