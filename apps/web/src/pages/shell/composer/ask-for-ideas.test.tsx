// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { TooltipProvider } from "@rakazo/ui-web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { AskForIdeas } from "./ask-for-ideas";

const { send } = vi.hoisted(() => ({ send: vi.fn(async () => ({ ok: true })) }));

vi.mock("../../../lib/query/rpc", () => ({
  rpcForSpace: () => ({ threads: { send } }),
  createSpaceRpc: () => ({ threads: { send } }),
  rpc: { threads: { send } },
}));

vi.mock("../../../lib/query/query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/query/query")>();
  return {
    ...actual,
    useSpaceQueries: () => ({
      threads: { get: { queryKey: ({ input }: { input: unknown }) => ["threads", "get", input] } },
    }),
  };
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
  send.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([false, true])(
  "asks just one bot for three ideas even on a double tap (group %s)",
  async (group) => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const client = new QueryClient();
    try {
      await act(async () =>
        root.render(
          <I18nProvider i18n={i18n}>
            <TooltipProvider>
              <QueryClientProvider client={client}>
                <SpaceRpcProvider spaceId="space-1">
                  <AskForIdeas
                    target={
                      group ? { groupId: "group-1", mentions: ["chief-1"] } : { botId: "chief-1" }
                    }
                    threadId="thread-1"
                    disabled={false}
                  />
                </SpaceRpcProvider>
              </QueryClientProvider>
            </TooltipProvider>
          </I18nProvider>,
        ),
      );
      const buttons = host.querySelectorAll('[data-onboarding-target="suggest"]');
      expect(buttons).toHaveLength(1);
      expect(send).not.toHaveBeenCalled();

      await act(async () => {
        (buttons[0] as HTMLButtonElement).click();
        (buttons[0] as HTMLButtonElement).click();
      });
      expect(send).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          ...(group ? { groupId: "group-1", mentions: ["chief-1"] } : { botId: "chief-1" }),
          expectedThreadId: "thread-1",
          text: expect.stringContaining(
            group ? "only what’s been shared here" : "everyday examples",
          ),
        }),
      );
    } finally {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    }
  },
);

it("stays disabled while the bot is working", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const client = new QueryClient();
  try {
    await act(async () =>
      root.render(
        <I18nProvider i18n={i18n}>
          <TooltipProvider>
            <QueryClientProvider client={client}>
              <SpaceRpcProvider spaceId="space-1">
                <AskForIdeas target={{ botId: "chief-1" }} threadId="thread-1" disabled />
              </SpaceRpcProvider>
            </QueryClientProvider>
          </TooltipProvider>
        </I18nProvider>,
      ),
    );
    const button = host.querySelector<HTMLButtonElement>('[data-onboarding-target="suggest"]');
    expect(button?.disabled).toBe(true);
    await act(async () => button?.click());
    expect(send).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});
