import { expect, it, vi } from "vitest";
import type { LivePointer } from "./live-drive.js";
import { createLiveDrive } from "./live-drive.js";
import { helperBackend } from "./point-backend.js";
import type { Shot } from "./point-capture.js";
import type { PointDisplay, Rect } from "./point-geometry.js";
import { displayAt } from "./point-geometry.js";

const primary = { x: 0, y: 0, width: 1920, height: 1080 };
const secondary = { x: -1280, y: 0, width: 1280, height: 960 };
const displays: PointDisplay[] = [
  { id: 1, bounds: primary, workArea: primary, scaleFactor: 1 },
  { id: 2, bounds: secondary, workArea: secondary, scaleFactor: 1.5 },
];

function liveFixture(
  answer: (request: Record<string, unknown>) => Record<string, unknown> = () => ({ status: "ok" }),
  bitmap = () => Buffer.alloc(400),
) {
  const requests: Record<string, unknown>[] = [];
  let front = secondary;
  const scale = (rect: Rect, factor: number) => ({
    x: rect.x * factor,
    y: rect.y * factor,
    width: rect.width * factor,
    height: rect.height * factor,
  });
  const signal = new AbortController().signal;
  const { live } = helperBackend(
    {
      starting: () => false,
      stop() {},
      async request(request) {
        requests.push(request);
        if (request.op === "frontInfo")
          return {
            status: "ok",
            window: {
              pid: 10,
              appId: "editor",
              app: "Editor",
              title: "Draft",
              frame: front === secondary ? scale(front, 1.5) : front,
            },
          };
        return answer(request);
      },
    },
    {
      toDevice: ({ x, y }) => (x < 0 ? { x: x * 1.5, y: y * 1.5 } : { x, y }),
      toDeviceRect: (rect) => (rect.x < 0 ? scale(rect, 1.5) : rect),
      fromDeviceRect: (rect) => (rect.x < 0 ? scale(rect, 1 / 1.5) : rect),
    },
  );

  const frames: LivePointer[] = [];
  const clipboard: string[] = [];
  const kept = { fails: false };
  const drive = createLiveDrive({
    native: live!,
    signal,
    locked: () => false,
    pointer: () => ({ x: 80, y: 120 }),
    motion: () => true,
    displays: () => displays,
    displayNear: (rect) => displayAt(displays, rect) ?? displays[0]!,
    switchApp: async () => undefined,
    makeRoom: () => true,
    clip: async (text) => {
      if (kept.fails) return;
      clipboard.push(text);
      return async () => {
        clipboard.push("restored");
      };
    },
    show: (frame) => {
      if (frame) frames.push(frame);
    },
    shoot: async (display, size) => [
      {
        display_id: String(display.id),
        thumbnail: {
          isEmpty: () => false,
          getSize: () => size,
          toJPEG: () => Buffer.from("sample"),
          toBitmap: () => bitmap(),
        } as unknown as Shot["thumbnail"],
      },
    ],
  });
  return {
    drive,
    clipboard,
    kept,
    frames,
    requests,
    signal,
    changeFront: () => {
      front = primary;
    },
  };
}

it("glides before clicking the last picture's scaled display even if focus moves", async () => {
  vi.useFakeTimers();
  try {
    const { drive, frames, requests, signal, changeFront } = liveFixture();
    await expect(drive({ look: true }, signal)).resolves.toMatchObject({
      completed: 0,
      image: { width: 1366, height: 1025 },
    });
    changeFront();
    const action = drive({ steps: [{ kind: "click", x: 1000, y: 500 }] }, signal);
    await Promise.resolve();
    const frame = frames[0]!;
    expect(frame.duration).toBeGreaterThanOrEqual(60);
    expect(frame.duration).toBeLessThanOrEqual(120);
    expect(frame.to.x).toBeCloseTo(-2 / 3);
    expect(frame.to.y).toBe(480);
    expect(requests.map(({ op }) => op)).toEqual(["frontInfo"]);
    await vi.advanceTimersByTimeAsync(frame.duration - 1);
    expect(requests.map(({ op }) => op)).toEqual(["frontInfo"]);
    await vi.advanceTimersByTimeAsync(17);
    await expect(action).resolves.toMatchObject({ completed: 1 });
    expect(requests[1]).toMatchObject({ op: "click", x: -1, y: 720, button: "left" });
    expect(frames[1]).toMatchObject({ click: true, id: frame.id });
  } finally {
    vi.useRealTimers();
  }
});

it.each(["password", "blocked"] as const)(
  "stops the batch on a Windows %s refusal",
  async (status) => {
    const { drive, requests, signal } = liveFixture(() => ({ status }));
    await expect(
      drive(
        {
          steps: [
            { kind: "type", text: "Xin chào" },
            { kind: "press", keys: "enter" },
          ],
        },
        signal,
      ),
    ).resolves.toMatchObject({ completed: 0, error: status, app: "Editor", title: "Draft" });
    expect(requests.map(({ op }) => op)).toEqual(["text", "frontInfo"]);
  },
);

it.each([
  ["a blinking caret", 1, 100],
  ["a page that still loads", 50, 500],
])("takes the next picture past %s in time", async (_, pixels, within) => {
  vi.useFakeTimers();
  try {
    let shots = 0;
    const { drive, signal } = liveFixture(undefined, () => {
      const picture = Buffer.alloc(400);
      if (++shots % 2) picture.fill(255, 0, pixels * 4);
      return picture;
    });
    const from = Date.now();
    const look = drive({ steps: [{ kind: "press", keys: "enter" }], look: true }, signal).then(
      () => Date.now() - from,
    );
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await look).toBeLessThanOrEqual(within);
    if (pixels > 2) expect(await look).toBeGreaterThan(100);
  } finally {
    vi.useRealTimers();
  }
});

it("pastes a long text without keeping the clipboard", async () => {
  vi.useFakeTimers();
  try {
    const { drive, clipboard, requests, signal } = liveFixture();
    const text = "Chào chị, em gửi báo giá. ".repeat(8);
    const typed = drive({ steps: [{ kind: "type", text }] }, signal);
    await vi.advanceTimersByTimeAsync(10);
    expect(clipboard).toEqual([text]);
    await vi.advanceTimersByTimeAsync(400);
    await expect(typed).resolves.toMatchObject({ completed: 1 });
    expect(clipboard).toEqual([text, "restored"]);
    expect(requests.map(({ op }) => op)).toEqual(["keys", "frontInfo"]);
  } finally {
    vi.useRealTimers();
  }
});

it("types a long text when what is on the clipboard cannot be kept", async () => {
  const { drive, clipboard, kept, requests, signal } = liveFixture();
  kept.fails = true;
  const text = "Chào chị, em gửi báo giá. ".repeat(8);
  await expect(drive({ steps: [{ kind: "type", text }] }, signal)).resolves.toMatchObject({
    completed: 1,
  });
  expect(clipboard).toEqual([]);
  expect(requests[0]).toMatchObject({ op: "text", text });
});
