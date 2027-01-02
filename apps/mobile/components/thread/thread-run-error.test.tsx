// @vitest-environment jsdom
import { normalizeRunError } from "@rakazo/core";
import { deferred, flush } from "@rakazo/core/test-async";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileSnapshot } from "../../lib/api/mobile-types";
import { showAlert } from "../../lib/native/system";
import { queryClient } from "../../lib/query/query";
import { useThreadRunError } from "./thread-run-error";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../../lib/api/api", () => ({
  rpc,
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space",
  captureApiRequestContext: async () => ({
    apiBase: "https://app.example.test",
    sessionGeneration: 1,
    headers: { "x-rakazo-space-id": "space" },
  }),
}));
vi.mock("../../lib/api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../../lib/billing/store-billing", () => ({ usePurchasesAllowed: () => false }));
vi.mock("../../lib/models/model-settings", () => ({ openModelSettings: vi.fn() }));
vi.mock("../../lib/models/model-sign-in", () => ({ useModelSignIn: () => ({}) }));
vi.mock("../cards/run-error-sheet", () => ({
  useRunError: (details: string | null) => details && normalizeRunError(details),
}));
vi.mock("../../lib/native/system", () => ({ showAlert: vi.fn() }));

const failed = {
  id: "failed",
  status: "failed",
  trigger: "user",
  userId: "user",
  botId: "bot",
  retryable: true,
  error: "503 provider unavailable",
} as NonNullable<MobileSnapshot["run"]>;
const target = {
  botId: "bot",
  userId: "user",
  isCurrentTarget: (botId?: string, groupId?: string) => botId === "bot" && !groupId,
  allowBackup: true,
  backup: { key: "acme::smart", label: "Smart", stillOffered: async () => true },
};

let root: ReturnType<typeof createRoot>;
let container: HTMLDivElement;
async function render(run = failed, thread: Parameters<typeof useThreadRunError>[1] = target) {
  function Screen() {
    const { retry } = useThreadRunError(run, thread);
    return (
      retry &&
      createElement(
        "button",
        { type: "button", disabled: retry.busy, onClick: retry.onPress },
        retry.label ?? "Try again",
      )
    );
  }
  await act(async () => root.render(createElement(Screen)));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(showAlert).mockReset();
  rpc.mockReset().mockResolvedValue({});
  queryClient.clear();
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("saves a named backup, then retries the same reply once", async () => {
  const modelSaved = deferred();
  rpc.mockReturnValueOnce(modelSaved.promise);
  await render();
  const button = container.querySelector("button")!;
  expect(button.textContent).toBe("Switch to Smart and retry");
  await act(async () => {
    button.click();
    button.click();
  });
  expect(rpc.mock.calls.map(([proc, input]) => [proc, input])).toEqual([
    [
      "bots/update",
      {
        botId: "bot",
        modelProvider: "acme",
        modelId: "smart",
        modelCredentialId: null,
        thinkingLevel: null,
      },
    ],
  ]);
  await act(async () => {
    modelSaved.resolve();
    await flush();
  });
  expect(rpc.mock.calls.map(([proc]) => proc)).toEqual(["bots/update", "threads/retry"]);
  expect(rpc.mock.calls[1]?.[1]).toEqual({
    botId: "bot",
    sideThreadId: undefined,
    runId: "failed",
  });
});

it("does not retry a failure that was replaced while the new model was saving", async () => {
  const modelSaved = deferred();
  rpc.mockReturnValueOnce(modelSaved.promise);
  await render();
  await act(async () => container.querySelector("button")!.click());
  await render({ ...failed, id: "newer-failure" });
  await act(async () => {
    modelSaved.resolve();
    await flush();
  });
  expect(rpc.mock.calls.map(([proc]) => proc)).toEqual(["bots/update"]);
});

it("saves and retries nothing when the backup was removed since the button was drawn", async () => {
  const stillOffered = async (read: () => Promise<unknown>) => {
    await read();
    return false;
  };
  await render(failed, { ...target, backup: { ...target.backup, stillOffered } });
  await act(async () => container.querySelector("button")!.click());
  expect(rpc.mock.calls.map(([proc]) => proc)).toEqual(["models/backups"]);
  expect(showAlert).toHaveBeenCalledOnce();
});

it("keeps the failure available when the model could not be saved", async () => {
  rpc.mockRejectedValueOnce(new Error("Could not save the model"));
  await render();
  await act(async () => container.querySelector("button")!.click());
  expect(rpc.mock.calls.map(([proc]) => proc)).toEqual(["bots/update"]);
  expect(showAlert).toHaveBeenCalledOnce();
  expect(container.querySelector("button")?.disabled).toBe(false);
});

it("keeps ordinary retry when there is no usable backup or no picker eligibility", async () => {
  await render(failed, { ...target, backup: undefined });
  expect(container.querySelector("button")?.textContent).toBe("Try again");
  await render(failed, { ...target, allowBackup: false });
  expect(container.querySelector("button")?.textContent).toBe("Try again");
  await render({ ...failed, modelPinned: true });
  expect(container.querySelector("button")?.textContent).toBe("Try again");
});
