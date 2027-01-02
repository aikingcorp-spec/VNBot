// @vitest-environment ctrl-dom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { queryClient, refreshRpcQueries } from "../query/query";
import {
  loadTrustedLinkSites,
  useOpenLinksWithoutPrompt,
  useTrustedLinkSites,
} from "./trusted-link-sites";

const scope = vi.hoisted(() => ({ openAll: true, rpc: vi.fn() }));
vi.mock("../api/api", () => ({
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space-a",
  captureApiRequestContext: async () => ({ apiBase: "https://app.example.test", headers: {} }),
  rpc: scope.rpc,
}));
vi.mock("../api/session", () => ({
  loadSessionToken: async () => "token",
  currentSessionGeneration: () => 1,
}));

it("follows a change made on another device once the account was read", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scope.rpc.mockImplementation(async (path: string) =>
    path === "me"
      ? { chatPreferences: { openLinksWithoutPrompt: scope.openAll } }
      : scope.openAll
        ? ["example.com"]
        : [],
  );
  let openAll: boolean | undefined;
  let sites: readonly string[] = [];
  function Harness() {
    sites = useTrustedLinkSites();
    openAll = useOpenLinksWithoutPrompt();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  // Nothing is read before a signed-in load.
  expect(openAll).toBe(false);
  expect(scope.rpc).not.toHaveBeenCalled();

  await act(() => loadTrustedLinkSites());
  await vi.waitFor(() => expect(openAll).toBe(true));

  expect(sites).toEqual(["example.com"]);
  // Turned off elsewhere: the preferences signal refreshes `me`, and links ask again.
  scope.openAll = false;
  await act(() => refreshRpcQueries("me"));
  await act(() => refreshRpcQueries("trustedLinkSites/list"));
  await vi.waitFor(() => expect(sites).toEqual([]));
  await vi.waitFor(() => expect(openAll).toBe(false));

  await act(async () => root.unmount());
  queryClient.clear();
  vi.unstubAllGlobals();
});
