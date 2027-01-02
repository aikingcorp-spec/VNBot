// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { BillingStatus } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.flatMap((part, index) => [part, values[index] ?? ""]).join("");
  return {
    useLingui: () => ({ t, i18n: { locale: "en" } }),
    Trans: ({ children }: { children?: ReactNode }) => children,
  };
});

const organizationsState = vi.hoisted(() => ({
  value: {
    organizations: [] as Array<{ id: string; name: string; spaceIds: string[] }>,
    activeOrganizationId: null as string | null,
  },
}));
vi.mock("../../../lib/spaces/organizations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/spaces/organizations")>()),
  useOrganizations: () => organizationsState.value,
}));

import { createQueryRoot as createRoot } from "../../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import type { BillingInvoice } from "./BillingOverview";
import { BillingOverview } from "./BillingOverview";

/** A Pro own-key plan on a deployment that sells no model credits. */
const status = {
  funding: "byok",
  creditPurchasesEnabled: false,
  balanceUsd: 0,
  monthlyAmountCents: null,
  byokPriceCents: 4900,
  byokInterval: "month",
  byokAnnualPriceCents: null,
  byokTier: "pro",
  byokTiers: [
    {
      tier: "standard",
      name: "Standard",
      monthlyPriceCents: 1500,
      annualPriceCents: null,
      computerSize: "standard",
      computerHours: 100,
    },
    {
      tier: "pro",
      name: "Pro",
      monthlyPriceCents: 4900,
      annualPriceCents: null,
      computerSize: "large",
      computerHours: 400,
    },
  ],
  byokFreeUntil: null,
  access: true,
  canManage: true,
  trialAvailable: false,
  trialDays: 7,
  state: "active",
  price: { amount: 4900, currency: "usd", interval: "month", intervalCount: 1 },
  seats: 1,
  trialEndsAt: null,
  currentPeriodEndsAt: "2030-01-15T00:00:00.000Z",
  cancelAtPeriodEnd: false,
  hasCustomer: true,
  computerHoursLeft: 60,
  computerHoursResetAt: "2030-01-15T00:00:00.000Z",
} satisfies BillingStatus;

let storageGb = 0;
const requests: Array<{ url: string; body: string }> = [];

beforeEach(() => {
  i18n.activate("en");
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      requests.push({ url: request.url, body: await request.clone().text() });
      if (request.url.endsWith("/billing/storageUsage"))
        return Response.json({
          json: {
            usedBytes: storageGb * 1e9,
            computerBytes: 1e9,
            fileBytes: storageGb * 1e9,
            limitBytes: 10e9,
          },
        });
      if (request.url.endsWith("/billing/computerUsage")) {
        // 40 of 100 hours used: 30 on the Team Computer and 10 on a bot's own computer.
        return Response.json({
          json: {
            computers: [
              { id: "team", scope: "team", botName: null, hours: 30 },
              { id: "own", scope: "dedicated", botName: "Researcher", hours: 10 },
            ],
            otherHours: 0,
          },
        });
      }
      return Response.json({ json: { ...status, byokTier: "standard" } });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  requests.length = 0;
  document.body.innerHTML = "";
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

async function render(
  invoices: readonly BillingInvoice[] | null | undefined,
  shown: BillingStatus = status,
  retryInvoices?: () => void,
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <SpaceRpcProvider spaceId="space-a">
        <BillingOverview
          status={shown}
          invoices={invoices}
          retryInvoices={retryInvoices}
          refresh={async () => {}}
        />
      </SpaceRpcProvider>,
    );
  });
  if (shown === status)
    await vi.waitFor(() => expect(container.textContent).toContain("Computer allowance left60%"));
  return { container, unmount: () => act(() => root.unmount()) };
}

it("hides prepaid history from members and lets an admin retry a failed read", async () => {
  const member = await render([], { ...status, prepaid: true, canPay: false });
  expect(member.container.querySelector("#billing-invoices-heading")).toBeNull();
  await member.unmount();
  const retry = vi.fn();
  const admin = await render(undefined, { ...status, prepaid: true, canPay: true }, retry);
  expect(admin.container.textContent).not.toContain("No invoices yet");
  admin.container.querySelector<HTMLButtonElement>('[role="alert"] button')?.click();
  expect(retry).toHaveBeenCalledOnce();
  await admin.unmount();
});
it("B01 shows the trial compute percentage", async () => {
  const { container, unmount } = await render(null, {
    ...status,
    state: "trialing",
    prepaid: true,
    computerUsagePercent: 37,
  });
  expect(container.textContent).toContain("Hạn mức bot làm việc tháng này37%");
  await unmount();
});

it("leads with the plan and its renewal, then the allowance as a share left", async () => {
  const { container, unmount } = await render(null);
  const sections = [...container.querySelectorAll("section")];
  expect(sections.map((section) => section.getAttribute("aria-labelledby"))).toEqual([
    "billing-plan-heading",
    "billing-usage-heading",
    "billing-invoices-heading",
  ]);
  const plan = sections[0]!.textContent ?? "";
  expect(plan).toContain("Your subscription or API key");
  // A plan running normally carries only its tier chip; its renewal date says it is live.
  expect(
    [...sections[0]!.querySelectorAll('[data-slot="badge"]')].map((badge) => badge.textContent),
  ).toEqual(["Pro"]);
  expect(plan).toContain("Renews");
  expect(plan).toContain("8 vCPU and 16 GB RAM");
  expect(plan).toContain("$49");
  const usage = sections[1]!.textContent ?? "";
  expect(usage).toContain("Team Computer30%");
  expect(usage).toContain("Researcher’s computer10%");
  expect(usage).not.toMatch(/hours?/i);
  expect(sections[2]!.textContent).toContain("Invoices appear here after each payment.");
  await unmount();
});

it("lists each receipt with its status and amount", async () => {
  const { container, unmount } = await render([
    {
      id: "in_1",
      number: "VNB-0001",
      issuedAt: "2029-12-15T00:00:00.000Z",
      amountMinor: 4900,
      currency: "usd",
      status: "paid",
    },
    {
      id: "in_2",
      number: null,
      issuedAt: "2029-11-15T00:00:00.000Z",
      amountMinor: 1500,
      currency: "usd",
      status: "failed",
    },
  ]);
  const rows = [...container.querySelectorAll("#billing-invoices-heading ~ ul > li")];
  expect(rows).toHaveLength(2);
  // Paid is the normal case and is not marked; only the failed one is.
  expect(rows[0]!.querySelector('[data-slot="badge"]')).toBeNull();
  expect(rows[0]!.textContent).toContain("$49");
  expect(rows[1]!.querySelector('[data-slot="badge"]')?.textContent).toBe("Failed");
  await unmount();
});

it("changes a live plan's tier from the plan picker after a confirmation", async () => {
  const { container, unmount } = await render(null);
  const trigger = container.querySelector('[aria-label="Plan"]') as HTMLElement | null;
  expect(trigger?.textContent).toContain("Pro");
  await act(async () => trigger?.click());
  const standard = await vi.waitFor(() => {
    const option = [...document.body.querySelectorAll('[role="option"]')].find((node) =>
      node.textContent?.startsWith("Standard"),
    );
    expect(option).toBeDefined();
    return option as HTMLElement;
  });
  await act(async () => standard.click());
  const confirm = await vi.waitFor(() => {
    const button = [...document.body.querySelectorAll('[role="alertdialog"] button')].find(
      (node) => node.textContent === "Switch",
    );
    expect(button).toBeDefined();
    return button as HTMLElement;
  });
  await act(async () => confirm.click());
  await vi.waitFor(() =>
    expect(requests.some((request) => request.url.endsWith("/billing/changeTier"))).toBe(true),
  );
  const change = requests.find((request) => request.url.endsWith("/billing/changeTier"));
  expect(change?.body).toContain('"tier":"standard"');
  await unmount();
});

it("shows Expires and a Renew button that creates a prepaid order when prepaid is enabled", async () => {
  const assign = vi.fn();
  const originalLocation = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...originalLocation, assign },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      requests.push({ url: request.url, body: await request.clone().text() });
      if (request.url.endsWith("/billing/storageUsage"))
        return Response.json({ json: { usedBytes: storageGb * 1e9, limitBytes: 10e9 } });
      if (request.url.endsWith("/billing/computerUsage")) {
        return Response.json({ json: { computers: [], otherHours: 0 } });
      }
      if (request.url.endsWith("/billing/createOrder")) {
        return Response.json({ json: { id: "ord_renew_1" } });
      }
      return Response.json({ json: {} });
    }),
  );

  const prepaidStatus: BillingStatus = {
    ...status,
    prepaid: true,
    canPay: true,
    canManage: false,
    byokAnnualPriceCents: 7_990_000,
    byokPriceCents: 799_000,
    price: { amount: 799_000, currency: "vnd", interval: "month", intervalCount: 1 },
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <SpaceRpcProvider spaceId="space-a">
          <BillingOverview status={prepaidStatus} invoices={[]} refresh={async () => {}} />
        </SpaceRpcProvider>,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toContain("Expires"));
    expect(container.textContent).not.toContain("Renews");
    const renew = [...container.querySelectorAll("button")].find(
      (node) => node.textContent === "Gia hạn",
    )!;
    expect(renew).toBeDefined();
    expect(container.textContent).toContain("Switch to yearly");
    await act(async () => renew.click());
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith("/billing/pay/ord_renew_1?space=space-a"),
    );
    const createCall = requests.find((request) => request.url.endsWith("/billing/createOrder"));
    expect(createCall?.body).toContain('"tier":"pro"');
  } finally {
    await act(() => root.unmount());
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
  }
});
it.each([2, 8, 10])("B16 shows storage at %i GB out of 10", async (gb) => {
  storageGb = gb;
  const { container, unmount } = await render(null, {
    ...status,
    prepaid: true,
    computerUsagePercent: 40,
  });
  await vi.waitFor(() =>
    expect(
      container.querySelector('[aria-label="Lưu trữ file"]')?.getAttribute("aria-valuenow"),
    ).toBe(String(gb * 10)),
  );
  // The allowance is for files; a bot computer has its own disk.
  expect(container.textContent).toContain("Lưu trữ file");
  expect(container.textContent).not.toContain("Máy bot 1 GB");
  expect(container.textContent).toContain(`${gb} / 10 GB`);
  expect(container.textContent?.includes("Sắp đầy")).toBe(gb >= 8);
  expect(
    container
      .querySelector('[aria-label="Hạn mức bot làm việc tháng này"]')
      ?.getAttribute("aria-valuenow"),
  ).toBe("40");
  await unmount();
});
it("B09 opens the order for an underpaid or paid prepaid invoice", async () => {
  const { container, unmount } = await render(
    [
      {
        id: "order-short",
        issuedAt: "2030-01-01",
        number: null,
        currency: "vnd",
        amountMinor: 199000,
        receivedAmount: 100000,
        status: "underpaid",
      },
      {
        id: "order-paid",
        issuedAt: "2030-01-01",
        number: "VNBEXAMPLE",
        currency: "vnd",
        amountMinor: 100,
        receivedAmount: 100,
        status: "paid",
      },
    ],
    { ...status, prepaid: true },
  );
  expect(
    container.querySelector('a[href="/billing/pay/order-short?space=space-a"]')?.textContent,
  ).toContain("Còn thiếu 99.000 đ");
  expect(
    container.querySelector('a[href="/billing/pay/order-paid?space=space-a"]')?.textContent,
  ).toBe("VNBEXAMPLE");
  await unmount();
});

it("names the organization a plan belongs to when the account is in several", async () => {
  organizationsState.value = {
    organizations: [
      { id: "personal", name: "Personal", spaceIds: ["space-b"] },
      { id: "company", name: "Khoa Company", spaceIds: ["space-a"] },
    ],
    activeOrganizationId: "personal",
  };
  try {
    const { container, unmount } = await render(null);
    expect(container.querySelector("[data-testid=billing-organization]")?.textContent).toBe(
      "Gói của Khoa Company",
    );
    await unmount();
  } finally {
    organizationsState.value = { organizations: [], activeOrganizationId: null };
  }
});

it("does not name the organization when the account has only one", async () => {
  const { container, unmount } = await render(null);
  expect(container.querySelector("[data-testid=billing-organization]")).toBeNull();
  await unmount();
});

const creditStatus: BillingStatus = {
  ...status,
  prepaid: true,
  byokTiers: status.byokTiers.map((offer) => ({
    ...offer,
    computerCredits: offer.tier === "pro" ? 4000 : 2000,
  })),
  computerUsagePercent: 32,
  computerCredits: { left: 1350, total: 2000 },
};

it("shows credits left, when more come, and that chat spends none", async () => {
  const { container, unmount } = await render(null, creditStatus);
  const text = container.textContent ?? "";
  expect(text).toContain("Còn 1,350/2,000 credits");
  expect(text).toContain("Gia hạn để có credits mới từ ngày");
  expect(text).toContain("Trò chuyện khi máy bot đang tắt không tốn credits.");
  expect(text).toContain("4,000 credits mỗi tháng");
  expect(text).not.toMatch(/32%|vCPU|RAM|Hạn mức bot làm việc/);
  await unmount();
});

it.each([
  [
    "a date new credits arrive by themselves",
    { computerCredits: { left: 5, total: 2000, arrivesAt: "2030-02-15T00:00:00.000Z" } },
    "Credits mới về ngày",
  ],
  [
    "a trial",
    { state: "trialing" as const, computerCredits: { left: 0, total: 500 } },
    "Chọn gói để có thêm credits.",
  ],
])("says where the next credits come from for %s", async (_case, change, text) => {
  const { container, unmount } = await render(null, { ...creditStatus, ...change });
  expect(container.textContent).toContain(text);
  await unmount();
});

it("shows a free trial as free, with the plans as the only next step", async () => {
  const { container, unmount } = await render(null, {
    ...creditStatus,
    state: "trialing",
    trialEndsAt: "2030-01-15T00:00:00.000Z",
    computerCredits: { left: 196, total: 200, gift: { left: 50 } },
  });
  const text = container.textContent ?? "";
  expect(text).toContain("Free trial");
  expect(text).toContain("Còn 246 credits");
  expect(text).toContain("Của gói: còn 196/200 credits");
  expect(text).not.toMatch(/\$49|credits mỗi tháng|Gia hạn|Switch to yearly/);
  expect(button("Xem gói")).toBeTruthy();
  await unmount();
});

it.each([
  ["pending", true],
  ["expired", false],
] as const)("opens a %s order again from its invoice: %s", async (invoiceStatus, opens) => {
  const { container, unmount } = await render(
    [
      {
        id: "order-1",
        number: "VNB0001",
        issuedAt: "2030-01-01T00:00:00.000Z",
        amountMinor: 100_000,
        receivedAmount: 0,
        currency: "vnd",
        status: invoiceStatus,
      },
    ],
    creditStatus,
  );
  expect(Boolean(container.querySelector('a[href*="order-1"]'))).toBe(opens);
  await unmount();
});

it("says bought credits are kept once the plan has ended", async () => {
  const ended = { ...creditStatus, state: "canceled" as const };
  const kept = await render(null, {
    ...ended,
    computerCredits: { left: 0, total: 0 },
    keptCredits: 1200,
  });
  expect(kept.container.textContent).toContain("Bạn còn 1.200 credits đã mua. Số này không mất");
  await kept.unmount();
  const none = await render(null, { ...ended, computerCredits: { left: 0, total: 0 } });
  expect(none.container.textContent).not.toContain("credits đã mua");
  await none.unmount();
});

it("says credits ran out, not a usage allowance", async () => {
  const { container, unmount } = await render(null, {
    ...creditStatus,
    computerUsagePercent: 100,
    computerCredits: { left: 0, total: 2000 },
  });
  expect(container.textContent).toContain("Bạn đã dùng hết credits.");
  expect(container.textContent).not.toContain("hạn mức máy Cloud");
  await unmount();
});

const topUp = {
  vndPerCredit: 300,
  minCredits: 50,
  stepCredits: 50,
  maxCredits: 1000,
  vatRatePercent: 8,
};
const friendInvites = {
  url: "https://app.example.test/sign-up?ref=mine2345",
  used: 2,
  limit: 3,
  earnedCredits: 130,
  credits: { trial: 10, standard: 40, pro: 90 },
  friendCredits: 7,
  giftMonths: 2,
  canClaim: true,
};

const button = (name: string) =>
  [...document.body.querySelectorAll("button")].find((el) => el.textContent?.trim() === name)!;

function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("lists gifted and bought credits apart from the plan's, in the order they are spent", async () => {
  const { container, unmount } = await render(null, {
    ...creditStatus,
    computerCredits: {
      left: 1350,
      total: 2000,
      gift: { left: 130, expiresAt: "2030-03-01T00:00:00.000Z" },
      bought: { left: 200 },
    },
  });
  const text = container.textContent ?? "";
  expect(text).toMatch(
    /Còn 1,680 credits.*Của gói: còn 1,350\/2,000 credits.*Được tặng: còn 130 credits.*Đã mua: còn 200 credits/,
  );
  expect(text).not.toContain("Nạp thêm credits");
  await unmount();
});

it("sells only amounts on offer and opens the order it made", async () => {
  const { unmount } = await render(null, { ...creditStatus, topUp });
  await act(async () => button("Nạp thêm credits").click());
  const amount = document.body.querySelector<HTMLInputElement>('input[type="number"]')!;
  expect(document.body.textContent).toContain("16.200đ");
  await act(async () => type(amount, "75"));
  expect(document.body.textContent).toContain("Nhập từ 50 đến 1,000, mỗi nấc 50 credits.");
  expect(button("Tiếp tục thanh toán").disabled).toBe(true);
  await act(async () => type(amount, "200"));
  expect(document.body.textContent).toContain("64.800đ");
  await act(async () => button("Tiếp tục thanh toán").click());
  await vi.waitFor(() =>
    expect(requests.find(({ url }) => url.endsWith("/billing/createTopUpOrder"))?.body).toContain(
      '"credits":200',
    ),
  );
  await unmount();
});

it("shows invite totals and takes a pasted invite link as the code", async () => {
  const { container, unmount } = await render(null, { ...creditStatus, friendInvites });
  expect(container.textContent).toContain("Đã nhận 130 creditsĐã dùng 2/3 lượt mời");
  await act(async () => button("Mời bạn").click());
  const dialog = document.body.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Bạn ấy mua gói Pro90 credits");
  expect(dialog.textContent).toContain("Người được mời cũng nhận 7 credits");
  const [link, code] = dialog.querySelectorAll("input");
  expect(link!.value).toBe(friendInvites.url);
  await act(async () => type(code!, " https://app.example.test/sign-up?ref=friend42 "));
  await act(async () => button("Dùng mã").click());
  await vi.waitFor(() =>
    expect(requests.find(({ url }) => url.endsWith("/billing/claimReferral"))?.body).toContain(
      '"code":"friend42"',
    ),
  );
  await unmount();
});

it("offers no link once every invite is used and no code field after paying", async () => {
  const { url: _url, ...spent } = friendInvites;
  const { unmount } = await render(null, {
    ...creditStatus,
    friendInvites: { ...spent, used: 3, canClaim: false },
  });
  await act(async () => button("Xem").click());
  const dialog = document.body.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Bạn đã dùng hết lượt mời.");
  expect(dialog.querySelectorAll("input")).toHaveLength(0);
  await unmount();
});

it.each([
  ["standard", "active", "tier", "The value left on your current plan is deducted."],
  ["standard", "active", "yearly", "The value left on your current plan is deducted."],
  ["pro", "active", "tier", "Your new period extends from your current expiry date."],
] as const)("explains a prepaid change from %s (%s, %s)", async (tier, state, action, expected) => {
  const { container, unmount } = await render(null, {
    ...status,
    prepaid: true,
    state,
    byokTier: tier,
    byokAnnualPriceCents: 6600,
    byokTiers: status.byokTiers.map((offer) => ({ ...offer, annualPriceCents: 6600 })),
  });
  try {
    if (action === "yearly") {
      const button = [...container.querySelectorAll("button")].find((node) =>
        node.textContent?.startsWith("Switch to yearly"),
      );
      await act(async () => button!.click());
    } else {
      await act(async () => container.querySelector<HTMLElement>('[aria-label="Plan"]')!.click());
      const label = tier === "standard" ? "Pro" : "Standard";
      const option = await vi.waitFor(() => {
        const item = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find(
          (node) => node.textContent?.startsWith(label),
        );
        expect(item).toBeDefined();
        return item!;
      });
      await act(async () => option.click());
    }
    const dialog = await vi.waitFor(() => {
      const node = document.body.querySelector('[role="alertdialog"]');
      expect(node).not.toBeNull();
      return node!;
    });
    expect(dialog.textContent?.replace(/\s+/g, " ")).toContain(expected);
    if (action === "yearly")
      expect(dialog.textContent).toContain("See the exact amount on the payment page.");
  } finally {
    await unmount();
  }
});
