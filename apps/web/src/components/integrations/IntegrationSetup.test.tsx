// @vitest-environment ctrl-dom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IntegrationSetup } from "./IntegrationSetup";

const api = vi.hoisted(() => ({ capabilities: { catalogSearch: vi.fn() } }));

vi.mock("../../lib/query/rpc", () => ({ rpc: api }));
const onPick = vi.fn();
const onEndpoint = vi.fn();

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.capabilities.catalogSearch.mockReset().mockResolvedValue({ enabled: true, results: [] });
  onPick.mockReset();
  onEndpoint.mockReset();
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("does not search on open without a query", async () => {
  await act(async () =>
    root.render(
      <StrictMode>
        <IntegrationSetup onPick={onPick} onEndpoint={onEndpoint} />
      </StrictMode>,
    ),
  );
  expect(host.querySelector("input")?.value).toBe("");
  expect(host.textContent).not.toContain("No remote MCP servers found");
  expect(api.capabilities.catalogSearch).not.toHaveBeenCalled();
});

async function searchCatalog(query: string) {
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
}

async function selectTracker(type: "oauth" | "none" | "bearer") {
  api.capabilities.catalogSearch.mockResolvedValue({
    enabled: true,
    results: [
      {
        domain: "tracker.example",
        name: "Tracker",
        description: "",
        pageUrl: null,
        surfaces: [
          {
            slug: "tracker-mcp",
            kind: "mcp",
            source: "https://mcp.tracker.example/mcp",
            auth: { type, headerName: null, note: null },
          },
        ],
      },
    ],
  });
  await act(async () => root.render(<IntegrationSetup onPick={onPick} onEndpoint={onEndpoint} />));
  await searchCatalog("tracker");
  await vi.waitFor(() => expect(host.textContent).toContain("Tracker"));
  const connect = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Connect" && !button.closest("details"),
  );
  await act(async () => connect?.click());
}

it.each(["oauth", "none", "bearer"] as const)(
  "opens the common form with %s authentication",
  async (type) => {
    await selectTracker(type);
    expect(onPick).toHaveBeenCalledExactlyOnceWith({
      name: "Tracker",
      source: "https://mcp.tracker.example/mcp",
      auth: { type, headerName: null, note: null },
    });
  },
);

it("opens the common form for a manually entered URL", async () => {
  await act(async () => root.render(<IntegrationSetup onPick={onPick} onEndpoint={onEndpoint} />));
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Server URL"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "https://mcp.example.test/mcp",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const connect = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Connect",
  );
  await act(async () => connect?.click());
  expect(onEndpoint).toHaveBeenCalledExactlyOnceWith("https://mcp.example.test/mcp");
});
