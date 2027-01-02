// @vitest-environment ctrl-dom

import type { Me, ThreadMessage, ThreadSnapshot } from "@rakazo/contracts";
import { THREAD_MESSAGE_TEXT_MAX_LENGTH } from "@rakazo/contracts";
import { deferred, flush as flushTimer } from "@rakazo/core/test-async";
import { sendRaces } from "@rakazo/core/test-send";
import { act } from "react";
import { expect, it, vi } from "vitest";
import {
  clearComposerDrafts,
  composerHoldsUnsavedWork,
  forgetUnsavedDrafts,
} from "../../../lib/composer/composer-draft";
import {
  activeChat,
  fixture,
  Harness,
  latest,
  navigate,
  pageSession,
  root,
  rpc,
  switchChat,
  uploadArtifactFile,
} from "./composer-actions.test-support";

async function flush() {
  await act(async () => {
    for (let i = 0; i < 20; i++) await flushTimer();
  });
}

it.each([undefined, 1, 8])(
  "uses the server attachment count with a fallback (%s)",
  (maxAttachmentsPerMessage) => {
    fixture.me = { maxAttachmentsPerMessage } as Me;
    act(() => root.render(<Harness />));
    const files = Array.from(
      { length: 9 },
      (_, i) => new File(["a"], `${i}.txt`, { type: "text/plain" }),
    );
    act(() => {
      latest.onAttachmentPick(files);
    });
    const limit = maxAttachmentsPerMessage ?? 4;
    expect(latest.activePendingAttachments).toHaveLength(limit);
    expect(latest.attachmentNotice).toContain(`max ${limit} attachments`);
  },
);

it("warns about the current computer limit and keeps chat attachments available", () => {
  fixture.activeSnapshot = {
    computer: { botId: activeChat, maxFileBytes: 8 * 1024 * 1024 },
  } as ThreadSnapshot;
  const file = new File([new Uint8Array(8 * 1024 * 1024 + 1)], "sample.txt", {
    type: "text/plain",
  });
  act(() => void latest.onAttachmentPick([file]));
  expect(latest.activePendingAttachments).toHaveLength(1);
  expect(latest.attachmentNotice).toContain("8 MiB");
  switchChat("bot-2");
  expect(latest.attachmentNotice).toBeNull();
  switchChat("bot-1");
  act(() => latest.removeAttachment(latest.activePendingAttachments[0]!));
  expect(latest.attachmentNotice).toBeNull();
});

it("removes only the picked attachment when name, size and date match another", () => {
  // Two picks of equal metadata used to derive the same id, so removing one dropped both.
  const fileA = new File(["a"], "a.txt", { type: "text/plain", lastModified: 100 });
  const fileB = new File(["b"], "a.txt", { type: "text/plain", lastModified: 100 });
  act(() => void latest.onAttachmentPick([fileA]));
  act(() => void latest.onAttachmentPick([fileB]));
  const first = latest.activePendingAttachments[0]!;
  const second = latest.activePendingAttachments[1]!;
  expect(first.id).not.toBe(second.id);
  act(() => latest.removeAttachment(first));
  expect(latest.activePendingAttachments).toEqual([second]);
});

it("pins both upload and message to the thread the user saw", async () => {
  fixture.activeSnapshot = {
    botId: "bot-1",
    threadId: "shown-1",
    messages: [],
  } as unknown as ThreadSnapshot;
  act(() => root.render(<Harness />));
  vi.mocked(uploadArtifactFile).mockResolvedValue({ id: "art-1" });
  rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1" });
  act(() => void latest.onAttachmentPick([new File(["a"], "a.txt", { type: "text/plain" })]));
  await act(async () => {
    await latest.sendMessage("hello", [], "nonce");
  });
  expect(vi.mocked(uploadArtifactFile).mock.calls[0]?.[2]).toMatchObject({
    expectedThreadId: "shown-1",
  });
  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({ expectedThreadId: "shown-1", artifactIds: ["art-1"] }),
  );
});

it("keeps an attachment added while a send is in flight", async () => {
  const fileA = new File(["a"], "a.txt", { type: "text/plain" });
  const fileB = new File(["b"], "b.txt", { type: "text/plain" });
  vi.mocked(uploadArtifactFile).mockImplementation(async (_target, _file, meta) => ({
    id: `artifact-${meta.name}`,
  }));
  let finishSend!: () => void;
  rpc.threads.send.mockReturnValue(
    new Promise((resolve) => {
      finishSend = () => resolve({ runId: "run-1", taskId: "task-1" });
    }),
  );
  act(() => void latest.onAttachmentPick([fileA]));

  let sent!: Promise<boolean>;
  act(() => {
    sent = latest.sendMessage("", [], "nonce-1");
  });
  await flush();
  act(() => void latest.onAttachmentPick([fileB]));
  // Only the file going out is locked; one picked after can still be removed.
  expect(latest.activePendingAttachments.map((pending) => pending.sending)).toEqual([
    true,
    undefined,
  ]);
  finishSend();
  await act(async () => void (await sent));

  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({ artifactIds: ["artifact-a.txt"] }),
  );
  expect(latest.activePendingAttachments.map((pending) => pending.file)).toEqual([fileB]);
});

it("discards a deleted chat's attachments with their previews and unsaved-work flag", () => {
  const file = new File(["a"], "photo.png", { type: "image/png" });
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview-a");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  try {
    act(() => void latest.onAttachmentPick([file]));
    expect(composerHoldsUnsavedWork()).toBe(true);
    forgetUnsavedDrafts({ botId: "bot-1" });
    act(() => latest.discardThreadAttachments("bot-1"));
    act(() => void latest.onAttachmentPick([file]));
    expect(latest.activePendingAttachments).toEqual([]);
    expect(revoke).toHaveBeenCalledWith("blob:preview-a");
    expect(composerHoldsUnsavedWork()).toBe(false);
  } finally {
    clearComposerDrafts();
    create.mockRestore();
    revoke.mockRestore();
  }
});

it("keeps an attachment and its preview when the chat is archived and restored", () => {
  const file = new File(["a"], "photo.png", { type: "image/png" });
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview-a");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  try {
    act(() => void latest.onAttachmentPick([file]));
    // Archiving drops the chat from the active roster and restore brings the
    // same id back. The roster-driven cleanup used to discard the file here;
    // only a confirmed deletion may.
    act(() => root.render(<Harness extras={{ rosterChatIds: new Set() }} />));
    switchChat("bot-2");
    switchChat("bot-1");
    const restored = latest.activePendingAttachments;
    expect(restored.map((pending) => pending.file)).toEqual([file]);
    expect(restored[0]!.previewUrl).toBe("blob:preview-a");
    expect(revoke).not.toHaveBeenCalled();
    expect(composerHoldsUnsavedWork()).toBe(true);
  } finally {
    create.mockRestore();
    revoke.mockRestore();
  }
});

it("previews only the images a browser shows inline", () => {
  const photo = new File(["a"], "photo.png", { type: "image/png" });
  const heic = new File(["a"], "IMG_0001.heic", { type: "image/heic" });
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview-a");
  try {
    act(() => void latest.onAttachmentPick([photo, heic]));
    expect(latest.activePendingAttachments.map((pending) => pending.previewUrl)).toEqual([
      "blob:preview-a",
      undefined,
    ]);
    expect(create).toHaveBeenCalledOnce();
  } finally {
    create.mockRestore();
  }
});

it("keeps unsent attachments when switching chats and back", () => {
  const file = new File(["a"], "photo.png", { type: "image/png" });
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview-a");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  try {
    act(() => void latest.onAttachmentPick([file]));
    const preview = latest.activePendingAttachments[0]!.previewUrl;
    expect(preview).toBe("blob:preview-a");
    switchChat("bot-2");
    expect(latest.activePendingAttachments).toEqual([]);
    switchChat("bot-1");
    const restored = latest.activePendingAttachments;
    expect(restored.map((pending) => pending.file)).toEqual([file]);
    expect(restored[0]!.previewUrl).toBe("blob:preview-a");
    expect(revoke).not.toHaveBeenCalled();
  } finally {
    create.mockRestore();
    revoke.mockRestore();
  }
});

it("does not send another chat's attachments from the open chat", async () => {
  const file = new File(["a"], "a.txt", { type: "text/plain" });
  act(() => void latest.onAttachmentPick([file]));
  switchChat("bot-2");
  rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1" });
  await act(async () => {
    await latest.sendMessage("hello", [], "nonce-2");
  });
  expect(rpc.artifacts.create).not.toHaveBeenCalled();
  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({ text: "hello", artifactIds: undefined }),
  );
  switchChat("bot-1");
  expect(latest.activePendingAttachments.map((pending) => pending.file)).toEqual([file]);
});

it("keeps files picked in a bot's private chat out of its shared chat", async () => {
  const file = new File(["a"], "a.txt", { type: "text/plain" });
  fixture.activeSnapshot = {
    botId: "bot-1",
    threadId: "private-1",
    messages: [],
  } as unknown as ThreadSnapshot;
  act(() => root.render(<Harness />));
  act(() => void latest.onAttachmentPick([file]));
  fixture.activeSnapshot = {
    botId: "bot-1",
    threadId: "shared-1",
    messages: [],
  } as unknown as ThreadSnapshot;
  act(() => root.render(<Harness />));
  expect(latest.activePendingAttachments).toEqual([]);
  rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1" });
  await act(async () => {
    await latest.sendMessage("hello", [], "nonce-2");
  });
  expect(rpc.artifacts.create).not.toHaveBeenCalled();
  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({ artifactIds: undefined, expectedThreadId: "shared-1" }),
  );
  fixture.activeSnapshot = {
    botId: "bot-1",
    threadId: "private-1",
    messages: [],
  } as unknown as ThreadSnapshot;
  act(() => root.render(<Harness />));
  expect(latest.activePendingAttachments.map((pending) => pending.file)).toEqual([file]);
});

it("drops a reply picked in a bot's private chat when the bot moves to its shared chat", () => {
  fixture.activeSnapshot = {
    botId: "bot-1",
    threadId: "private-1",
    messages: [replyCandidate("m-1")],
  } as unknown as ThreadSnapshot;
  act(() => root.render(<Harness />));
  act(() => latest.replyToMessage(replyCandidate("m-1")));
  expect(latest.replyTarget).not.toBeNull();
  fixture.activeSnapshot = {
    botId: "bot-1",
    threadId: "shared-1",
    messages: [],
  } as unknown as ThreadSnapshot;
  act(() => root.render(<Harness />));
  expect(latest.replyTarget).toBeNull();
});

const digest = { kind: "routine" as const, id: "routine-1", name: "digest" };
const review = { kind: "routine" as const, id: "routine-2", name: "review" };

async function send(text: string, mentions: (typeof digest)[]) {
  let accepted!: boolean;
  await act(async () => {
    accepted = await latest.sendMessage(text, mentions, "nonce-1");
  });
  return accepted;
}

it("sends text and routines as one request and gives the draft back when it fails", async () => {
  // Before, the routines ran on their own first, so a failed text send could not be retried.
  rpc.routines.testRun.mockResolvedValue({ runId: "routine-run" });
  rpc.threads.send.mockRejectedValue(new Error("offline"));
  rpc.threads.sendWithRoutines.mockRejectedValue(new Error("offline"));

  expect(await send("@digest @review and the notes", [digest, review])).toBe(false);

  expect(rpc.routines.testRun).not.toHaveBeenCalled();
  expect(rpc.threads.send).not.toHaveBeenCalled();
  expect(rpc.threads.sendWithRoutines).toHaveBeenCalledTimes(1);
  expect(rpc.threads.sendWithRoutines).toHaveBeenCalledWith(
    expect.objectContaining({
      botId: "bot-1",
      clientNonce: "nonce-1",
      routineIds: ["routine-1", "routine-2"],
      text: expect.stringContaining("and the notes"),
    }),
  );
});

it("clears the draft once the send with routines is accepted", async () => {
  rpc.threads.sendWithRoutines.mockResolvedValue({
    routineRunIds: ["routine-run"],
    send: { runId: "run-1", taskId: "task-1", seq: 1 },
  });

  expect(await send("@digest and the notes", [digest])).toBe(true);
  expect(rpc.threads.sendWithRoutines).toHaveBeenCalledTimes(1);
});

it("runs routines without text in one request", async () => {
  rpc.routines.testRun.mockImplementation(async ({ routineId }: { routineId: string }) => {
    if (routineId === review.id) throw new Error("offline");
    return { runId: "routine-run" };
  });
  rpc.threads.sendWithRoutines.mockRejectedValueOnce(new Error("offline"));

  expect(await send("@digest @review", [digest, review])).toBe(false);
  expect(rpc.routines.testRun).not.toHaveBeenCalled();
  expect(rpc.threads.sendWithRoutines).toHaveBeenCalledWith({
    botId: "bot-1",
    clientNonce: "nonce-1",
    routineIds: ["routine-1", "routine-2"],
  });

  rpc.threads.sendWithRoutines.mockResolvedValueOnce({ routineRunIds: ["a", "b"] });
  expect(await send("@digest @review", [digest, review])).toBe(true);
  expect(rpc.threads.send).not.toHaveBeenCalled();
});

it("counts a routines-only send as sent when its follow-up refresh fails", async () => {
  rpc.threads.sendWithRoutines.mockResolvedValue({ routineRunIds: ["routine-run"] });
  // The routine is already running; only the thread read that follows the send fails.
  fixture.refreshThread = () => Promise.reject(new TypeError("Failed to fetch"));

  expect(await send("@digest", [digest])).toBe(true);

  expect(latest.sendError).toBeNull();
});

it("opens a mentioned group without running anything", async () => {
  const team = { kind: "group" as const, id: "group-2", name: "Team" };
  let accepted!: boolean;
  await act(async () => {
    accepted = await latest.sendMessage("@Team", [team], "nonce-1");
  });

  expect(accepted).toBe(true);
  expect(navigate).toHaveBeenCalledWith("/app/g/group-2");
  expect(rpc.threads.sendWithRoutines).not.toHaveBeenCalled();
  expect(rpc.threads.send).not.toHaveBeenCalled();
});

it("blocks writes through a group mention during Stop but still allows navigation", async () => {
  const team = { kind: "group" as const, id: "group-2", name: "Team" };
  const stop = deferred<unknown>();
  rpc.threads.stop.mockReturnValue(stop.promise);
  switchChat("bot-1", team.id);
  act(() => void latest.stopRun());
  switchChat("bot-1");
  await act(async () => {
    expect(await latest.sendMessage("@Team hello", [team], "nonce-1")).toBe(false);
  });
  expect(latest.sendError).toBeTruthy();
  expect(rpc.threads.send).not.toHaveBeenCalled();
  await act(async () => {
    expect(await latest.sendMessage("@Team", [team], "nonce-2")).toBe(true);
  });
  expect(navigate).toHaveBeenCalledWith("/app/g/group-2");
  stop.resolve({});
  await flush();
  rpc.threads.send.mockResolvedValue({ runId: "run-1" });
  await act(async () => {
    expect(await latest.sendMessage("@Team hello", [team], "nonce-1")).toBe(true);
  });
});

it("reserves the destination of a group mention until the send settles", async () => {
  const team = { kind: "group" as const, id: "group-2", name: "Team" };
  const send = deferred<unknown>();
  rpc.threads.send.mockReturnValueOnce(send.promise);
  act(() => void latest.sendMessage("@Team hello", [team], "nonce-1"));
  switchChat("bot-2");
  await act(async () => {
    expect(await latest.sendMessage("@Team again", [team], "nonce-2")).toBe(false);
    expect(await latest.sendMessage("@Team", [team], "nonce-3")).toBe(true);
  });
  switchChat("bot-2", team.id);
  expect(latest.sending).toBe(true);
  expect(await latest.sendMessage("Next", [], "nonce-4")).toBe(false);
  expect(rpc.threads.send).toHaveBeenCalledTimes(1);
  send.reject(new Error("offline"));
  await flush();
  expect(latest.sending).toBe(false);
  switchChat("bot-1");
  expect(latest.sending).toBe(false);
});

it.each(["bot-2", "bot-1"])(
  "keeps the selected chat %s when a group send finishes late",
  async (selectedChat) => {
    const team = { kind: "group" as const, id: "group-2", name: "Team" };
    const response = deferred<{ runId: string; taskId: string; seq: number }>();
    rpc.threads.send.mockReturnValueOnce(response.promise);
    let submitted!: Promise<boolean>;
    act(() => {
      submitted = latest.sendMessage("@Team hi all", [team], "nonce-1");
    });
    expect(rpc.threads.send).toHaveBeenCalledWith(expect.objectContaining({ groupId: "group-2" }));
    switchChat("bot-2");
    if (selectedChat !== "bot-2") switchChat(selectedChat);
    await act(async () => {
      response.resolve({ runId: "run-1", taskId: "task-1", seq: 1 });
      expect(await submitted).toBe(true);
    });
    expect(navigate).not.toHaveBeenCalled();
  },
);

it("asks the chat to follow on submit, before the send lands", async () => {
  let finishSend!: () => void;
  rpc.threads.send.mockReturnValue(
    new Promise((resolve) => {
      finishSend = () => resolve({ runId: "run-1", taskId: "task-1" });
    }),
  );
  let sent!: Promise<boolean>;
  act(() => {
    sent = latest.sendMessage("hello", [], "nonce-1");
  });
  expect(latest.sentCount).toBe(1);
  expect(latest.pendingSendBotId).toBe("bot-1");
  finishSend();
  await act(async () => void (await sent));
  expect(latest.sentCount).toBe(1);
  expect(latest.pendingSendBotId).toBeUndefined();
  expect(latest.sentRunIds.current.has("run-1")).toBe(true);

  rpc.threads.sendWithRoutines.mockResolvedValue({ routineRunIds: ["routine-run"] });
  expect(await send("@digest", [digest])).toBe(true);
  expect(rpc.threads.sendWithRoutines).toHaveBeenCalledWith(
    expect.not.objectContaining({ text: expect.anything() }),
  );
  expect(latest.sentCount).toBe(2);
});

it("names the open page only on text the chat itself sends", async () => {
  pageSession.dock.set({ page: { id: "p1", title: "Sales" } });
  const team = { kind: "group" as const, id: "group-2", name: "Team" };
  rpc.threads.sendWithRoutines.mockResolvedValue({ routineRunIds: ["routine-run"] });
  rpc.threads.send.mockResolvedValue(null);

  expect(await send("@digest", [digest])).toBe(true);
  expect(rpc.threads.sendWithRoutines).toHaveBeenLastCalledWith({
    botId: "bot-1",
    clientNonce: "nonce-1",
    routineIds: ["routine-1"],
  });
  await act(async () => void (await latest.sendMessage("@Team", [team], "nonce-2")));
  expect(navigate).toHaveBeenLastCalledWith("/app/g/group-2");
  expect(rpc.threads.send).not.toHaveBeenCalled();

  await act(async () => void (await latest.sendMessage("@Team hi all", [team], "nonce-3")));
  expect(rpc.threads.send).toHaveBeenLastCalledWith(
    expect.objectContaining({ groupId: "group-2", text: "hi all" }),
  );

  await send("bigger", []);
  expect(rpc.threads.send).toHaveBeenLastCalledWith(
    expect.objectContaining({ botId: "bot-1", text: "> [Sales](page:p1)\n\nbigger" }),
  );
  await send("@digest and notes", [digest]);
  expect(rpc.threads.sendWithRoutines).toHaveBeenLastCalledWith(
    expect.objectContaining({ botId: "bot-1", text: "> [Sales](page:p1)\n\nand notes" }),
  );
});

it("reuses an attachment's upload nonce across send retries", async () => {
  const file = new File(["a"], "a.txt", { type: "text/plain" });
  vi.mocked(uploadArtifactFile).mockResolvedValue({ id: "artifact-1" });
  rpc.threads.send.mockRejectedValueOnce(new Error("offline"));
  act(() => void latest.onAttachmentPick([file]));

  await act(async () => void (await latest.sendMessage("hello", [], "nonce-1")));
  // The failed send keeps its attachment; an edited draft retries under a new
  // send nonce and must still reach the artifact the first upload created.
  expect(await latest.sendMessage("hello again", [], "nonce-2")).toBe(true);

  expect(uploadArtifactFile).toHaveBeenCalledTimes(2);
  const firstCall = vi.mocked(uploadArtifactFile).mock.calls[0]![2];
  const retryCall = vi.mocked(uploadArtifactFile).mock.calls[1]![2];
  expect(firstCall.clientNonce).toBe(retryCall.clientNonce);
  expect(firstCall.clientNonce).toContain("bot-1");
  expect(rpc.threads.send).toHaveBeenLastCalledWith(
    expect.objectContaining({ artifactIds: ["artifact-1"] }),
  );
});

function replyCandidate(id: string): ThreadMessage {
  return { id, role: "user", blocks: [] } as unknown as ThreadMessage;
}

it("targets a saved running helper through the normal reply action", async () => {
  act(() =>
    latest.replyToMessage({
      ...replyCandidate("card"),
      role: "bot",
      blocks: [
        { kind: "subagent", agentId: "a", name: "Scout", task: "Find venues", status: "running" },
      ],
    }),
  );
  await act(async () => {
    await latest.sendMessage("For twelve", [], "nonce-1");
  });
  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({ replyToMessageId: "card", helperReply: true }),
  );
});

it("keeps a reply picked while an older message send is in flight", async () => {
  act(() => latest.replyToMessage(replyCandidate("m-1")));
  let finishSend!: () => void;
  rpc.threads.send.mockReturnValue(
    new Promise((resolve) => {
      finishSend = () => resolve({ runId: "run-1", taskId: "task-1" });
    }),
  );
  let sent!: Promise<boolean>;
  act(() => {
    sent = latest.sendMessage("hello", [], "nonce-1");
  });
  await flush();
  const pickedMeanwhile = replyCandidate("m-2");
  act(() => latest.addQuote(pickedMeanwhile, "picked while sending"));

  finishSend();
  await act(async () => void (await sent));

  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({ replyToMessageId: "m-1" }),
  );
  expect(latest.replyTarget).toBe(pickedMeanwhile);
});

it("keeps a reply picked while a routines-only send is in flight", async () => {
  act(() => latest.replyToMessage(replyCandidate("m-1")));
  let finishSend!: () => void;
  rpc.threads.sendWithRoutines.mockReturnValue(
    new Promise((resolve) => {
      finishSend = () => resolve({ routineRunIds: ["routine-run"] });
    }),
  );
  let sent!: Promise<boolean>;
  act(() => {
    sent = latest.sendMessage("@digest", [digest], "nonce-1");
  });
  await flush();
  const pickedMeanwhile = replyCandidate("m-2");
  act(() => latest.replyToMessage(pickedMeanwhile));

  finishSend();
  await act(async () => void (await sent));

  expect(latest.replyTarget).toBe(pickedMeanwhile);
});

it("clears the reply a finished send used when no newer one was picked", async () => {
  act(() => latest.replyToMessage(replyCandidate("m-1")));
  rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1" });

  await act(async () => void (await latest.sendMessage("hello", [], "nonce-1")));

  expect(latest.replyTarget).toBeNull();
});

it("keeps a newer excerpt of the same message picked while its older send is in flight", async () => {
  const message = replyCandidate("m-1");
  act(() => latest.addQuote(message, "first excerpt"));
  let finishSend!: () => void;
  rpc.threads.send.mockReturnValue(
    new Promise((resolve) => {
      finishSend = () => resolve({ runId: "run-1", taskId: "task-1" });
    }),
  );
  let sent!: Promise<boolean>;
  act(() => {
    sent = latest.sendMessage("hello", [], "nonce-1");
  });
  await flush();
  // A pick from the same message while the send is in flight is for the next reply.
  act(() => latest.addQuote(message, "second excerpt"));

  finishSend();
  await act(async () => void (await sent));

  expect(latest.replyTarget).toBe(message);
  expect(latest.replyQuotes.map((quote) => quote.text)).toEqual(["second excerpt"]);
});

it("clears a reply re-picked as a fresh object after a thread refresh", async () => {
  act(() => latest.replyToMessage(replyCandidate("m-1")));
  // A thread refresh replaces the message objects; picking the same message
  // again arms a fresh object with the same id and quote.
  fixture.activeSnapshot = { messages: [replyCandidate("m-1")] } as ThreadSnapshot;
  act(() => root.render(<Harness />));
  act(() => latest.replyToMessage(replyCandidate("m-1")));
  rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1" });

  await act(async () => void (await latest.sendMessage("hello", [], "nonce-1")));

  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({ replyToMessageId: "m-1" }),
  );
  expect(latest.replyTarget).toBeNull();
});

it("counts quote comments against the message limit before sending", async () => {
  act(() => latest.addQuote(replyCandidate("m-1"), "excerpt"));
  act(() => latest.setQuoteComment(0, "why?"));
  await act(async () => {
    expect(
      await latest.sendMessage("a".repeat(THREAD_MESSAGE_TEXT_MAX_LENGTH), [], "nonce-1"),
    ).toBe(false);
  });
  expect(rpc.threads.send).not.toHaveBeenCalled();
  expect(latest.pendingSends).toEqual([]);
  expect(latest.replyQuotes[0]?.comment).toBe("why?");
});

it("sends a reply made only of quotes, each with its comment", async () => {
  act(() => latest.addQuote(replyCandidate("m-1"), "first excerpt"));
  act(() => latest.addQuote(replyCandidate("m-2"), "second excerpt"));
  act(() => latest.setQuoteComment(1, " why? "));
  rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1" });

  await act(async () => void (await latest.sendMessage("", [], "nonce-1")));

  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({
      text: undefined,
      replyToMessageId: undefined,
      replyQuotes: [
        { messageId: "m-1", text: "first excerpt" },
        { messageId: "m-2", text: "second excerpt", comment: "why?" },
      ],
    }),
  );
  expect(latest.replyTarget).toBeNull();
});

it("starts the quotes over when a passage comes from another chat", () => {
  act(() => latest.addQuote(replyCandidate("m-1"), "first excerpt"));
  act(() => latest.setQuoteComment(0, "why?"));
  act(() => latest.addQuote({ ...replyCandidate("m-2"), threadId: "t-other" }, "elsewhere"));

  expect(latest.replyQuotes.map((quote) => quote.message.id)).toEqual(["m-2"]);
});

it("shows a reply made only of quotes at once", () => {
  rpc.threads.send.mockReturnValue(deferred().promise);
  fixture.activeSnapshot = { threadId: "t-1", messages: [] } as unknown as ThreadSnapshot;
  act(() => latest.addQuote(replyCandidate("m-1"), "first excerpt"));
  act(() => void latest.sendMessage("", [], "nonce-1"));

  expect(latest.transcriptProps.transcript?.messages).toEqual([
    expect.objectContaining({
      id: "pending:nonce-1",
      blocks: [],
      replyQuotes: [{ messageId: "m-1", quote: "first excerpt" }],
    }),
  ]);
});

function failedReply(runId: string): ThreadSnapshot {
  return {
    run: {
      id: runId,
      status: "failed",
      trigger: "user",
      userId: "user-1",
      error: "terminated",
      retryable: true,
    },
  } as ThreadSnapshot;
}

function pendingRetry() {
  const retry = deferred<{ runId: string }>();
  rpc.threads.retry.mockReturnValue(retry.promise);
  return retry.reject;
}

it("offers no retry anywhere while one is in flight, then offers another chat's", async () => {
  fixture.me = { userId: "user-1" } as Me;
  fixture.activeSnapshot = failedReply("run-1");
  act(() => root.render(<Harness />));
  const reject = pendingRetry();
  act(() => void latest.retryRun?.());
  expect(latest.retryRun).toBeUndefined();

  fixture.activeSnapshot = failedReply("run-2");
  switchChat("bot-2");
  expect(latest.retryRun).toBeUndefined();
  reject(new Error("Conflict"));
  await flush();
  expect(latest.retryRun).toBeDefined();
  rpc.threads.retry.mockResolvedValue({ runId: "run-3" });
  act(() => void latest.retryRun?.());
  expect(rpc.threads.retry).toHaveBeenLastCalledWith({ botId: "bot-2", runId: "run-2" });
});

it("drops a late retry error once a newer failure is on screen", async () => {
  fixture.me = { userId: "user-1" } as Me;
  fixture.activeSnapshot = failedReply("run-1");
  act(() => root.render(<Harness />));
  const reject = pendingRetry();
  act(() => void latest.retryRun?.());

  fixture.activeSnapshot = failedReply("run-2");
  act(() => root.render(<Harness />));
  reject(new Error("Conflict"));
  await flush();
  expect(latest.sendError).toBeNull();
  expect(latest.displayedRunErrorId).toBe("run-2");
});

it("shows a retry error for the failure still on screen", async () => {
  fixture.me = { userId: "user-1" } as Me;
  fixture.activeSnapshot = failedReply("run-1");
  act(() => root.render(<Harness />));
  const reject = pendingRetry();
  act(() => void latest.retryRun?.());
  reject(new Error("Conflict"));
  await flush();
  expect(latest.sendError).toBeTruthy();
  expect(latest.retryRun).toBeUndefined();
});

it("holds the retry while a new message is sending", async () => {
  fixture.me = { userId: "user-1" } as Me;
  fixture.activeSnapshot = failedReply("run-1");
  const send = deferred<unknown>();
  rpc.threads.send.mockReturnValue(send.promise);
  act(() => root.render(<Harness />));
  expect(latest.retryRun).toBeDefined();
  act(() => void latest.sendMessage("Never mind.", [], "nonce-retry"));
  await flush();
  expect(latest.retryRun).toBeUndefined();
});

it("keeps a send in one chat from blocking another", async () => {
  const send = deferred<unknown>();
  rpc.threads.send.mockReturnValueOnce(send.promise).mockResolvedValue({ runId: "run-2" });
  act(() => void latest.sendMessage("First", [], "nonce-a"));
  await flush();
  expect(latest.sending).toBe(true);

  switchChat("bot-2");
  expect(latest.sending).toBe(false);
  let accepted!: boolean;
  await act(async () => {
    accepted = await latest.sendMessage("Second", [], "nonce-b");
  });
  expect(accepted).toBe(true);
  expect(rpc.threads.send).toHaveBeenLastCalledWith(expect.objectContaining({ botId: "bot-2" }));

  switchChat("bot-1");
  expect(latest.sending).toBe(true);
  // The other chat's finished send leaves this one's reply awaited for read-aloud.
  expect(latest.pendingSendBotId).toBe("bot-1");
  send.resolve({ runId: "run-1" });
  await flush();
  expect(latest.sending).toBe(false);
});

it("refuses a send while the chat's stop is out", async () => {
  const stop = deferred<unknown>();
  rpc.threads.stop.mockReturnValue(stop.promise);
  act(() => void latest.stopRun());
  expect(latest.stopping).toBe(true);
  let accepted!: boolean;
  await act(async () => {
    accepted = await latest.sendMessage("Again", [], "nonce-stop");
  });
  expect(accepted).toBe(false);
  expect(rpc.threads.send).not.toHaveBeenCalled();
  stop.resolve({});
  await flush();
  expect(latest.stopping).toBe(false);
});

it.each(sendRaces)(
  "keeps one visible message with $name even if refresh fails",
  async ({ events }) => {
    const reply = deferred<{ runId: string; taskId: string; seq: number }>();
    rpc.threads.send.mockReturnValue(reply.promise);
    fixture.activeSnapshot = { threadId: "t-1", messages: [] } as unknown as ThreadSnapshot;
    fixture.refreshThread = () => Promise.reject(new Error("offline"));
    let sent!: Promise<boolean>;
    act(() => {
      sent = latest.sendMessage("hello there", [], "nonce-1");
    });
    const visible = () =>
      latest.transcriptProps.transcript?.messages ?? fixture.activeSnapshot?.messages;
    expect(visible()).toMatchObject([{ id: "pending:nonce-1", blocks: [{ text: "hello there" }] }]);
    for (const event of events) {
      if (event === "echo") {
        fixture.activeSnapshot = {
          ...fixture.activeSnapshot,
          messages: [
            {
              ...replyCandidate("stored"),
              threadId: "t-1",
              seq: 7,
              blocks: [{ kind: "text", text: "hello there" }],
            },
          ],
        };
        act(() => root.render(<Harness />));
      } else {
        reply.resolve({ runId: "run-1", taskId: "task-1", seq: 7 });
        await act(async () => void (await sent));
        await act(flushTimer);
      }
      expect(visible()).toMatchObject([{ blocks: [{ text: "hello there" }] }]);
    }
    expect(visible()?.[0]?.id).toBe("stored");
    expect(latest.pendingSends).toEqual([]);
  },
);

it("shows a pending reply inside the open chain without bringing in unrelated messages", async () => {
  const reply = deferred<{ runId: string; taskId: string; seq: number }>();
  rpc.threads.send.mockReturnValue(reply.promise);
  const parent = { ...replyCandidate("parent"), threadId: "t-1", seq: 0 };
  fixture.activeSnapshot = {
    botId: "bot-1",
    threadId: "t-1",
    messages: [parent, { ...parent, id: "unrelated", seq: 1 }],
  } as ThreadSnapshot;
  act(() => root.render(<Harness extras={{ chainReplyId: parent.id, chainMessages: [parent] }} />));
  let sent!: Promise<boolean>;
  act(() => {
    sent = latest.sendMessage("in the thread", [], "chain-reply");
  });
  expect(rpc.threads.send).toHaveBeenCalledWith(
    expect.objectContaining({ replyToMessageId: parent.id }),
  );
  expect(latest.transcriptProps.transcript?.messages.map(({ id }) => id)).toEqual([
    parent.id,
    "pending:chain-reply",
  ]);
  reply.resolve({ runId: "run-1", taskId: "task-1", seq: 2 });
  await act(async () => void (await sent));
});

it("keeps every send of a quick run pending", async () => {
  rpc.threads.send
    .mockResolvedValueOnce({ runId: "run-1", taskId: "task-1", seq: 1 })
    .mockResolvedValueOnce({ runId: "run-2", taskId: "task-2", seq: 2 });
  await act(async () => void (await latest.sendMessage("first", [], "nonce-1")));
  await act(async () => void (await latest.sendMessage("second", [], "nonce-2")));
  expect(latest.pendingSends.map((pending) => [pending.text, pending.acceptedSeq])).toEqual([
    ["first", 1],
    ["second", 2],
  ]);
});

it("drops a text send that fails", async () => {
  const reply = deferred<never>();
  rpc.threads.send.mockReturnValue(reply.promise);
  let sent!: Promise<boolean>;
  act(() => {
    sent = latest.sendMessage("hello there", [], "nonce-1");
  });
  expect(latest.pendingSends.map((pending) => pending.text)).toEqual(["hello there"]);

  reply.reject(new Error("offline"));
  await act(async () => void (await sent));
  expect(await sent).toBe(false);
  expect(latest.pendingSends).toEqual([]);
});

it("refuses text over the message limit before any request and keeps the draft", async () => {
  rpc.threads.send.mockResolvedValue({ runId: "run-1", taskId: "task-1" });
  let accepted!: boolean;
  await act(async () => {
    accepted = await latest.sendMessage("a".repeat(THREAD_MESSAGE_TEXT_MAX_LENGTH + 1), [], "n-1");
  });
  expect(accepted).toBe(false);
  expect(rpc.threads.send).not.toHaveBeenCalled();
  expect(latest.sendError).toBe("Messages can be up to 100,000 characters.");
  expect(latest.pendingSends).toEqual([]);

  await act(async () => {
    accepted = await latest.sendMessage("a".repeat(THREAD_MESSAGE_TEXT_MAX_LENGTH), [], "n-2");
  });
  expect(accepted).toBe(true);
  expect(rpc.threads.send).toHaveBeenCalledTimes(1);
});
