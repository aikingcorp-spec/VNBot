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

it.each([true, false])(
  "skips missing controls and advances from a real button (needs AI: %s)",
  async (needsModel) => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const app = document.createElement("button");
    app.dataset.onboardingTarget = "app";
    app.textContent = "Connect apps";
    document.body.append(app);
    const model = document.createElement("div");
    model.dataset.testid = "model-role-main";
    model.innerHTML =
      '<div data-testid="model-role-default"><button type="button">Connect a model</button></div>';
    if (needsModel) document.body.append(model);
    const activated = vi.fn();
    app.onclick = activated;
    const rectangle = new DOMRect(20, 30, 130, 35);
    vi.spyOn(app, "getClientRects").mockReturnValue([rectangle] as unknown as DOMRectList);
    vi.spyOn(app, "getBoundingClientRect").mockReturnValue(rectangle);
    const modelButton = model.querySelector("button")!;
    vi.spyOn(modelButton, "getClientRects").mockReturnValue([rectangle] as unknown as DOMRectList);
    vi.spyOn(modelButton, "getBoundingClientRect").mockReturnValue(rectangle);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const client = new QueryClient();
    const queries = {
      onboarding: {
        checklist: {
          queryOptions: () => ({ queryKey: ["checklist"], queryFn: async () => ({ steps: [] }) }),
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
              me={{ userId: "new-user", spaceId: "space", needsModel } as Me}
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
      if (needsModel) {
        expect(prepare).toHaveBeenCalledWith("model", undefined);
        expect(guide()?.textContent).toContain("Step 1 of 4");
        expect(document.activeElement).toBe(modelButton);
        const skip = [...guide()!.querySelectorAll("button")].find(
          (button) => button.textContent === "Skip",
        );
        await act(async () => skip?.click());
      }
      expect(prepare).toHaveBeenCalledWith("message", needsModel ? "model" : undefined);
      expect(guide()).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(1500));
      expect(guide()).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(4000));
      expect(prepare).toHaveBeenCalledWith("app", "message");
      expect(guide()?.textContent).toContain(needsModel ? "Step 2 of 3" : "Step 1 of 2");
      expect(guide()?.textContent).toContain("Open the app catalog");
      expect(document.activeElement).toBe(app);
      await act(async () => app.click());
      expect(activated).toHaveBeenCalledOnce();
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(prepare).toHaveBeenLastCalledWith("routine", "app");
      await act(async () => vi.advanceTimersByTimeAsync(4000));
      expect(cancel).toHaveBeenCalledOnce();
      expect(guide()).toBeNull();
    } finally {
      await act(async () => root.unmount());
      client.clear();
      app.remove();
      model.remove();
      host.remove();
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  },
);

it("shows the next step only after the screen a click opened is closed again", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const app = document.body.appendChild(document.createElement("button"));
  app.dataset.onboardingTarget = "app";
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
  } as unknown as SpaceQueries;
  const prepare = vi.fn();
  const show = (open: boolean) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <GuidedOnboarding
            queries={queries}
            me={{ userId: "new-user", spaceId: "space", needsModel: false } as Me}
            sentMessage
            canUseComputer
            isBusy={(after) => after === "app" && open}
            prepare={prepare}
            cancel={vi.fn()}
          />
        </QueryClientProvider>,
      ),
    );
  try {
    await show(false);
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(prepare.mock.calls).toEqual([["app", undefined]]);
    // The control's own handler has not run yet when the guide sees the click.
    await act(async () => app.click());
    expect(prepare).toHaveBeenCalledTimes(1);
    await show(true);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(prepare).toHaveBeenCalledTimes(1);
    await show(false);
    expect(prepare).toHaveBeenLastCalledWith("routine", "app");

    // A screen that opens late can close the panel this step had already opened.
    prepare.mockClear();
    await show(true);
    await show(false);
    expect(prepare.mock.calls.map(([step]) => step)).toEqual(["routine"]);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    app.remove();
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});
