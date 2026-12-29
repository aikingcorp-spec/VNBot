// @vitest-environment jsdom
import type { Bot, Me, ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import { deferred, flush as flushTimer } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {rpc, latest, navigate, root,Harness,switchChat,botsRef,pageSession,activeChat,uploadArtifactFile,fixture,remount,pinned} from "./composer-actions.test-support";
import { loadPointAskUi } from "../point-ask/point-ask-lazy";
describe("in the Point and Ask window", () => {
  const sources = [
    { key: "k1", source: { app: "Mail", role: "message", label: "Invoice from Acme" } },
    {
      key: "k2",
      source: { app: "Maps", role: "region", label: "Selected area" },
      crop: "data:image/png;base64,iVBORw0KGgo=",
    },
  ] as const;

  async function mountPointAsk(shared = false) {
    fixture.me = { userId: "user-1", spaceId: "space-1" } as Me;
    botsRef.current = [
      {
        id: "bot-1",
        name: "Bot",
        color: "#123456",
        conversationMode: shared ? "shared" : "private",
        threadId: "thread-1",
      } as Bot,
    ];
    const bridge = {
      state: vi.fn(async () => ({ session: 3, phase: "composing", sources, botId: "bot-1" })),
      onState: vi.fn(() => () => undefined),
      setBots: vi.fn(async () => undefined),
      sent: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    };
    (window as { rakazoDesktop?: unknown }).rakazoDesktop = { pointAsk: bridge };
    remount();
    await act(async () => void (await loadPointAskUi()));
    return bridge;
  }

  afterEach(() => {
    delete (window as { rakazoDesktop?: unknown }).rakazoDesktop;
  });

  it("sends each pick as its own source, the crop as an attachment of the same send", async () => {
    const bridge = await mountPointAsk();
    await act(flushTimer);
    vi.mocked(uploadArtifactFile).mockResolvedValue({ id: "artifact-crop" });
    rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1" });

    expect(await latest.sendMessage("Which is closer?", [], "nonce-1")).toBe(true);

    const [target, file, meta, spaceId] = vi.mocked(uploadArtifactFile).mock.calls[0]!;
    expect(spaceId).toBe("space-1");
    expect(target).toEqual({ botId: "bot-1" });
    expect((file as Blob).type).toBe("image/png");
    expect(meta).toMatchObject({
      expectedThreadId: "thread-1",
      pointSource: "1",
      clientNonce: "point:thread-1:3:k2",
    });
    expect(rpc.threads.send).toHaveBeenCalledWith(
      expect.objectContaining({
        botId: "bot-1",
        text: "Which is closer?",
        artifactIds: ["artifact-crop"],
        pointSources: [
          sources[0].source,
          { ...sources[1].source, imageArtifactId: "artifact-crop" },
        ],
      }),
    );
    expect(bridge.sent).toHaveBeenCalledWith(3);
  });

  it("shows the panel exchange only in the chat it was sent to", async () => {
    await mountPointAsk();
    await act(flushTimer);
    vi.mocked(uploadArtifactFile).mockResolvedValue({ id: "artifact-crop" });
    rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1", seq: 7 });

    await act(async () => void (await latest.sendMessage("Which?", [], "nonce-1")));
    act(() => root.render(<Harness />));
    expect(latest.pointAsk?.since).toBe(7);
    switchChat("bot-2");
    expect(latest.pointAsk?.since).toBeNull();
  });

  it("blocks a shared chat before uploading anything", async () => {
    await mountPointAsk(true);
    await act(flushTimer);
    vi.mocked(uploadArtifactFile).mockResolvedValue({ id: "crop" });
    await act(async () => {
      expect(await latest.sendMessage("What?", [], "nonce")).toBe(false);
    });
    expect(uploadArtifactFile).not.toHaveBeenCalled();
    expect(rpc.threads.send).not.toHaveBeenCalled();
  });

  it("does not upload picks when the bot changes before send", async () => {
    await mountPointAsk();
    await act(flushTimer);
    switchChat("bot-2");
    await act(async () => {
      expect(await latest.sendMessage("Which?", [], "nonce")).toBe(false);
    });
    expect(uploadArtifactFile).not.toHaveBeenCalled();
    expect(rpc.threads.send).not.toHaveBeenCalled();
  });

  it.each(["chat", "user"])("does not send after the %s changes during upload", async (change) => {
    const bridge = await mountPointAsk();
    await act(flushTimer);
    const upload = deferred<{ id: string }>();
    vi.mocked(uploadArtifactFile).mockReturnValue(upload.promise);
    let pending!: Promise<boolean>;
    act(() => {
      pending = latest.sendMessage("What?", [], "nonce");
    });
    expect(uploadArtifactFile).toHaveBeenCalledOnce();
    if (change === "chat") switchChat("bot-2");
    else {
      fixture.me = { userId: "user-2", spaceId: "space-1" } as Me;
      act(() => root.render(<Harness />));
    }
    await act(async () => {
      upload.resolve({ id: "crop" });
      expect(await pending).toBe(false);
    });
    expect(rpc.threads.send).not.toHaveBeenCalled();
    expect(bridge.sent).not.toHaveBeenCalled();
  });

  it("keeps the picks on a failed send and reuses the crop's upload on retry", async () => {
    const bridge = await mountPointAsk();
    await act(flushTimer);
    vi.mocked(uploadArtifactFile).mockResolvedValue({ id: "artifact-crop" });
    rpc.threads.send.mockRejectedValueOnce(new Error("offline"));
    rpc.threads.send.mockResolvedValueOnce({ runId: "run-1", taskId: "task-1" });

    await act(async () => void (await latest.sendMessage("Which is closer?", [], "nonce-1")));
    expect(bridge.sent).not.toHaveBeenCalled();
    expect(await latest.sendMessage("Which is closer?", [], "nonce-2")).toBe(true);

    const nonces = vi.mocked(uploadArtifactFile).mock.calls.map((call) => call[2].clientNonce);
    expect(nonces).toHaveLength(2);
    expect(nonces[0]).toBe(nonces[1]);
    expect(bridge.sent).toHaveBeenCalledTimes(1);
  });

  it("leaves ordinary sends without screen sources", async () => {
    rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1" });
    expect(latest.pointAsk).toBeNull();
    expect(await latest.sendMessage("hello", [], "nonce-1")).toBe(true);
    expect(rpc.threads.send.mock.calls[0]![0].pointSources).toBeUndefined();
  });
});

