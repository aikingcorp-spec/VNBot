// @vitest-environment jsdom

import { deferred } from "@rakazo/core/test-async";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { takeInitialBootstrap } from "../lib/bootstrap";
import { useSpaceEpoch } from "../lib/spaces/space-epoch";
import { useShellBootstrap } from "./use-shell-bootstrap";

vi.mock("../lib/auth/auth", () => ({
  authClient: { useSession: () => ({ data: null }), $store: { notify: vi.fn() } },
}));
vi.mock("@rakazo/i18n/identity-display", () => ({
  identityLabels: () => ({ bot: "Bot", group: "Group", space: "Space" }),
}));

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

function Probe() {
  const { rpc } = useShellBootstrap();
  return (
    <button type="button" onClick={() => void rpc.me()}>
      Refresh
    </button>
  );
}

function MountedShell() {
  return <Probe key={useSpaceEpoch()} />;
}

it.each([null, "new-space"])(
  "recovers a mounted shell without overriding a newer selection (%s)",
  async (selection) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.setItem("rakazo:space-id", "removed");
    const checking = deferred<void>();
    const resume = deferred<void>();
    const requests: Array<string | null> = [];
    vi.stubGlobal("fetch", async (request: Request, init: RequestInit) => {
      const space = new Headers(init.headers).get("x-rakazo-space-id");
      if (request.url.endsWith("/rpc/organizations/list")) {
        checking.resolve();
        await resume.promise;
        return Response.json({ json: { organizations: [{ spaceIds: ["home"] }] } });
      }
      if (request.url.endsWith("/rpc/bootstrap") && space === "removed") {
        return Response.json({ json: { code: "UNAUTHORIZED", status: 401 } }, { status: 401 });
      }
      if (request.url.endsWith("/rpc/me")) requests.push(space);
      return Response.json({ json: { me: { spaceId: "home", labs: [] } } });
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      const loading = takeInitialBootstrap();
      await checking.promise;
      await act(async () =>
        root.render(
          <StrictMode>
            <BrowserRouter>
              <MountedShell />
            </BrowserRouter>
          </StrictMode>,
        ),
      );
      if (selection) {
        localStorage.setItem("rakazo:space-id", selection);
        resume.resolve();
        await expect(loading).rejects.toMatchObject({ status: 401 });
        expect(localStorage.getItem("rakazo:space-id")).toBe(selection);
        return;
      }
      await act(async () => {
        resume.resolve();
        expect((await loading).me.spaceId).toBe("home");
      });
      expect(localStorage.getItem("rakazo:space-id")).toBeNull();
      await act(async () => host.querySelector("button")!.click());
      expect(requests).toEqual([null]);
    } finally {
      await act(async () => root.unmount());
    }
  },
);
