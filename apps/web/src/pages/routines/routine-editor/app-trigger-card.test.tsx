// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { flush } from "@rakazo/core/test-async";
import { act, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot as createRoot } from "../../../lib/query/query-root.test-support";
import type { AppTriggerDraft } from "../../../lib/routines/routine-draft";
import { AppTriggerCard, useAppTriggerCatalog } from "./app-trigger-card";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows human labels in closed selects and surfaces unconnected apps in the App picker", () => {
  const onConnectApps = vi.fn();
  const connect = vi.fn(async () => undefined);
  const loadTriggers = vi.fn();

  act(() =>
    root.render(
      <AppTriggerCard
        idPrefix="test"
        value={{
          provider: "composio",
          app: "github",
          event: "GITHUB_COMMIT_EVENT",
          accountId: "acc-1",
        }}
        catalog={{
          providers: [
            {
              id: "gmail",
              name: "Gmail",
              capabilities: { oauth: true, renewable: true, apps: ["gmail"] },
              triggers: [{ app: "gmail", event: "message.received", label: "New email" }],
            },
            {
              id: "composio",
              name: "Composio",
              capabilities: { oauth: false, renewable: false, apps: [] },
              triggers: [],
            },
          ],
          accounts: [
            {
              id: "acc-1",
              provider: "composio",
              app: "github",
              externalAccountId: "ca_gh",
              label: "GitHub (acme)",
            },
          ],
          dynamicTriggers: {
            "composio:github": [
              {
                app: "github",
                event: "GITHUB_COMMIT_EVENT",
                label: "New Commit",
              },
            ],
          },
          loadingTriggers: {},
          connecting: null,
          disconnect: vi.fn(),
          error: null,
          connect,
          loadTriggers,
        }}
        onChange={vi.fn()}
        onRemove={vi.fn()}
        onConnectApps={onConnectApps}
      />,
    ),
  );

  expect(loadTriggers).toHaveBeenCalledWith("composio", "github");
  // Closed triggers render human labels, never raw IDs or event slugs.
  const accountTrigger = container.querySelector<HTMLElement>("#test-account");
  const eventTrigger = container.querySelector<HTMLElement>("#test-event");
  expect(accountTrigger?.textContent).toContain("GitHub (acme)");
  expect(accountTrigger?.textContent).not.toContain("acc-1");
  expect(eventTrigger?.textContent).toContain("New Commit");
  expect(eventTrigger?.textContent).not.toContain("GITHUB_COMMIT_EVENT");

  // No standalone chip buttons below the form.
  const chipButtons = [...container.querySelectorAll("button")].filter((b) =>
    b.textContent?.startsWith("Connect "),
  );
  expect(chipButtons).toHaveLength(0);

  // Opening the App picker reveals unconnected apps (hiding already-connected GitHub).
  act(() => accountTrigger!.click());
  const options = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')];
  const optionLabels = options.map((el) => el.querySelector("span > span")?.textContent?.trim());
  expect(optionLabels).toContain("GitHub (acme)");
  expect(optionLabels).toContain("Gmail");
  expect(optionLabels).toContain("Slack");
  expect(optionLabels).toContain("Notion");
  expect(optionLabels).toContain("Sentry");
  expect(optionLabels).toContain("More apps…");
  expect(optionLabels).not.toContain("GitHub");

  const slackOption = options.find(
    (el) => el.querySelector("span > span")?.textContent?.trim() === "Slack",
  );
  act(() => slackOption!.click());
  expect(onConnectApps).toHaveBeenCalledOnce();
});

it("renders configSchema fields for the selected dynamic trigger and updates config", () => {
  const onChange = vi.fn();
  act(() =>
    root.render(
      <AppTriggerCard
        idPrefix="test"
        value={{
          provider: "composio",
          app: "github",
          event: "GITHUB_COMMIT_EVENT",
          accountId: "acc-1",
          config: { owner: "acme" },
        }}
        catalog={{
          providers: [
            {
              id: "composio",
              name: "Composio",
              capabilities: { oauth: false, renewable: false, apps: [] },
              triggers: [],
            },
          ],
          accounts: [
            {
              id: "acc-1",
              provider: "composio",
              app: "github",
              externalAccountId: "ca_gh",
              label: "github (ca_gh)",
            },
          ],
          dynamicTriggers: {
            "composio:github": [
              {
                app: "github",
                event: "GITHUB_COMMIT_EVENT",
                label: "New Commit",
                configSchema: {
                  type: "object",
                  properties: {
                    owner: { type: "string", description: "GitHub org or user" },
                    repo: { type: "string", description: "Repository name" },
                  },
                  required: ["owner", "repo"],
                },
              },
            ],
          },
          loadingTriggers: {},
          connecting: null,
          disconnect: vi.fn(),
          error: null,
          connect: vi.fn(async () => undefined),
          loadTriggers: vi.fn(),
        }}
        onChange={onChange}
        onRemove={vi.fn()}
      />,
    ),
  );

  const ownerInput = container.querySelector<HTMLInputElement>("#test-cfg-owner");
  const repoInput = container.querySelector<HTMLInputElement>("#test-cfg-repo");
  expect(ownerInput?.value).toBe("acme");
  expect(repoInput?.placeholder).toBe("Repository name");
});

const account = {
  id: "acc-1",
  provider: "mail",
  app: "mail",
  label: "shop@example.test",
  externalAccountId: "shop",
};
const provider = {
  id: "mail",
  name: "Mail",
  capabilities: { oauth: true, renewable: true, apps: ["mail"] },
  triggers: [{ app: "mail", event: "new", label: "New mail" }],
};

function Editor({
  onChange,
  review,
}: {
  onChange: () => void;
  review?: { from: string; until: string };
}) {
  return (
    <AppTriggerCard
      idPrefix="test"
      unavailable
      review={review}
      value={{ provider: "mail", app: "mail", event: "new", accountId: account.id }}
      onRemove={vi.fn()}
      onChange={onChange}
      catalog={useAppTriggerCatalog(true)}
    />
  );
}

async function waitForControl(selector: string, label: string) {
  return vi.waitUntil(async () => {
    await act(flush);
    return [...document.body.querySelectorAll<HTMLElement>(selector)].find(
      (node) => (node.querySelector("span > span") ?? node).textContent?.trim() === label,
    );
  });
}

it("keeps the saved account during a partial outage and retries only the failed catalog read", async () => {
  root.queryClient.setDefaultOptions({ queries: { retry: false } });
  let unavailable = true;
  const request = vi.fn(async (url: string) => {
    if (url.endsWith("/accounts")) return Response.json({ accounts: [account] });
    if (url.endsWith("/providers"))
      return unavailable
        ? new Response(null, { status: 503 })
        : Response.json({ providers: [provider] });
    return Response.json({ triggers: provider.triggers });
  });
  vi.stubGlobal("fetch", request);
  const onChange = vi.fn();
  await act(async () => root.render(<Editor onChange={onChange} />));
  const retry = await waitForControl("button", "Retry");
  expect(container.querySelector("#test-account")?.textContent).toContain(account.label);
  unavailable = false;
  act(() => retry!.click());
  await waitForControl("button", "Reconnect");
  expect(request.mock.calls.filter(([url]) => url.endsWith("/accounts"))).toHaveLength(1);
  expect(onChange).not.toHaveBeenCalled();
});

it("offers another account, explains a declined reconnect, and confirms before disconnecting", async () => {
  let connected = true;
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "DELETE") {
      connected = false;
      return Response.json({ ok: true });
    }
    if (url.endsWith("/accounts")) return Response.json({ accounts: connected ? [account] : [] });
    if (url.endsWith("/providers")) return Response.json({ providers: [provider] });
    if (url.endsWith("/begin"))
      return Response.json({ authorizationUrl: "https://example.test/connect" });
    return Response.json({ triggers: provider.triggers });
  });
  vi.stubGlobal("fetch", request);
  const popup = vi.spyOn(window, "open").mockReturnValue(window);
  const onChange = vi.fn();
  await act(async () => root.render(<Editor onChange={onChange} />));
  const reconnect = await waitForControl("button", "Reconnect");
  expect(container.querySelector('[role="status"]')?.textContent).toContain(account.label);
  await act(async () => reconnect!.click());
  expect(popup).toHaveBeenCalledOnce();
  const decline = (origin: string) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin,
        data: { type: "rakazo:app-trigger-denied" },
      }),
    );
  act(() => {
    decline("https://other.example.test");
  });
  expect(container.textContent).not.toContain("Connection declined");
  act(() => {
    decline(window.location.origin);
  });
  const connect = await waitForControl("button", "Connect");
  await act(async () => connect!.click());
  expect(popup).toHaveBeenCalledTimes(2);
  act(() => container.querySelector<HTMLElement>("#test-account")!.click());
  const another = await waitForControl('[role="option"]', "Connect another Mail account");
  await act(async () => another!.click());
  expect(popup).toHaveBeenCalledTimes(3);
  act(() => container.querySelector<HTMLElement>('[aria-label="Manage account"]')!.click());
  const remove = await waitForControl('[role="menuitem"]', "Disconnect");
  act(() => remove!.click());
  expect(connected).toBe(true);
  const confirm = await waitForControl('[role="alertdialog"] button', "Disconnect");
  await act(async () => confirm!.click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(container.textContent).toContain("is disconnected");
  });
  expect(request).toHaveBeenCalledWith(
    "/api/v1/triggers/accounts/acc-1",
    expect.objectContaining({ method: "DELETE" }),
  );
  expect(onChange).not.toHaveBeenCalled();
});

it("lets the owner say they checked the app for missed messages", async () => {
  const until = "2026-01-02T00:00:00.000Z";
  const request = vi.fn(async (url: string, _init: RequestInit) => {
    if (url.endsWith("/accounts")) return Response.json({ accounts: [account] });
    if (url.endsWith("/providers")) return Response.json({ providers: [provider] });
    return Response.json({ ok: true });
  });
  vi.stubGlobal("fetch", request);
  await act(async () =>
    root.render(<Editor onChange={vi.fn()} review={{ from: "2026-01-01T00:00:00.000Z", until }} />),
  );
  const checked = await waitForControl("button", "I’ve checked");
  await act(async () => checked!.click());
  expect(request).toHaveBeenCalledWith(
    `/api/v1/triggers/accounts/${account.id}/reviewed?${new URLSearchParams({ until })}`,
    expect.objectContaining({ method: "POST" }),
  );
});

it("keeps a saved event through a failed event lookup without offering a manual event name", async () => {
  let failed = true;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/accounts")) return Response.json({ accounts: [account] });
    if (url.endsWith("/providers"))
      return Response.json({ providers: [{ ...provider, triggers: [] }] });
    return failed
      ? new Response(null, { status: 503 })
      : Response.json({ triggers: provider.triggers });
  });
  const onChange = vi.fn();
  await act(async () => root.render(<Editor onChange={onChange} />));
  const retry = await waitForControl("button", "Retry");
  expect(container.querySelector("input#test-event")).toBeNull();
  failed = false;
  await act(async () => retry!.click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(container.querySelector("#test-event")?.textContent).toContain("New mail");
  });
  expect(onChange).not.toHaveBeenCalled();
});

it("keeps a decimal as typed in a number setting and hands up a number", () => {
  let saved: AppTriggerDraft | undefined;
  function Editor() {
    const [value, setValue] = useState<AppTriggerDraft>({
      provider: "composio",
      app: "github",
      event: "GITHUB_COMMIT_EVENT",
      accountId: "acc-1",
    });
    saved = value;
    return (
      <AppTriggerCard
        idPrefix="test"
        value={value}
        catalog={{
          providers: [],
          accounts: [
            {
              id: "acc-1",
              provider: "composio",
              app: "github",
              externalAccountId: "ca_gh",
              label: "GitHub (acme)",
            },
          ],
          dynamicTriggers: {
            "composio:github": [
              {
                app: "github",
                event: "GITHUB_COMMIT_EVENT",
                label: "New Commit",
                configSchema: { properties: { threshold: { type: "number" } } },
              },
            ],
          },
          loadingTriggers: {},
          connecting: null,
          error: null,
          connect: vi.fn(async () => undefined),
          disconnect: vi.fn(),
          loadTriggers: vi.fn(),
        }}
        onChange={setValue}
        onRemove={vi.fn()}
      />
    );
  }
  act(() => root.render(<Editor />));

  const input = container.querySelector<HTMLInputElement>("#test-cfg-threshold")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const type = (text: string) =>
    act(() => {
      setValue.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  // A test DOM drops a trailing dot, so typing starts at "1.0".
  type("1.0");
  type(`${input.value}5`);

  expect(input.value).toBe("1.05");
  expect(saved?.config).toEqual({ threshold: 1.05 });
});
