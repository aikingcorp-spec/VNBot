// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const keepOpen = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/query/query", () => ({
  useSpaceQueries: () => ({
    cloudOperations: {
      keepOpen: { call: keepOpen },
      passkeyStatus: { key: () => ["status"], queryKey: () => ["status"] },
    },
  }),
  useSave: vi.fn(),
}));

import { useKeepOpen } from "./CloudOperationsUnlock";

function Page({ confirmed }: { confirmed: boolean }) {
  useKeepOpen(confirmed);
  return null;
}

it("puts off the idle lock for a person's input, at most once a minute", async () => {
  vi.useFakeTimers();
  const expiresAt = "2088-01-01T00:30:00.000Z";
  keepOpen.mockResolvedValue({ expiresAt });
  const client = new QueryClient();
  const root = createRoot(document.createElement("div"));
  const render = (confirmed: boolean) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Page confirmed={confirmed} />
        </QueryClientProvider>,
      ),
    );
  const press = () => act(async () => void document.dispatchEvent(new Event("pointerdown")));
  await render(false);
  await press();
  await render(true);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(keepOpen).not.toHaveBeenCalled();
  await press();
  await press();
  expect(keepOpen).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(["status"])).toEqual({ hasDevice: true, expiresAt });
  // The second press came within the minute; it is sent when the minute ends, once.
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(keepOpen).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000));
  expect(keepOpen).toHaveBeenCalledTimes(2);
  // A failed request does not hold back the next input.
  keepOpen.mockRejectedValueOnce(new Error("offline"));
  await press();
  await press();
  expect(keepOpen).toHaveBeenCalledTimes(4);
  await act(async () => vi.advanceTimersByTimeAsync(61_000));
  await act(async () => void document.dispatchEvent(new Event("wheel")));
  expect(keepOpen).toHaveBeenCalledTimes(5);
  await act(async () => root.unmount());
  vi.useRealTimers();
});
