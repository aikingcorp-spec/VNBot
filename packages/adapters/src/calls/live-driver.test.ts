import { expect, it, vi } from "vitest";
import type { LiveDriveResult, LiveStep } from "../computers/screens/live-drive.js";
import { liveDriveLine } from "./live-drive-lines.js";
import type { LiveDriveModelTurn } from "./live-driver.js";
import { LiveDriver } from "./live-driver.js";

const image = { mimeType: "image/jpeg" as const, data: "AA==", width: 10, height: 10 };

function fixture(
  plan: (turn: LiveDriveModelTurn) => AsyncIterable<string>,
  fail: (step: LiveStep) => LiveDriveResult["error"] = () => undefined,
  title: (steps: LiveStep[]) => string | undefined = () => undefined,
) {
  const steps: LiveStep[] = [];
  const sent: { type: string; text?: string; code?: string; phase?: string }[] = [];
  const hangUp = new AbortController();
  const drive = vi.fn(async (request: { steps?: LiveStep[]; look?: boolean }) => {
    let completed = 0;
    for (const step of request.steps ?? []) {
      const error = fail(step);
      if (error) return { completed, error };
      steps.push(step);
      completed += 1;
    }
    return { completed, app: "Chrome", title: title(steps), ...(request.look ? { image } : {}) };
  });
  const planned = vi.fn(plan);
  const driver = new LiveDriver({
    drive,
    plan: planned,
    send: (message) => sent.push(message),
    signal: hangUp.signal,
  });
  const settled = () =>
    vi.waitFor(() =>
      expect(sent.findLast(({ type }) => type === "phase")).not.toMatchObject({
        phase: "thinking",
      }),
    );
  return { driver, steps, sent, drive, planned, settled };
}

it("runs a plain request without a model", async () => {
  const f = fixture(async function* () {});
  f.driver.say("Mở tab Facebook giúp anh");
  await f.settled();
  expect(f.steps).toEqual([{ kind: "url", url: "https://www.facebook.com" }]);
  expect(f.planned).not.toHaveBeenCalled();
});

it("runs each line while the model still writes, and looks again before it is done", async () => {
  const release: (() => void)[] = [];
  const f = fixture(async function* ({ ran }) {
    if (ran.length) {
      yield 'say "Đã trả lời."\ndone\n';
      return;
    }
    yield "click 500 9";
    yield "00\ntype ";
    await new Promise<void>((resolve) => release.push(resolve));
    yield '"Chiều anh qua"\nkey enter\nlook\nclick 1 1\n';
  });
  f.driver.say("Trả lời chị Lan là chiều anh qua");
  await vi.waitFor(() => expect(f.steps).toEqual([{ kind: "click", x: 500, y: 900 }]));
  release[0]!();
  await f.settled();
  expect(f.steps.slice(1)).toEqual([
    { kind: "type", text: "Chiều anh qua" },
    { kind: "press", keys: "enter" },
  ]);
  expect(f.planned.mock.calls[1]![0].image).toEqual(image);
  expect(f.sent).toContainEqual({ type: "transcript", speaker: "bot", text: "Đã trả lời." });
});

it("looks for a song by itself and asks the model only to start the first result", async () => {
  const f = fixture(
    async function* () {
      yield "click 350 480\ndone";
    },
    undefined,
    (steps) => (steps.some(({ kind }) => kind === "click") ? "Song" : "Search results"),
  );
  f.driver.say("Mở nhạc Trịnh");
  await f.settled();
  expect(f.steps.map(({ kind }) => kind)).toEqual(["url", "click"]);
  expect(f.planned.mock.calls[0]![0].request).not.toContain("Trịnh");
  expect(f.sent.at(-1)).toMatchObject({ phase: "listening" });
});

it("reports failure when a music request never opens a result", async () => {
  const f = fixture(
    async function* () {
      yield "done";
    },
    undefined,
    () => "Search results",
  );
  f.driver.say("Bật nhạc");
  await f.settled();
  expect(f.steps.map(({ kind }) => kind)).toEqual(["url"]);
  expect(f.sent.at(-1)).toMatchObject({ code: "SCREEN_WORK_FAILED" });
});

it("lets the model take over when a quick step finds nothing, and tells it what failed", async () => {
  const f = fixture(
    async function* () {
      yield "click 10 20\ndone";
    },
    (step) => (step.kind === "clickName" ? "not_found" : undefined),
  );
  f.driver.say("bấm nút Đăng bài");
  await f.settled();
  expect(f.planned.mock.calls[0]![0].ran[0]).toContain("nothing with that name");
  expect(f.steps).toEqual([{ kind: "click", x: 10, y: 20 }]);
});

it("stops at a stop word at once, ignores a mere yes, and takes a correction as part of the work", async () => {
  const f = fixture(async function* ({ signal, conversation }) {
    if (conversation.some(({ text }) => text.includes("đơn hàng"))) {
      yield "click 1 2\ndone";
      return;
    }
    await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  });
  f.driver.say("Xem đơn hàng của anh");
  await vi.waitFor(() => expect(f.planned).toHaveBeenCalledOnce());
  f.driver.say("Ừ");
  expect(f.planned).toHaveBeenCalledOnce();
  f.driver.say("Đơn hôm nay thôi nhé, đừng xem đơn cũ");
  await f.settled();
  expect(f.steps).toEqual([{ kind: "click", x: 1, y: 2 }]);
  const g = fixture(async function* ({ signal }) {
    await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  });
  g.driver.say("Xem đơn mới");
  await vi.waitFor(() => expect(g.planned).toHaveBeenCalledOnce());
  g.driver.say("Dừng lại");
  expect(g.sent.at(-1)).toMatchObject({ code: "SCREEN_WORK_STOPPED" });
  expect(g.planned.mock.calls[0]![0].signal.aborted).toBe(true);
});

it("does a request once when the voice service repeats it after the pause", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(async function* () {});
    f.driver.hearing("mở");
    f.driver.hearing("mở Facebook");
    await vi.advanceTimersByTimeAsync(700);
    f.driver.say("Mở Facebook.");
    await vi.advanceTimersByTimeAsync(10);
    expect(f.steps).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it("does only the rest of a sentence that went on after a pause, and the same words again when said again", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(async function* () {});
    f.driver.hearing("Đóng tab này");
    await vi.advanceTimersByTimeAsync(700);
    f.driver.say("Đóng tab này rồi mở Facebook.");
    await vi.advanceTimersByTimeAsync(10);
    expect(f.steps).toEqual([
      { kind: "press", keys: "ctrl+w" },
      { kind: "url", url: "https://www.facebook.com" },
    ]);
    f.driver.say("Cuộn xuống");
    await vi.advanceTimersByTimeAsync(10);
    f.driver.say("Cuộn xuống");
    await vi.advanceTimersByTimeAsync(10);
    expect(f.steps).toHaveLength(4);
  } finally {
    vi.useRealTimers();
  }
});

it("begins while the person still speaks, and finishes one thing before the next", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(async function* () {});
    for (const text of ["Mở", "Mở Chrome", "Mở Chrome rồi", "Mở Chrome rồi vào"]) {
      f.driver.takeMessage({ type: "hearing", text });
      await vi.advanceTimersByTimeAsync(120);
    }
    // Chrome is already open though the sentence goes on.
    expect(f.steps).toEqual([{ kind: "open", app: "Google Chrome" }]);
    f.driver.takeMessage({ type: "hearing", text: "Mở Chrome rồi vào Facebook" });
    await vi.advanceTimersByTimeAsync(500);
    expect(f.steps.slice(1)).toEqual([{ kind: "url", url: "https://www.facebook.com" }]);
    f.driver.takeMessage({ type: "heard", text: "Mở Chrome rồi vào Facebook." });
    await vi.advanceTimersByTimeAsync(500);
    expect(f.steps).toHaveLength(2);
    expect(f.planned).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("lets the model prepare on half a sentence and takes it back when more words come", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(async function* ({ request }) {
      yield request.includes("mới nhất") ? "click 2 2\ndone" : "click 1 1\ndone";
    });
    f.driver.hearing("Xem đơn hàng");
    await vi.advanceTimersByTimeAsync(350);
    expect(f.planned).toHaveBeenCalledTimes(1);
    expect(f.steps).toEqual([]);
    f.driver.hearing("Xem đơn hàng mới nhất");
    await vi.advanceTimersByTimeAsync(600);
    expect(f.planned.mock.calls[0]![0].signal.aborted).toBe(true);
    expect(f.steps).toEqual([{ kind: "click", x: 2, y: 2 }]);
    expect(f.sent).toContainEqual({ type: "screen_timing", ms: expect.any(Number) });
    f.driver.say("Xem đơn hàng mới nhất.");
    await vi.advanceTimersByTimeAsync(600);
    expect(f.steps).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it("does what was finally understood when the first words were misheard", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(async function* ({ request }) {
      yield request.includes("Trịnh") ? "click 2 2\ndone" : "click 1 1\ndone";
    });
    f.driver.hearing("Tìm đơn của chị chịnh");
    await vi.advanceTimersByTimeAsync(350);
    f.driver.say("Tìm đơn của chị Trịnh");
    await vi.advanceTimersByTimeAsync(50);
    expect(f.steps).toEqual([{ kind: "click", x: 2, y: 2 }]);
  } finally {
    vi.useRealTimers();
  }
});

it("waits for a name that goes on", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(async function* () {});
    f.driver.hearing("Mở Google");
    await vi.advanceTimersByTimeAsync(600);
    expect(f.steps).toEqual([]);
    f.driver.hearing("Mở Google Maps");
    await vi.advanceTimersByTimeAsync(500);
    expect(f.steps).toEqual([{ kind: "url", url: "https://www.google.com/maps" }]);
  } finally {
    vi.useRealTimers();
  }
});

it("types a long text while the model still writes it, as one step", async () => {
  const release: (() => void)[] = [];
  const f = fixture(async function* ({ ran }) {
    if (ran.length) {
      yield "done";
      return;
    }
    yield 'type "Chào chị, hôm nay bên em còn hàng';
    await new Promise<void>((resolve) => release.push(resolve));
    yield ' chị nhé"\nlook\n';
  });
  f.driver.say("Trả lời chị Lan");
  await vi.waitFor(() => expect(f.steps).toHaveLength(1));
  expect(f.steps[0]).toMatchObject({ kind: "type", text: "Chào chị, hôm nay bên em còn " });
  release[0]!();
  await f.settled();
  expect(f.steps.map((step) => step.kind === "type" && step.text).join("")).toBe(
    "Chào chị, hôm nay bên em còn hàng chị nhé",
  );
  expect(f.planned.mock.calls[1]![0].ran).toEqual([
    'type "Chào chị, hôm nay bên em còn hàng chị nhé"',
  ]);
});

it("runs nothing written after a line that cannot run", async () => {
  const f = fixture(async function* ({ ran }) {
    yield ran.length ? "done" : 'click 1200 50\ntype "Xin chào"\nkey enter\n';
  });
  f.driver.say("Trả lời tin nhắn");
  await f.settled();
  expect(f.steps).toEqual([]);
  expect(f.planned.mock.calls[1]![0].ran[0]).toContain("click 1200 50 did not work");
});

it("holds the next step while the person speaks, and goes on after a mere yes", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(async function* ({ ran }) {
      if (ran.length) {
        yield "done";
        return;
      }
      yield "click 1 1\n";
      await new Promise((resolve) => setTimeout(resolve, 100));
      yield "click 2 2\nlook\n";
    });
    f.driver.say("Xem đơn mới");
    await vi.advanceTimersByTimeAsync(50);
    f.driver.speaking();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(f.steps).toHaveLength(1);
    f.driver.say("Đúng rồi");
    await vi.advanceTimersByTimeAsync(200);
    expect(f.steps).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it("asks a model that gives up before trying once more, and does handed-over words nobody heard", async () => {
  vi.useFakeTimers();
  try {
    let turns = 0;
    const f = fixture(async function* () {
      turns += 1;
      yield turns === 1 ? "done" : "click 3 3\ndone";
    });
    f.driver.takeMessage({ type: "screen_request", id: "d1", text: "Xem đơn mới" });
    await vi.advanceTimersByTimeAsync(1_300);
    expect(f.steps).toEqual([{ kind: "click", x: 3, y: 3 }]);
    f.driver.takeMessage({ type: "heard", text: "Cuộn xuống" });
    f.driver.takeMessage({ type: "screen_request", id: "d2", text: "Cuộn xuống" });
    await vi.advanceTimersByTimeAsync(1_300);
    expect(f.steps).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it("takes a stop that is heard in two parts as one stop, and what follows it as a request", async () => {
  vi.useFakeTimers();
  try {
    const f = fixture(async function* ({ signal }) {
      await new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    });
    f.driver.say("Xem đơn mới");
    await vi.advanceTimersByTimeAsync(10);
    f.driver.hearing("Dừng");
    f.driver.say("Dừng lại.");
    await vi.advanceTimersByTimeAsync(10);
    expect(f.planned).toHaveBeenCalledOnce();
    expect(f.sent.at(-1)).toMatchObject({ code: "SCREEN_WORK_STOPPED" });
    f.driver.hearing("Dừng");
    f.driver.say("Dừng lại, mở Facebook");
    await vi.advanceTimersByTimeAsync(10);
    expect(f.steps).toEqual([{ kind: "url", url: "https://www.facebook.com" }]);
  } finally {
    vi.useRealTimers();
  }
});

it("says that it failed when the last thing tried did not work and nothing makes up for it", async () => {
  const f = fixture(
    async function* ({ ran }) {
      yield ran.length ? "done" : "wait 10\nclick 5 5\n";
    },
    (step) => (step.kind === "click" ? "failed" : undefined),
  );
  f.driver.say("Xem đơn mới");
  await f.settled();
  expect(f.sent.at(-1)).toMatchObject({ code: "SCREEN_WORK_FAILED" });
});

it("gives up on a model that repeats itself or writes nothing it can run", async () => {
  for (const text of ["click 5 5\nlook\n", "I cannot help with that.\n"]) {
    const f = fixture(async function* () {
      yield text;
    });
    f.driver.say("Xem đơn mới");
    await f.settled();
    expect(f.sent.at(-1)).toMatchObject({ code: "SCREEN_WORK_FAILED" });
    expect(f.planned.mock.calls.length).toBeLessThanOrEqual(3);
  }
});

it.each([
  ["click 12.5 300", { step: { kind: "click", x: 12.5, y: 300 } }],
  ["scroll -5 500 500", { step: { kind: "scroll", notches: -5, x: 500, y: 500 } }],
  ["key Control + Return", { step: { kind: "press", keys: "ctrl+enter" } }],
  ['press "Gửi"', { step: { kind: "clickName", name: "Gửi" } }],
  ['type "a \\"b\\"\\nc"', { step: { kind: "type", text: 'a "b"\nc' } }],
  ["url https://zalo.me", { step: { kind: "url", url: "https://zalo.me" } }],
  ["url file:///C:/secret", { invalid: "url file:///C:/secret" }],
  ["click 1200 5", { invalid: "click 1200 5" }],
  ["Right now I see a page", undefined],
  ["I will click now", undefined],
])("reads %j", (line, expected) => {
  expect(liveDriveLine(line)).toEqual(expected);
});

it.each([
  ["key ctrl+t", "cmd+t"],
  ["key cmd+e", "cmd+e"],
  ["key ctrl+cmd+f", "ctrl+cmd+f"],
  ["key control+up", "ctrl+up"],
  ["key alt+left", "cmd+left"],
  ["key ctrl+end", "cmd+down"],
])("reads %s as a Mac shortcut", (line, keys) => {
  expect(liveDriveLine(line, "darwin")).toEqual({ step: { kind: "press", keys } });
});

it("opens Finder when the model suggests Explorer on a Mac", () => {
  expect(liveDriveLine("key win+e", "darwin")).toEqual({ step: { kind: "open", app: "Finder" } });
});
