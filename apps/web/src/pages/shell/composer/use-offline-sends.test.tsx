// @vitest-environment jsdom
import type { Me, ThreadSnapshot } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readOfflineDrafts } from "../../../lib/composer/offline-drafts";
import { notifyQueryUserChange } from "../../../lib/query/query-user";
import {
  fixture,
  Harness,
  latest,
  pinned,
  remount,
  root,
  rpc,
  switchChat,
  uploadArtifactFile,
} from "./composer-actions.test-support";

it("queues plain text while offline and sends it once with the same nonce when online returns", async () => {
  fixture.me = { userId: "sender", spaceId: "space" } as Me;
  fixture.activeSnapshot = {
    botId: "bot-1",
    threadId: "shown",
    messages: [],
  } as unknown as ThreadSnapshot;
  act(() => root.render(<Harness />));
  const originalOnLine = navigator.onLine;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  const deferredSend = deferred<{ runId: string; taskId: string; seq: number }>();
  rpc.threads.send.mockReturnValueOnce(deferredSend.promise);
  try {
    let ok = false;
    await act(async () => {
      ok = await latest.sendMessage("Xin chào", [], "offline-nonce-1");
    });
    expect(ok).toBe(true);
    expect(rpc.threads.send).not.toHaveBeenCalled();
    expect(latest.pendingSends).toEqual([
      expect.objectContaining({
        clientNonce: "offline-nonce-1",
        text: "Xin chào",
        state: "queued",
        waitingForNetwork: true,
      }),
    ]);

    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
    });
    expect(rpc.threads.send).toHaveBeenCalledTimes(1);
    expect(rpc.threads.send).toHaveBeenCalledWith(
      expect.objectContaining({ clientNonce: "offline-nonce-1", text: "Xin chào" }),
    );
    await act(async () => {
      deferredSend.resolve({ runId: "run-1", taskId: "task-1", seq: 1 });
      await deferredSend.promise;
    });
    expect(rpc.threads.send).toHaveBeenCalledTimes(1);
    expect(latest.pendingSends).toMatchObject([{ state: "accepted", acceptedSeq: 1 }]);
    expect(latest.sentRunIds.current.has("run-1")).toBe(true);
  } finally {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: originalOnLine });
  }
});

describe("saved text sends", () => {
  const scope = { userId: "sender", spaceId: "space" };
  function network(online: boolean) {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
  }
  function open(sideThreadId?: string) {
    network(false);
    fixture.me = scope as Me;
    fixture.activeSnapshot = {
      botId: "bot-1",
      threadId: sideThreadId ?? "thread",
      messages: [],
    } as unknown as ThreadSnapshot;
    remount({ sideThreadId });
  }
  afterEach(() => {
    network(true);
    notifyQueryUserChange(scope.userId);
    vi.useRealTimers();
  });
  it("pins each replay and stops a stale flush when the signed-in person changes", async () => {
    open();
    const first = deferred<{ seq: number }>();
    rpc.threads.send.mockReturnValueOnce(first.promise);
    await act(async () => {
      expect(await latest.sendMessage("one", [], "one")).toBe(true);
      expect(await latest.sendMessage("two", [], "two")).toBe(true);
    });
    network(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(pinned).toHaveBeenCalledWith("space", "sender");
    expect(rpc.threads.send).toHaveBeenCalledTimes(1);
    await act(async () => {
      notifyQueryUserChange("other");
      first.resolve({ seq: 1 });
      await first.promise;
      window.dispatchEvent(new Event("online"));
    });
    expect(rpc.threads.send).toHaveBeenCalledTimes(1);
    expect(latest.pendingSends).toEqual([]);
    expect(readOfflineDrafts({ ...scope, userId: "other" })).toEqual([]);
  });
  it("keeps drafts visible after a 401 and replays the original nonces after sign-in", async () => {
    vi.useFakeTimers();
    open();
    await act(async () => {
      await latest.sendMessage("one", [], "one");
      await latest.sendMessage("two", [], "two");
    });
    rpc.threads.send.mockRejectedValue({ status: 401 });
    network(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(rpc.threads.send).toHaveBeenCalledTimes(1);
    expect(latest.pendingSends).toMatchObject([
      { clientNonce: "one", offline: { sending: false, signInRequired: true } },
      { clientNonce: "two", offline: { sending: false, signInRequired: true } },
    ]);
    expect(readOfflineDrafts(scope)).toHaveLength(2);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(rpc.threads.send).toHaveBeenCalledTimes(1);
    act(() => notifyQueryUserChange(null));
    expect(latest.pendingSends).toEqual([]);
    rpc.threads.send.mockResolvedValueOnce({ seq: 1 }).mockResolvedValueOnce({ seq: 2 });
    act(() => notifyQueryUserChange(scope.userId));
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(rpc.threads.send.mock.calls.map(([payload]) => payload.clientNonce)).toEqual([
      "one",
      "one",
      "two",
    ]);
    expect(readOfflineDrafts(scope)).toEqual([]);
  });
  it("recovers side chat drafts only in the original Space and side chat and permits an explicit retry while offline", async () => {
    open("side");
    await act(async () => {
      expect(await latest.sendMessage("question", [], "nonce")).toBe(true);
    });
    remount();
    expect(latest.pendingSends).toEqual([]);
    fixture.me = { ...scope, spaceId: "other" } as Me;
    remount({ sideThreadId: "side" });
    expect(latest.pendingSends).toEqual([]);
    open("side");
    expect(latest.pendingSends).toMatchObject([
      { text: "question", threadId: "side", state: "queued" },
    ]);
    rpc.threads.send.mockResolvedValue({ seq: 11 });
    await act(async () => latest.pendingSends[0]!.offline!.retry());
    expect(rpc.threads.send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "question",
        sideThreadId: "side",
        expectedThreadId: "side",
        clientNonce: "nonce",
      }),
    );
    expect(latest.pendingSends).toMatchObject([{ state: "accepted", acceptedSeq: 11 }]);
    expect(readOfflineDrafts({ ...scope, sideThreadId: "side" })).toEqual([]);
  });
  it("keeps a refusal in its own chat until explicit discard", async () => {
    open();
    await act(async () => {
      await latest.sendMessage("question", [], "refused");
    });
    switchChat("bot-2");
    rpc.threads.send.mockRejectedValue(new Error("refused"));
    network(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(latest.sendError).toBeNull();
    remount();
    switchChat("bot-1");
    expect(latest.pendingSends).toMatchObject([
      { threadKey: "bot-1", text: "question", offline: { error: expect.any(String) } },
    ]);
    act(() => latest.pendingSends[0]!.offline!.discard());
    expect(readOfflineDrafts(scope)).toEqual([]);
    expect(latest.pendingSends).toEqual([]);
  });
  it("bounds transport retries without an online event and keeps the nonce", async () => {
    open();
    network(true);
    vi.useFakeTimers();
    rpc.threads.send.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(async () => {
      expect(await latest.sendMessage("question", [], "retry")).toBe(true);
    });
    for (const delay of [2000, 2000, 5000, 15000, 60000]) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(delay);
      });
    }
    expect(rpc.threads.send).toHaveBeenCalledTimes(5);
    expect(latest.pendingSends[0]?.offline?.error).toBeTruthy();
    rpc.threads.send.mockResolvedValue({ seq: 2 });
    await act(async () => latest.pendingSends[0]!.offline!.retry());
    expect(rpc.threads.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ clientNonce: "retry" }),
    );
    expect(latest.pendingSends).toMatchObject([{ state: "accepted", acceptedSeq: 2 }]);
  });
  it("keeps an attachment in the composer and skips uploading without a network", async () => {
    open();
    act(() => {
      latest.onAttachmentPick([new File(["a"], "note.txt")]);
    });
    await act(async () => {
      expect(await latest.sendMessage("draft", [], "files")).toBe(false);
    });
    expect(uploadArtifactFile).not.toHaveBeenCalled();
    expect(latest.activePendingAttachments).toHaveLength(1);
    expect(latest.sendError).toContain("No internet connection");
    expect(readOfflineDrafts(scope)).toEqual([]);
  });
});
