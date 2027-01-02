// @vitest-environment ctrl-dom
// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { CustomerChat, CustomerMessage } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../../lib/query/query-root.test-support";
import { spaceChanged } from "../../../../lib/query/space-changes";
import { CustomerChats } from "./customer-chats";

it("shows a new customer message in an open linked chat outside the recent list", async () => {
  i18n.load("en", {});
  i18n.activate("en");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setNotifyFunction((notify) => act(notify));
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = () => {};
  const createdAt = "2026-01-01T10:00:00.000Z";
  const chat: CustomerChat = {
    id: "buyer",
    name: "Mai",
    group: false,
    botId: "seller",
    botName: "Shop",
    provider: "zalo",
    channelId: "zalo/biz:one",
    accountOwner: { id: "owner", name: "Owner" },
    preview: "Hello",
    unread: false,
    paused: false,
    shopOff: false,
    note: null,
    isNew: false,
    about: null,
    waitingSince: null,
    createdAt,
    updatedAt: createdAt,
  };
  const messages: CustomerMessage[] = [
    {
      id: "question",
      seq: 1,
      from: "customer",
      blocks: [{ kind: "text", text: "Hello" }],
      createdAt,
    },
    {
      id: "reply",
      seq: 2,
      from: "shop",
      blocks: [{ kind: "text", text: "Checking" }],
      delivery: "unknown",
      createdAt,
    },
  ];
  let focused = true;
  let failing: "none" | "messages" | "all" = "none";
  const older = deferred<void>();
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  vi.stubGlobal("fetch", async (request: Request) => {
    const path = new URL(request.url).pathname;
    if (failing === "all" || (failing === "messages" && path.endsWith("/messages")))
      return new Response(null, { status: 403 });
    if (path === "/rpc/bots/list") return Response.json({ json: [] });
    const { json } = await request.json();
    if (path === "/rpc/messaging/customers/list")
      return Response.json({ json: json?.chatId === chat.id ? [chat] : [] });
    if (path === "/rpc/messaging/customers/messages" && json.chatId === chat.id) {
      if (json.before === undefined) return Response.json({ json: { messages, olderCursor: 1 } });
      await older.promise;
      return Response.json({ json: { messages: [], olderCursor: null } });
    }
    throw new Error("Unexpected request");
  });
  const host = document.createElement("div");
  const root = createQueryRoot(host);
  const defaults = root.queryClient.getDefaultOptions();
  root.queryClient.setDefaultOptions({ queries: { ...defaults.queries, retry: false } });
  const transcript = () => host.querySelector('[data-testid="customer-messages"]');
  try {
    await act(async () =>
      root.render(
        <I18nProvider i18n={i18n}>
          <MemoryRouter>
            <CustomerChats
              channels={[]}
              openId={chat.id}
              onOpen={() => {}}
              drafts={{}}
              onDraft={() => {}}
            />
          </MemoryRouter>
        </I18nProvider>,
      ),
    );
    await vi.waitFor(async () => {
      await act(flush);
      expect(transcript()?.textContent).toContain("Hello");
    });
    expect(transcript()?.querySelector('[data-from="shop"] [role="status"]')).toBeTruthy();
    expect(transcript()?.querySelector('[data-from="shop"] button')).toBeNull();
    messages.push({
      id: "next",
      seq: 3,
      from: "customer",
      blocks: [{ kind: "text", text: "Do you have blue?" }],
      createdAt,
    });
    await act(async () => {
      await spaceChanged("integrations", root.queryClient);
      await flush();
    });
    expect(transcript()?.textContent).toContain("Do you have blue?");

    // An earlier page is still loading when the person leaves and comes back.
    const earlier = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Load earlier"),
    );
    await act(async () => {
      earlier?.click();
      await flush();
    });
    focused = false;
    messages.push({
      id: "away",
      seq: 4,
      from: "customer",
      blocks: [{ kind: "text", text: "Size M please" }],
      createdAt,
    });
    await act(async () => {
      await spaceChanged("integrations", root.queryClient);
      await flush();
    });
    expect(transcript()?.textContent).not.toContain("Size M please");
    focused = true;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await flush();
    });
    older.resolve();
    await vi.waitFor(async () => {
      await act(flush);
      expect(transcript()?.textContent).toContain("Size M please");
    });

    const thread = transcript()?.closest("section");
    const warning = () => thread?.textContent?.includes("Some messages could not be loaded.");
    const signal = async (fails: typeof failing) => {
      failing = fails;
      await act(async () => {
        await spaceChanged("integrations", root.queryClient);
        await flush();
      });
    };
    expect(warning()).toBe(false);
    await signal("messages");
    expect(warning()).toBe(true);
    expect(transcript()?.textContent).toContain("Size M please");
    failing = "none";
    await act(async () => {
      [...(thread?.querySelectorAll("button") ?? [])]
        .find((button) => button.textContent === "Retry")
        ?.click();
      await flush();
    });
    await vi.waitFor(async () => {
      await act(flush);
      expect(warning()).toBe(false);
    });

    await signal("all");
    await vi.waitFor(async () => {
      await act(flush);
      expect(host.querySelector('section [role="alert"]')).toBeTruthy();
    });
    expect(transcript()?.textContent).toContain("Size M please");
    expect(transcript()?.closest("section")).toBe(thread);
    expect(thread?.classList).not.toContain("hidden");
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    notifyManager.setNotifyFunction((notify) => notify());
    HTMLElement.prototype.scrollIntoView = scroll;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
