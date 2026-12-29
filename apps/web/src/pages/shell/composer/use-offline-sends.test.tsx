// @vitest-environment jsdom
import type { Bot, Me, ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import { deferred, flush as flushTimer } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {rpc, latest, navigate, root,Harness,switchChat,botsRef,pageSession,activeChat,uploadArtifactFile,fixture,remount,pinned} from "./composer-actions.test-support";
import {notifyQueryUserChange} from "../../../lib/query/query-user";
import {readOfflineDrafts} from "../../../lib/composer/offline-drafts";
it("queues plain text while offline and sends it once with the same nonce when online returns", async () => {
  fixture.me = {userId:"sender",spaceId:"space"} as Me;
  fixture.activeSnapshot = {botId:"bot-1",threadId:"shown",messages:[]} as unknown as ThreadSnapshot;
  act(()=>root.render(<Harness/>));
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
    expect(latest.pendingSends).toMatchObject([{state:"accepted",acceptedSeq:1}]);
    expect(latest.sentRunIds.current.has("run-1")).toBe(true);
  } finally {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: originalOnLine });
  }
});
