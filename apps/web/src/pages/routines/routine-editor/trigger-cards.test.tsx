// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { emptyWatchDraft } from "../../../lib/routines/routine-draft";
import { EmailTriggerCard, WatchTriggerCard } from "./trigger-cards";

const session = vi.hoisted(() => ({ email: "" }));
vi.mock("../../../lib/auth/auth", () => ({
  authClient: { useSession: () => ({ data: { user: session } }) },
}));
vi.mock("../../../components/BotEmailAddressField", () => ({
  BotEmailAddressField: () => null,
}));

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: ReactNode }) => children,
  useLingui: () => ({
    i18n: { locale: "en" },
    t: (parts: TemplateStringsArray | { message: string }, ...values: unknown[]) =>
      "message" in parts ? parts.message : String.raw(parts, ...values),
  }),
}));

it.each([
  ["Data checked by a tool", "tool"],
  ["An event from a connected app", "mcp"],
])("selects the matching watch kind from %s", async (label, kind) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <WatchTriggerCard
            botId="bot"
            watch={emptyWatchDraft()}
            savedMcp={false}
            state={null}
            onChange={onChange}
            onRemove={() => undefined}
          />
        </QueryClientProvider>,
      ),
    );
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="What to watch"]')!.click(),
    );
    const choice = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (item) => item.textContent === label,
    );
    await act(async () => choice!.click());
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ kind }));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  ["GMAIL.COM", true],
  ["googlemail.com", true],
  ["yahoo.com", true],
  ["yahoo.com.vn", true],
  ["outlook.com", true],
  ["hotmail.com", true],
  ["live.com", true],
  ["icloud.com", true],
  ["me.com", true],
  ["proton.me", true],
  ["protonmail.com", true],
  ["company.example", false],
])("controls whether all senders at %s can start a routine", async (domain, blocked) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  session.email = `owner@${domain}`;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <EmailTriggerCard
          bot={{ id: "bot", name: "Bot" }}
          domain="mail.example"
          address="bot@mail.example"
          senders="owner"
          onChange={onChange}
          onRemove={vi.fn()}
        />,
      ),
    );
    expect(host.textContent?.includes("Use only your exact sender address.")).toBe(blocked);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="Who can start it"]')!.click(),
    );
    const choice = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (item) => item.textContent === `Anyone at @${domain.toLowerCase()}`,
    )!;
    expect(choice.getAttribute("aria-disabled")).toBe(blocked ? "true" : null);
    await act(async () => choice.click());
    if (blocked) expect(onChange).not.toHaveBeenCalled();
    else expect(onChange).toHaveBeenCalledWith("domain");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
