// @vitest-environment jsdom
import type { LiveThreadSnapshot } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useChatSuggestions } from "./use-chat-suggestions.js";

const messages: LiveThreadSnapshot["messages"] = [
  {
    id: "request",
    seq: 1,
    author: { id: "sender", name: "Mây" },
    role: "user",
    blocks: [{ kind: "text", text: "So sánh hai phương án giao hàng." }],
  },
  {
    id: "reply",
    seq: 2,
    runId: "run",
    role: "bot",
    botId: "bot",
    blocks: [
      { kind: "text", text: "Giao trong ngày mất 30 phút, còn giao liên tỉnh mất khoảng 2 ngày." },
    ],
  },
];
const suggestions = ["Làm bảng gửi sếp", "Tính cả phí giao hàng?"];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function fixture() {
  const container = document.createElement("div");
  const root = createRoot(container);
  const snapshot: LiveThreadSnapshot = {
    threadId: "thread",
    botId: "bot",
    run: null,
    olderCursor: null,
    messages: messages.map((message) => ({ ...message, createdAt: new Date().toISOString() })),
  };
  const get = vi.fn(async () => suggestions);
  const feedback = vi.fn(async () => ({ disabled: false }));
  const props = {
    snapshot,
    paused: false,
    enabled: true,
    foreground: true,
    meId: "sender",
    canRequest: () => true,
    get,
    feedback,
    onDisabled: () => {},
  };
  let view: ReturnType<typeof useChatSuggestions>;
  function View(input: Parameters<typeof useChatSuggestions>[0]) {
    view = useChatSuggestions(input);
    return (
      <button type="button" onClick={view.choose}>
        {view.suggestions?.join(",") ?? "no suggestions"}
      </button>
    );
  }
  return {
    snapshot,
    get,
    feedback,
    container,
    render: async (change?: Partial<typeof props>) => {
      Object.assign(props, change);
      await act(async () => root.render(<View {...props} />));
    },
    unmount: () => act(() => root.unmount()),
  };
}

it("waits for the foreground and skips a chat with text in the draft", async () => {
  const v = fixture();
  try {
    await v.render({ foreground: false });
    await v.render({ foreground: true, paused: true });
    expect(v.get).not.toHaveBeenCalled();
    await v.render({ paused: false });
    expect(v.container.textContent).toContain(suggestions[0]);
    await v.render({ paused: true });
    expect(v.container.textContent).toBe("no suggestions");
    expect(v.get).toHaveBeenCalledTimes(1);
  } finally {
    v.unmount();
  }
});

it("ignores a delayed response after typing and does not ask again for that reply", async () => {
  const v = fixture();
  const later = deferred<string[]>();
  v.get.mockReturnValueOnce(later.promise);
  try {
    await v.render();
    await v.render({ paused: true });
    await act(async () => later.resolve(suggestions));
    await v.render({ paused: false });
    expect(v.container.textContent).toBe("no suggestions");
    expect(v.get).toHaveBeenCalledTimes(1);
    expect(v.feedback).not.toHaveBeenCalled();
  } finally {
    v.unmount();
  }
});

it("counts a displayed offer once on the next message", async () => {
  const v = fixture();
  try {
    await v.render();
    await v.render({
      snapshot: {
        ...v.snapshot,
        messages: [
          ...v.snapshot.messages,
          { ...v.snapshot.messages[0]!, id: "next-message", seq: 3 },
        ],
      },
    });
    expect(v.container.textContent).toBe("no suggestions");
    expect(v.feedback).toHaveBeenCalledExactlyOnceWith({
      threadId: "thread",
      messageId: "reply",
      used: false,
    });
  } finally {
    v.unmount();
  }
});

it("counts a tap once and removes the offer", async () => {
  const v = fixture();
  try {
    await v.render();
    await act(async () => v.container.querySelector("button")?.click());
    expect(v.container.textContent).toBe("no suggestions");
    expect(v.feedback).toHaveBeenCalledExactlyOnceWith({
      threadId: "thread",
      messageId: "reply",
      used: true,
    });
  } finally {
    v.unmount();
  }
});

it("requires a reply addressed to one bot for a group suggestion", async () => {
  const v = fixture();
  const group = { ...v.snapshot, botId: undefined, groupId: "group" };
  try {
    await v.render({ snapshot: group });
    expect(v.get).not.toHaveBeenCalled();
    const [request, response] = group.messages;
    await v.render({
      snapshot: {
        ...group,
        messages: [
          { ...response!, id: "prior-reply", seq: 0 },
          { ...request!, replyToMessageId: "prior-reply" },
          response!,
        ],
      },
    });
    expect(v.container.textContent).toContain(suggestions[0]);
  } finally {
    v.unmount();
  }
});
