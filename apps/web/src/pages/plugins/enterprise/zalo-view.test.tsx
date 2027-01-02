// @vitest-environment ctrl-dom
// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { spaceQueries } from "../../../lib/query/query";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { ZaloView } from "./zalo-view";

it("points a mismatched Zalo Bot login to the available action for another account", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
  const queries = spaceQueries(null, "shop");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(queries.bots.list.queryKey(), []);
  client.setQueryData(queries.messaging.zalo.list.queryKey(), {
    edition: "cloud",
    canManage: true,
    bots: [],
    ways: [],
    connections: [
      { id: "saved", botId: "seller", way: "bot", status: "error", lastError: "account_in_use" },
    ],
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <I18nProvider i18n={i18n}>
          <QueryClientProvider client={client}>
            <SpaceRpcProvider spaceId="shop">
              <ZaloView onBack={() => {}} />
            </SpaceRpcProvider>
          </QueryClientProvider>
        </I18nProvider>,
      ),
    );
    const add = Array.from(host.querySelectorAll("button")).find(
      (button) =>
        !button.closest('[data-testid="zalo-connection"]') && button.textContent?.includes("Zalo"),
    );
    expect(add?.textContent).toBeTruthy();
    expect(host.querySelector('[data-testid="zalo-connection"]')?.textContent).toContain(
      add!.textContent,
    );
  } finally {
    await act(async () => root.unmount());
    client.clear();
    vi.unstubAllGlobals();
  }
});
