import { botReservesReplySlot, chatSuggestionExchange } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { parseChatSuggestions } from "./chat-suggestion-generation.js";
import { chatSuggestionPrompt } from "./chat-suggestions.prompt.js";

describe("chat suggestion exchange", () => {
  const request = {
    role: "user",
    blocks: [{ kind: "text" as const, text: "So sánh hai phương án." }],
  };
  const answer = {
    role: "bot",
    blocks: [
      {
        kind: "text" as const,
        text: "Phương án A giao trong ngày. Phương án B có thêm dịch vụ bảo hành.",
      },
    ],
  };
  it("includes only the two messages", () => {
    const exchange = chatSuggestionExchange(request, answer, answer.blocks);
    expect(exchange && JSON.parse(chatSuggestionPrompt(exchange))).toEqual([
      request.blocks[0]?.text,
      answer.blocks[0]?.text,
    ]);
    expect(
      JSON.parse(chatSuggestionPrompt({ request: "ế".repeat(600), reply: "Á".repeat(2_000) })).map(
        (s: string) => s.length,
      ),
    ).toEqual([500, 1_400]);
  });
  it("leaves the slot to a question, even in an earlier block of the reply", () => {
    const earlier = {
      kind: "text" as const,
      text: "Bạn muốn mức chi phí nào? Bạn cho mình biết nhé.",
    };
    expect(botReservesReplySlot([earlier])).toBe(true);
    expect(chatSuggestionExchange(request, answer, [earlier, ...answer.blocks])).toBeUndefined();
  });
  it("leaves the slot to pending connections and other cards", () => {
    const blocks = [
      {
        kind: "connect" as const,
        name: "Sample",
        initial: "S",
        color: "",
        status: "pending" as const,
      },
      { kind: "computer" as const, state: "waiting", text: "Bạn kiểm tra giúp mình." },
    ];
    for (const block of blocks) {
      expect(chatSuggestionExchange(request, answer, [...answer.blocks, block])).toBeUndefined();
    }
  });
  it("skips a trivial reply", () => {
    const blocks = [{ kind: "text" as const, text: "Cảm ơn bạn!" }];
    expect(chatSuggestionExchange(request, { role: "bot", blocks }, blocks)).toBeUndefined();
  });
});

describe("chat suggestion output", () => {
  it("accepts two short Vietnamese messages", () => {
    expect(parseChatSuggestions('["Làm bảng gửi sếp","Tính cả phí giao hàng?"]')).toEqual([
      "Làm bảng gửi sếp",
      "Tính cả phí giao hàng?",
    ]);
  });

  it("accepts the punctuation of the conversation language", () => {
    expect(parseChatSuggestions('["用表格整理一下。","哪一种更便宜？"]')).toEqual([
      "用表格整理一下。",
      "哪一种更便宜？",
    ]);
  });

  it("leaves out only what is too long, and shows three at most", () => {
    expect(parseChatSuggestions(JSON.stringify(["One", "Too long ".repeat(8), "Two"]))).toEqual([
      "One",
      "Two",
    ]);
    expect(parseChatSuggestions('["One","Two","Three","Four"]')).toEqual(["One", "Two", "Three"]);
    expect(parseChatSuggestions(JSON.stringify(["One", "Too long ".repeat(8)]))).toEqual([]);
  });

  it.each([
    'Here is your JSON: ["Hello","World"]',
    '["unfinished"',
    '{"suggestions":["Hello","World"]}',
    '["Làm bảng gửi sếp","làm bảng gửi sếp"]',
    '["One"]',
    '["One","Visit https://example.test"]',
    '["One","Visit example.test"]',
    '["One","[See this](example.test)"]',
    '["One","<script>"]',
    '["One","javascript:doSomething"]',
    '["One","hidden\\u202Ewords"]',
  ])("rejects %s", (text) => {
    expect(parseChatSuggestions(text)).toEqual([]);
  });
});
