// @vitest-environment jsdom
import type { PageDetail } from "@rakazo/contracts";
import { QueryClient } from "@tanstack/react-query";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { createPageSession } from "../../lib/pages/pages";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { spaceChanged } from "../../lib/query/space-changes";
import OpenPage from "./OpenPage";

const pageId = "00000000-0000-4000-8000-000000000001";
const detail: PageDetail = {
  id: pageId,
  title: "Delivery schedule",
  botId: null,
  groupId: null,
  visibility: "private",
  currentVersion: 1,
  pinned: false,
  icon: null,
  iconColor: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  version: 1,
  code: "export default () => null",
  images: {},
  abilities: [],
  owner: { name: "Mai", image: null },
  shareUrl: null,
};

it.each([
  ["NOT_FOUND", 404, true],
  ["SERVICE_UNAVAILABLE", 503, false],
])("closes the open page only once it is gone (%s)", async (code, status, gone) => {
  const host = document.body.appendChild(document.createElement("div"));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createQueryRoot(host, client);
  const session = createPageSession();
  let fail = false;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: false }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: string | Request) => {
      if (typeof request === "string") return new Response("");
      expect(new URL(request.url).pathname).toBe("/rpc/pages/get");
      return fail
        ? Response.json(
            { json: { defined: false, code, status, message: "Could not read page" } },
            { status },
          )
        : Response.json({ json: detail });
    }),
  );
  try {
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={[`/app?page=${pageId}`]}>
          <OpenPage pageId={pageId} shownId={pageId} session={session} />
        </MemoryRouter>,
      ),
    );
    await vi.waitFor(() => expect(session.dock.get().page?.title).toBe(detail.title));
    expect(document.querySelector('[aria-label="Pin page"]')).not.toBeNull();

    fail = true;
    await act(async () => spaceChanged("pages", client));
    await vi.waitFor(() =>
      expect(
        client
          .getQueryCache()
          .getAll()
          .some((query) => query.state.status === "error"),
      ).toBe(true),
    );
    if (gone) {
      await vi.waitFor(() =>
        expect(document.querySelector('[role="alert"] h2')?.textContent).toBe(
          "This page isn't available",
        ),
      );
      expect(session.dock.get().page).toBeNull();
      expect(document.querySelector("iframe")).toBeNull();
      expect(document.body.textContent).not.toContain(detail.title);
    } else {
      expect(document.querySelector('[role="alert"] h2')).toBeNull();
      expect(session.dock.get().page?.title).toBe(detail.title);
    }
    expect(document.querySelector('[aria-label="Pin page"]') === null).toBe(gone);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    vi.unstubAllGlobals();
  }
});
