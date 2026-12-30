// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppPlace, CloudOffer } from "./lib/app-place";
import { rememberCloud } from "./lib/remembered-computer";

const state = vi.hoisted(() => ({
  portal: true as boolean | null,
  listCollections: vi.fn(async () => []),
  offer: false as CloudOffer | false | null,
}));

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
}));
vi.mock("./lib/bootstrap", () => ({ getLabs: () => [], subscribeLabs: () => () => {} }));
vi.mock("./lib/auth/auth", () => ({
  authClient: {
    useSession: () => ({
      isPending: false,
      data: { user: { id: "user-1" } },
      error: null,
      refetch: vi.fn(),
    }),
  },
}));
vi.mock("./lib/calls/call-session", () => ({ syncCallIdentity: vi.fn() }));
vi.mock("./lib/preferences/remote-images-preference", () => ({
  remoteImagesPreference: { use: () => false },
}));
vi.mock("./lib/platform/performance", () => ({ markOnce: () => {}, markAfterPaint: () => {} }));
vi.mock("./lib/query/rpc", () => {
  const rpc = {
    analytics: { screen: vi.fn(async () => ({ ok: true })) },
    collections: { list: state.listCollections },
    messaging: { customers: { channels: vi.fn(async () => []) } },
  };
  return { selectedSpaceId: () => null, rpc, createSpaceRpc: () => rpc, rpcForSpace: () => rpc };
});
vi.mock("./lib/enterprise/remote-portal-capability", () => ({
  useRemotePortal: () => state.portal,
}));
vi.mock("./components/billing/SubscriptionGate", () => ({
  SubscriptionGate: ({
    children,
    paywallExit,
  }: {
    children: ReactNode;
    paywallExit?: ReactNode;
  }) => (
    <div data-testid="gate">
      {paywallExit}
      {children}
    </div>
  ),
  useCloudOffer: (enabled: boolean) => (enabled ? state.offer : false),
}));
vi.mock("./components/enterprise/RemotePortal", () => ({
  RemotePortalPage: ({ cloud }: { cloud?: AppPlace["cloud"] }) => (
    <div>
      Portal
      {cloud ? (
        <button type="button" data-testid="pick-cloud" onClick={cloud.open}>
          cloud
        </button>
      ) : null}
    </div>
  ),
}));
vi.mock("./pages/Shell", () => ({ ShellPage: () => <div>Shell</div> }));
vi.mock("./lib/auth/sign-out", () => ({
  syncLogOutFailure: vi.fn(),
  useSignOut: () => ({ signingOut: false, logOut: vi.fn() }),
}));
vi.mock("./components/call/CallLayout", async () => {
  const { Outlet } = await import("react-router-dom");
  return { CallLayout: () => <Outlet /> };
});
vi.mock("./components/messages/markdown-link-prompt", () => ({
  MarkdownLinkPrompt: ({ children }: { children: ReactNode }) => children,
}));

import { App } from "./App";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  state.listCollections.mockClear();
  state.portal = true;
  state.offer = false;
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function open(path: string) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  return {
    container,
    gated: () => container.querySelector("[data-testid='gate']") !== null,
    unmount: () => act(async () => root.unmount()),
  };
}

it("keeps a portal site's computer list exactly as before when the deployment does not bill", async () => {
  const view = await open("/app");
  expect(view.container.textContent).toBe("Portal");
  expect(view.gated()).toBe(false);
  expect(state.listCollections).not.toHaveBeenCalled();
  await view.unmount();
});

it("lets an account reach its own computers without a plan, and gates only the hosted app", async () => {
  state.offer = { access: false, trialAvailable: true };
  const view = await open("/app");
  expect(view.container.textContent).toContain("Portal");
  expect(view.gated()).toBe(false);

  const pick = view.container.querySelector<HTMLButtonElement>("[data-testid='pick-cloud']");
  if (!pick) throw new Error("Missing hosted app choice");
  await act(async () => pick.click());
  expect(view.gated()).toBe(true);
  expect(view.container.textContent).toContain("Shell");
  // The paywall can lead back to the account's computers.
  expect(view.container.querySelector("a[href='/app?choose=1']")).not.toBeNull();
  await view.unmount();
});

it("reopens the hosted app an account chose last, and shows its computers when asked", async () => {
  state.offer = { access: true, trialAvailable: false };
  rememberCloud(localStorage, { userId: "user-1", origin: window.location.origin });
  const remembered = await open("/app");
  expect(remembered.gated()).toBe(true);
  expect(remembered.container.textContent).toContain("Shell");
  await remembered.unmount();

  const choosing = await open("/app?choose=1");
  expect(choosing.gated()).toBe(false);
  expect(choosing.container.textContent).toContain("Portal");
  const pick = choosing.container.querySelector<HTMLButtonElement>("[data-testid='pick-cloud']");
  if (!pick) throw new Error("Missing hosted app choice");
  await act(async () => pick.click());
  expect(choosing.container.textContent).toContain("Shell");
  expect(choosing.gated()).toBe(true);
  await choosing.unmount();
});

it("does not reopen a remembered hosted app once the deployment stops billing", async () => {
  rememberCloud(localStorage, { userId: "user-1", origin: window.location.origin });
  const view = await open("/app");
  expect(view.container.textContent).toBe("Portal");
  expect(view.gated()).toBe(false);
  await view.unmount();
});

it("still gates every app route on a site that is not a portal", async () => {
  state.portal = false;
  const view = await open("/app");
  expect(view.gated()).toBe(true);
  expect(view.container.textContent).toBe("Shell");
  expect(view.container.querySelector("a[href='/app?choose=1']")).toBeNull();
  await view.unmount();
});

it.each([true, false])(
  "shows Collections in Auto after a failed first read (%s)",
  async (failed) => {
    state.portal = false;
    if (failed) state.listCollections.mockRejectedValueOnce(new Error("offline"));
    const view = await open("/app");
    try {
      await vi.waitFor(() => expect(state.listCollections).toHaveBeenCalled());
      await vi.waitFor(() =>
        expect(Boolean(view.container.querySelector('a[href="/app/collections"]'))).toBe(failed),
      );
    } finally {
      await view.unmount();
    }
  },
);

it("waits for the deployment and billing lookups before choosing what to show", async () => {
  state.offer = null;
  const view = await open("/app");
  expect(view.container.textContent).not.toContain("Portal");
  expect(view.container.textContent).not.toContain("Shell");
  await view.unmount();
});
