// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
// @vitest-environment jsdom
import type { CloudOperationsRole } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const access = vi.hoisted(() => ({
  me: vi.fn(),
  status: vi.fn(),
  subscribe: vi.fn(),
}));

const reads = vi.hoisted(() => ({
  summary: vi.fn(),
  signupSources: vi.fn(),
  orders: vi.fn(),
  customers: vi.fn(),
  computers: vi.fn(),
  grants: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("../../../../lib/query/query", () => ({
  useSpaceQueries: () => ({
    me: { queryOptions: () => ({ queryKey: ["me"], queryFn: access.me }) },
    releaseFreshness: {
      queryOptions: () => ({ queryKey: ["freshness"], queryFn: async () => null }),
    },
    notifications: { subscribe: { call: access.subscribe } },
    cloudOperations: Object.fromEntries(
      Object.entries(reads).map(([name, read]) => [
        name,
        {
          key: () => [name],
          queryOptions: () => ({ queryKey: [name], queryFn: () => read() }),
        },
      ]),
    ),
  }),
  useSave: () => ({ pending: false, error: null, run: vi.fn() }),
}));
vi.mock("../../../../components/WindowChrome", () => ({ WindowChrome: () => null }));
vi.mock("../../ServerUpdateSection", () => ({ ServerUpdateSection: () => null }));
vi.mock("./CloudOperationsUnlock", () => ({
  CloudOperationsUnlock: () => <button type="button">Confirm with a passkey</button>,
  useKeepOpen: () => undefined,
  useOperationsConfirmation: () => access.status(),
}));

import { AdminPage } from "../../AdminPage";
import { CloudOperationsPage, CloudOperationsShell } from "./CloudOperationsPage";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  access.me.mockReset();
  access.status.mockReset();
  access.subscribe.mockReset();
  for (const read of Object.values(reads))
    read.mockReset().mockResolvedValue({ rows: [], next: null });
  reads.summary.mockResolvedValue({
    newTrials: 0,
    phoneCodes: null,
    runningComputers: 0,
    machineCostMicros: 0,
    waitingInvoices: 0,
  });
  reads.signupSources.mockResolvedValue({
    channels: [],
    referringDomains: [],
    utmSources: [],
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(route: string, role?: CloudOperationsRole) {
  await act(async () => {
    root.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path="/admin" element={<AdminPage />} />
            <Route
              path="/admin/cloud/:section?"
              element={role ? <CloudOperationsShell role={role} /> : <CloudOperationsPage />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

function links() {
  return [...container.querySelectorAll("nav a")].map((link) => link.getAttribute("href"));
}

it("shows accounting only orders and a neutral empty state", async () => {
  await render("/admin/cloud/orders", "accounting");
  expect(links()).toEqual(["/admin/cloud/orders"]);
  await vi.waitFor(() => expect(container.textContent).toContain("No orders yet."));
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("shows viewer read links and labels loading and empty states", async () => {
  const pending = deferred<{ rows: []; next: null }>();
  reads.customers.mockReturnValue(pending.promise);
  await render("/admin/cloud/customers", "viewer");
  expect(links()).toEqual([
    "/admin/cloud",
    "/admin/cloud/customers",
    "/admin/cloud/orders",
    "/admin/cloud/computers",
    "/admin/cloud/audit",
    "/admin/cloud/grants",
  ]);
  expect(container.querySelector('[role="status"]')?.textContent).toContain("Loading");
  await act(async () => pending.resolve({ rows: [], next: null }));
  await vi.waitFor(() => expect(container.textContent).toContain("No customers found."));
});

it("shows signup source counts on overview for viewers and owners", async () => {
  reads.signupSources.mockResolvedValue({
    channels: [
      { label: "Facebook", last30Days: 3, allTime: 5 },
      { label: "Khác", last30Days: 1, allTime: 2 },
    ],
    referringDomains: [{ label: "example.com", last30Days: 2, allTime: 2 }],
    utmSources: [{ label: "launch", last30Days: 1, allTime: 4 }],
  });
  await render("/admin/cloud", "viewer");
  await vi.waitFor(() =>
    expect(container.textContent).toContain("Where customers heard about VNBot"),
  );
  const block = container.querySelector('[data-testid="cloud-signup-sources"]');
  expect(block?.textContent).toContain("Facebook");
  expect(block?.textContent).toContain("Khác");
  expect(block?.textContent).toContain("example.com");
  expect(block?.textContent).toContain("launch");
});

it("gives server admins the access management link and a neutral audit empty state", async () => {
  await render("/admin/cloud/audit", "admin");
  expect(links()).toContain("/admin/cloud/grants");
  await vi.waitFor(() => expect(container.textContent).toContain("No activity yet."));
});

it("lets viewers read the access list without offering changes", async () => {
  reads.grants.mockResolvedValue({
    rows: [{ email: "viewer@example.test", role: "viewer" }],
    next: null,
  });
  await render("/admin/cloud/grants", "viewer");
  await vi.waitFor(() => expect(container.textContent).toContain("viewer@example.test"));
  const buttons = [...container.querySelectorAll("button")].map((button) => button.textContent);
  expect(buttons).not.toContain("Add person");
  expect(
    container.querySelector('button[aria-label="Manage access for viewer@example.test"]'),
  ).toBeNull();
});

it("keeps operations off the admin landing page when prepaid billing is unavailable", async () => {
  access.me.mockResolvedValue({ isAdmin: true });
  await render("/admin/cloud");
  await vi.waitFor(() => expect(links()).toContain("/admin/access"));
  expect(links()).not.toContain("/admin/cloud");
  expect(access.status).not.toHaveBeenCalled();
});

it("takes accounting to the passkey gate before making any order read", async () => {
  access.me.mockResolvedValue({ isAdmin: false, cloudOperationsRole: "accounting" });
  access.status.mockReturnValue({ data: { hasDevice: true, expiresAt: null } });
  await render("/admin");
  await vi.waitFor(() => expect(container.textContent).toContain("Confirm with a passkey"));
  expect(links()).toEqual([]);
  expect(reads.orders).not.toHaveBeenCalled();
  expect(access.subscribe).not.toHaveBeenCalled();
});

it.each([
  ["computers", "No computers are running."],
  ["grants", "No one has been granted access."],
])("shows a neutral empty state for %s", async (section, copy) => {
  await render(`/admin/cloud/${section}`, "viewer");
  await vi.waitFor(() => expect(container.textContent).toContain(copy));
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
