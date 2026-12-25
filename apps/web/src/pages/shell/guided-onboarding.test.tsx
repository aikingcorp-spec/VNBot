// @vitest-environment jsdom

import type { Me } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { SpaceQueries } from "../../lib/query/query";
import { GuidedOnboarding } from "./guided-onboarding";

vi.mock("../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: null }),
}));
vi.mock("../../lib/spaces/space-policy", () => ({
  useMemberLimits: () => ({}),
}));

it("skips a missing control and advances when the next real control is pressed", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const app = document.createElement("button");
  app.dataset.onboardingTarget = "app";
  app.textContent = "Connect apps";
  document.body.append(app);
  const activated = vi.fn();
  app.onclick = activated;
  const rectangle = new DOMRect(20, 30, 130, 35);
  vi.spyOn(app, "getClientRects").mockReturnValue([rectangle] as unknown as DOMRectList);
  vi.spyOn(app, "getBoundingClientRect").mockReturnValue(rectangle);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const client = new QueryClient();
  const queries = {
    onboarding: {
      checklist: {
        queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => ({ steps: [] }) }),
      },
    },
    models: {
      credentials: {
        queryOptions: () => ({ queryKey: ["models"], queryFn: async () => [{ id: "connected" }] }),
      },
    },
  } as unknown as SpaceQueries;
  const prepare = vi.fn();
  const cancel = vi.fn();

  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <GuidedOnboarding
            queries={queries}
            me={{ userId: "new-user", spaceId: "space" } as Me}
            sentMessage={false}
            canUseComputer={false}
            isBusy={() => false}
            prepare={prepare}
            cancel={cancel}
          />
        </QueryClientProvider>,
      ),
    );
    const guide = () => document.querySelector('[data-testid="onboarding-guide"]');
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(prepare).toHaveBeenCalledWith("message", undefined);
    expect(guide()).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    expect(prepare).toHaveBeenCalledWith("app", "message");
    expect(guide()?.textContent).toContain("Open the app catalog");
    expect(document.activeElement).toBe(app);
    await act(async () => app.click());
    expect(activated).toHaveBeenCalledOnce();
    expect(prepare).toHaveBeenLastCalledWith("routine", "app");
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    expect(cancel).toHaveBeenCalledOnce();
    expect(guide()).toBeNull();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    app.remove();
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});
