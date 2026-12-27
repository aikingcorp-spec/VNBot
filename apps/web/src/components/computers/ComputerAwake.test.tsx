// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { ComputerAwake } from "./ComputerAwake";

it("keeps a retry in place of the wake selector until status is known", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.loadAndActivate({ locale: "en", messages: {} });
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(
      Response.json({ json: { botId: "bot", computerId: "pc", awakeUntil: null } }),
    );
  vi.stubGlobal("fetch", read);
  const host = document.createElement("div");
  const root = createQueryRoot(
    host,
    new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  try {
    await act(async () =>
      root.render(
        <I18nProvider i18n={i18n}>
          <ComputerAwake botId="bot" />
        </I18nProvider>,
      ),
    );
    await act(flush);
    const retry = host.querySelector("button");
    expect(retry).not.toBeNull();
    await act(async () => retry?.click());
    await act(flush);
    expect(read).toHaveBeenCalledTimes(2);
    expect(host.contains(retry)).toBe(false);
    expect(host.querySelector("button")).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
