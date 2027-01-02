// @vitest-environment ctrl-dom

import { i18n } from "@lingui/core";
import type { BillingStatus } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { toast } from "@rakazo/ui-web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const billing = vi.hoisted(() => ({
  status: vi.fn(),
  trialDeviceCheck: vi.fn(async () => ({ script: null as string | null })),
  requestTrialCode: vi.fn(),
  verifyTrialCode: vi.fn(),
  benefits: vi.fn(async () => ({ offers: [] })),
  demoQuote: vi.fn(),
  createDemoOrder: vi.fn(),
  checkout: vi.fn(),
  createOrder: vi.fn(),
  portal: vi.fn(),
  selectFunding: vi.fn(),
  purchaseCredits: vi.fn(),
}));
const accountMenuDisabled: Array<boolean> = vi.hoisted(() => []);

const space = vi.hoisted(() => ({ selected: null as string | null }));
const collect = vi.hoisted(() => vi.fn<() => Promise<string>>());
vi.mock(import("../../lib/billing/enterprise/trial-device"), async (importOriginal) => {
  const { startTrialDeviceCheck } = await importOriginal();
  return {
    startTrialDeviceCheck: (client, options) =>
      startTrialDeviceCheck(client, {
        ...options,
        load: async () => ({ default: async () => collect }),
      }),
  };
});
vi.mock("../../lib/auth/auth-capabilities", () => ({
  fetchAuthCapabilities: async () => ({ billing: true }),
}));
vi.mock("../../lib/bootstrap", () => ({ peekInitialBootstrap: () => undefined }));
vi.mock("../../pages/auth/Auth", () => ({ AuthFrame: () => null, submitClass: "" }));
vi.mock("../../lib/query/rpc", () => {
  const organizations = {
    list: async () => ({
      organizations: [
        { id: "org-a", spaceIds: ["space-a"] },
        { id: "org-b", spaceIds: ["space-b"] },
      ],
      activeOrganizationId: "org-a",
    }),
  };
  const rpc = { billing, organizations, bots: { list: async () => [] } };
  return {
    rpc: { ...rpc, me: async () => ({ billingEnabled: true, spaceId: "space-a" }) },
    rpcForSpace: (id: string) => (id === "space-a" ? rpc : { billing: {} }),
    createSpaceRpc: () => ({ ...rpc }),
    selectedSpaceId: () => space.selected,
    SPACE_SELECTED_EVENT: "rakazo:space-selected",
    clearSpaceSelection: () => undefined,
  };
});
vi.mock("../spaces/OrganizationMembersSettings", () => ({
  OrganizationMembersSettings: ({ organization }: { organization: { id: string } }) => (
    <div>Members of {organization.id}</div>
  ),
}));
vi.mock("../account/AccountMenu", () => ({
  AccountMenu: ({ disabled }: { disabled?: boolean }) => {
    accountMenuDisabled.push(Boolean(disabled));
    return <div data-testid="account-menu" />;
  },
}));
vi.mock("@rakazo/ui-web", async () => {
  const Button = ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & {
    variant?: string;
    size?: string;
    render?: { props: { href: string } };
  }) =>
    props.render ? (
      <a href={props.render.props.href}>{props.children}</a>
    ) : (
      <button type="button" {...props} />
    );
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const { SectionHeading, cn } =
    await vi.importActual<typeof import("@rakazo/ui-web")>("@rakazo/ui-web");
  return {
    toast: { error: vi.fn() },
    SectionHeading,
    cn,
    Button,
    Badge: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
    Skeleton: (props: ComponentProps<"div">) => <div {...props} />,
    Card: Container,
    CardContent: Container,
    CardFooter: Container,
    CardHeader: Container,
    AlertDialog: Container,
    AlertDialogAction: Button,
    AlertDialogCancel: Button,
    AlertDialogContent: Container,
    AlertDialogDescription: Container,
    AlertDialogFooter: Container,
    AlertDialogHeader: Container,
    AlertDialogTitle: Container,
    Dialog: Container,
    DialogContent: Container,
    DialogDescription: Container,
    DialogHeader: Container,
    DialogTitle: Container,
    Select: Container,
    SelectContent: Container,
    SelectGroup: Container,
    SelectItem: Container,
    SelectTrigger: Container,
    SelectValue: Container,
    ...(await import("@rakazo/ui-web/components/ui/toggle-group")),
  };
});

import { QueryUserProvider } from "../../lib/query/query";
import { CreditChoice } from "./CreditChoice";
import { SubscriptionGate } from "./SubscriptionGate";

i18n.activate("en");

const status = {
  canManage: true,
  creditPurchasesEnabled: true,
  byokPriceCents: 1000,
  byokFreeUntil: "2030-01-15T12:00:00.000Z",
  trialAvailable: false,
  trialDays: 7,
};

const assign = vi.fn();

function buttonByLabel(container: HTMLElement, label: string) {
  const found = container.querySelector(`button[aria-label="${label}"]`);
  expect(found, `button ${label}`).toBeDefined();
  return found as HTMLButtonElement;
}

async function renderChoice(choice: object = status, billingEnabled?: boolean) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <CreditChoice
          status={choice as never}
          client={{ billing } as never}
          billingEnabled={billingEnabled}
        />
      </QueryClientProvider>,
    );
    await flush();
  });
  return { container, root };
}

async function settle(action: () => void) {
  await act(async () => {
    action();
    await flush();
  });
}

beforeEach(() => {
  vi.stubGlobal("location", { assign });
});

afterEach(() => {
  space.selected = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  accountMenuDisabled.length = 0;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

async function openTrial() {
  space.selected = "space-a";
  billing.status.mockResolvedValue({
    ...status,
    funding: "byok",
    access: false,
    prepaid: true,
    phoneTrialRequired: true,
    trialAvailable: true,
    creditPurchasesEnabled: false,
    byokTiers: [
      { tier: "standard", name: "Starter", monthlyPriceCents: 1000, computerSize: "standard" },
    ],
  });
  billing.requestTrialCode.mockResolvedValue({ resendAfterSeconds: 60 });
  billing.verifyTrialCode.mockResolvedValue({ ok: true });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await settle(() =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <SubscriptionGate fallback={null}>app</SubscriptionGate>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  const start = '[data-testid="phone-trial-banner"] button';
  await vi.waitFor(async () => {
    await act(flush);
    expect(container.querySelector(start)).not.toBeNull();
  }, 20_000);
  await settle(() => container.querySelector<HTMLButtonElement>(start)!.click());
  return {
    async submit(value: string) {
      const input = container.querySelector("input")!;
      await settle(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle(() => input.form!.requestSubmit());
    },
    close() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

it("requests and verifies the trial for the displayed Space when another tab changes selection", async () => {
  const trial = await openTrial();
  try {
    space.selected = "space-b";
    await trial.submit("0912345678");
    expect(billing.requestTrialCode).toHaveBeenCalledWith({ phone: "0912345678" });
    space.selected = "space-c";
    await trial.submit("654321");
    expect(billing.verifyTrialCode).toHaveBeenCalledWith({ phone: "0912345678", code: "654321" });
  } finally {
    trial.close();
  }
});

it("keeps the trial device check running when focus refreshes billing", async () => {
  const event = deferred<string>();
  collect.mockReturnValueOnce(event.promise);
  billing.trialDeviceCheck.mockResolvedValueOnce({ script: "/api/device.js" });
  const trial = await openTrial();
  try {
    await trial.submit("0912345678");
    expect(collect).toHaveBeenCalledOnce();
    await settle(() => window.dispatchEvent(new Event("focus")));
    expect(billing.status).toHaveBeenCalledTimes(2);
    await settle(() => event.resolve("trial-event"));
    expect(billing.trialDeviceCheck).toHaveBeenCalledOnce();
    expect(billing.requestTrialCode).toHaveBeenCalledWith({
      phone: "0912345678",
      deviceEvent: "trial-event",
    });
    await trial.submit("654321");
    expect(billing.verifyTrialCode).toHaveBeenCalledWith({
      phone: "0912345678",
      code: "654321",
      deviceEvent: "trial-event",
    });
  } finally {
    trial.close();
  }
});

it.each([
  {
    name: "own key",
    label: "Subscribe with your own AI",
    open: () => billing.checkout.mockResolvedValue({ url: "https://checkout.example/plan" }),
    url: "https://checkout.example/plan",
  },
  {
    name: "credits",
    label: "Subscribe to AI included",
    open: () =>
      billing.purchaseCredits.mockResolvedValue({ url: "https://checkout.example/credits" }),
    url: "https://checkout.example/credits",
  },
])(
  "re-enables the $name choice after the payment page opens outside",
  async ({ label, open, url }) => {
    open();
    const { container, root } = await renderChoice();
    const choice = buttonByLabel(container, label);
    expect(choice.disabled).toBe(false);

    // The desktop shell cancels the navigation and opens the system browser, so the
    // page stays exactly as it was.
    await settle(() => choice.click());

    expect(assign).toHaveBeenCalledWith(url);
    expect(buttonByLabel(container, label).disabled).toBe(false);
    expect(buttonByLabel(container, "Subscribe to AI included").disabled).toBe(false);
    expect(buttonByLabel(container, "Subscribe with your own AI").disabled).toBe(false);
    expect(accountMenuDisabled.at(-1)).toBe(false);
    act(() => root.unmount());
    container.remove();
  },
);

it("offers one card per tier, priced in the plan's currency, when no credits are sold", async () => {
  billing.selectFunding.mockResolvedValue({ ok: true, url: "https://checkout.example/pro" });
  const { container, root } = await renderChoice({
    canManage: true,
    creditPurchasesEnabled: false,
    byokPriceCents: 199000,
    byokFreeUntil: null,
    trialAvailable: false,
    trialDays: 7,
    price: { amount: 199000, currency: "vnd", interval: "month", intervalCount: 1 },
    byokTiers: [
      {
        tier: "standard",
        name: "Standard",
        monthlyPriceCents: 199000,
        annualPriceCents: null,
        computerSize: "standard",
        computerHours: 100,
      },
      {
        tier: "pro",
        name: "Pro",
        monthlyPriceCents: 599000,
        annualPriceCents: null,
        computerSize: "large",
        computerHours: 400,
      },
    ],
  });
  const text = container.textContent ?? "";
  expect(text).not.toContain("Credits");
  expect(text).toContain("Cloud computer with 4 vCPU and 8 GB RAM");
  expect(text).toContain("4× the Standard computer allowance");
  expect(text).toContain("Recommended");
  expect(text).toMatch(/₫\s?599,000|599,000\s?₫/);

  await settle(() => buttonByLabel(container, "Subscribe to Pro").click());
  expect(billing.selectFunding).toHaveBeenCalledWith(
    expect.objectContaining({ funding: "byok", interval: "month", tier: "pro" }),
  );
  expect(assign).toHaveBeenCalledWith("https://checkout.example/pro");
  act(() => root.unmount());
  container.remove();
});

it.each([true, false])(
  "D06 renders the prepaid catalog with trial eligibility %s",
  async (trialAvailable) => {
    const { container, root } = await renderChoice({
      prepaid: true,
      phoneTrialRequired: true,
      hostedMedia: { status: "coming_soon", speech: 0, image: 0, video: 0 },
      trialAvailable,
      canManage: false,
      canPay: !trialAvailable,
      creditPurchasesEnabled: false,
      byokTiers: [
        {
          tier: "standard",
          name: "Starter",
          monthlyPriceCents: 199000,
          annualPriceCents: 1990000,
          computerSize: "standard",
          memberLimit: 5,
        },
        {
          tier: "pro",
          name: "Team",
          monthlyPriceCents: 599000,
          annualPriceCents: 5990000,
          computerSize: "large",
          memberLimit: 20,
        },
      ],
    });
    expect(container.textContent).toContain(
      "Voice, images and video with VNBot’s key are coming soon",
    );
    expect(container.querySelectorAll("h2")).toHaveLength(4);
    expect(container.textContent).toContain("Bots run on your computer");
    expect(container.textContent).toContain("using the AI you connect");
    expect(container.textContent).toContain("does not include an AI model");
    expect(container.textContent).toContain("bots cannot use files, apps or signed-in sessions");
    expect(container.textContent).not.toContain("Quà khi tham gia");
    expect(container.textContent).toContain("599,000đ");
    expect(container.textContent).toContain("6,600 VND");
    const click = (label: string) =>
      settle(() =>
        [...container.querySelectorAll("button")]
          .find((button) => button.textContent === label)!
          .click(),
      );
    await click("Nămtặng 2 tháng");
    expect(container.textContent).toContain("1,990,000đ");
    expect(container.textContent).toContain("5,500 VND");
    if (!trialAvailable) {
      billing.createOrder.mockResolvedValue({ id: "order-team" });
      await click("Choose Team");
      expect(billing.createOrder).toHaveBeenCalledWith({ tier: "pro", interval: "year" });
      expect(assign).toHaveBeenCalledWith("/billing/pay/order-team");
    }
    expect(container.querySelector('a[href*="lien-he"]')?.textContent).toBe("Contact AIKING");
    expect(Boolean(container.querySelector('[data-testid="phone-trial-banner"]'))).toBe(
      trialAvailable,
    );
    if (trialAvailable)
      expect(
        container.querySelector<HTMLButtonElement>('[data-testid="phone-trial-banner"] button')
          ?.disabled,
      ).toBe(true);
    act(() => root.unmount());
    container.remove();
  },
);

it("explains the next renewal and what stays behind before exporting at the Cloud limit", async () => {
  const { container, root } = await renderChoice({
    prepaid: true,
    state: "active",
    computerUsagePercent: 100,
    creditPurchasesEnabled: false,
    byokTiers: [
      {
        tier: "standard",
        computerSize: "standard",
        name: "Starter",
        monthlyPriceCents: 199000,
        annualPriceCents: 1990000,
      },
    ],
  });
  expect(container.textContent).toContain("chỉ áp dụng từ kỳ sau");
  expect(container.textContent).toContain("Tệp làm việc và trí nhớ vẫn ở máy cũ");
  const exportButton = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "Đưa bot về máy của bạn",
  )!;
  await settle(() => exportButton.click());
  expect(container.textContent).toContain(
    "File làm việc, trí nhớ, cuộc trò chuyện và kết nối ứng dụng ở lại trên máy cũ.",
  );
  expect(billing.createOrder).not.toHaveBeenCalled();
  act(() => root.unmount());
  container.remove();
});

it("opens the selected Team yearly demo quote without creating a payable order", async () => {
  vi.stubGlobal("location", { assign, search: "?plans&plan=team&interval=year" });
  billing.benefits.mockResolvedValueOnce({
    offers: [],
    demoCoupon: "VNBOT20",
    demoPercent: 20,
  } as Awaited<ReturnType<typeof billing.benefits>>);
  billing.demoQuote.mockResolvedValue({
    demo: true,
    plan: "team",
    interval: "year",
    coupon: "VNBOT20",
    originalVnd: 5990000,
    discountVnd: 1198000,
    totalVnd: 4792000,
    startsAt: new Date(2030, 4, 1, 12).toISOString(),
    renewalVnd: 5990000,
    gifts: ["Bộ bot cho phòng ban"],
    qr: { size: 21, path: "M0 0h1v1h-1z" },
  });
  const { container, root } = await renderChoice({
    prepaid: true,
    canPay: true,
    creditPurchasesEnabled: false,
    byokTiers: [
      {
        tier: "standard",
        computerSize: "standard",
        name: "Starter",
        monthlyPriceCents: 199000,
        annualPriceCents: 1990000,
      },
      {
        tier: "pro",
        computerSize: "large",
        name: "Team",
        monthlyPriceCents: 599000,
        annualPriceCents: 5990000,
      },
    ],
  });
  await vi.waitFor(async () => {
    await act(async () => {
      await flush();
    });
    expect(container.querySelectorAll("input")).toHaveLength(2);
  });
  expect(container.textContent).toContain("TeamSelected");
  await settle(() =>
    Array.from(container.querySelectorAll("button"))
      .filter((b) => b.textContent === "Xem đơn mẫu")[1]!
      .click(),
  );
  await act(async () => {
    await flush();
  });
  expect(billing.demoQuote).toHaveBeenCalledWith({
    plan: "team",
    interval: "year",
    coupon: "VNBOT20",
  });
  expect(container.textContent).toContain("4.792.000 đ");
  const qr = container.querySelector('[aria-label="QR mẫu, không chuyển khoản"]')!;
  const beforeQr = document.createRange();
  beforeQr.selectNodeContents(container);
  beforeQr.setEndBefore(qr);
  expect(beforeQr.toString()).toContain("Gói mẫu bắt đầu ngày 1/5/2030");
  billing.createDemoOrder.mockResolvedValue({ code: "DEMO-test", totalVnd: 4792000 });
  await settle(() =>
    Array.from(container.querySelectorAll("button"))
      .find((b) => b.textContent === "Tạo đơn mô phỏng")!
      .click(),
  );
  expect(billing.createDemoOrder).toHaveBeenCalledWith({
    plan: "team",
    interval: "year",
    coupon: "VNBOT20",
    expectedTotalVnd: 4792000,
  });
  expect(container.textContent).toContain("DEMO-test");
  expect(billing.createOrder).not.toHaveBeenCalled();
  expect(billing.checkout).not.toHaveBeenCalled();
  act(() => root.unmount());
  container.remove();
});

it("shows an unavailable state when billing is disabled", async () => {
  const { container, root } = await renderChoice(status, false);
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    "Billing is not available yet",
  );
  expect(container.querySelector('button[aria-label="Subscribe with your own AI"]')).toBeNull();
  expect(billing.checkout).not.toHaveBeenCalled();
  act(() => root.unmount());
  container.remove();
});

it("replaces checkout with the unavailable state when an older server refuses billing", async () => {
  billing.checkout.mockRejectedValueOnce(new Error("Prepaid billing is not enabled"));
  const { container, root } = await renderChoice();
  await settle(() => buttonByLabel(container, "Subscribe with your own AI").click());
  expect(container.querySelector('[role="status"]')?.textContent).toBe(
    "Billing is not available yet",
  );
  expect(assign).not.toHaveBeenCalled();
  act(() => root.unmount());
  container.remove();
});

function manageBillingButton(container: HTMLElement) {
  return Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "Manage billing",
  );
}

const portalStatus = { ...status, hasCustomer: true, state: "canceled" };

it("opens the billing portal for an owner of a canceled plan", async () => {
  const url = "https://billing.example/portal";
  billing.portal.mockResolvedValue({ url });
  const { container, root } = await renderChoice(portalStatus);

  await settle(() => manageBillingButton(container)?.click());

  expect(billing.portal).toHaveBeenCalledOnce();
  expect(assign).toHaveBeenCalledWith(url);
  act(() => root.unmount());
  container.remove();
});

it.each<Partial<BillingStatus>>([
  { canManage: false },
  { hasCustomer: false },
  { state: "none" },
  { state: "trialing" },
  { prepaid: true },
  { state: "active" },
])("hides Manage billing with %o", async (overrides) => {
  const { container, root } = await renderChoice({ ...portalStatus, ...overrides });

  expect(manageBillingButton(container)).toBeUndefined();

  act(() => root.unmount());
  container.remove();
});

it("disables billing actions while opening the portal and re-enables them on failure", async () => {
  const portal = deferred<{ url: string }>();
  billing.portal.mockReturnValue(portal.promise);
  const { container, root } = await renderChoice(portalStatus);
  const manage = manageBillingButton(container);

  await settle(() => manage?.click());
  expect(manage?.disabled).toBe(true);
  expect(buttonByLabel(container, "Subscribe to AI included").disabled).toBe(true);
  expect(buttonByLabel(container, "Subscribe with your own AI").disabled).toBe(true);

  await settle(() => portal.reject(new Error("Portal unavailable")));
  expect(toast.error).toHaveBeenCalledWith("Could not open billing");
  expect(assign).not.toHaveBeenCalled();
  expect(manage?.disabled).toBe(false);
  expect(buttonByLabel(container, "Subscribe to AI included").disabled).toBe(false);
  expect(buttonByLabel(container, "Subscribe with your own AI").disabled).toBe(false);

  act(() => root.unmount());
  container.remove();
});

const cloudStatus = {
  prepaid: true,
  trialAvailable: true,
  trialDays: 12,
  phoneTrialRequired: true,
  creditPurchasesEnabled: false,
  price: { amount: 222_600, currency: "vnd", interval: "month", intervalCount: 1 },
  cloudPricing: {
    trialHours: 17,
    trialStorageGB: 7,
    vatRatePercent: 5,
    foundingMonths: 3,
    listMonthlyVnd: { standard: 333_900, pro: 667_800 },
  },
  byokTiers: [
    {
      tier: "standard",
      name: "Standard",
      computerSize: "standard",
      monthlyPriceCents: 222_600,
      annualPriceCents: 3_339_000,
      computerHours: 80,
      storageLimitBytes: 31e9,
      memberLimit: 4,
    },
    {
      tier: "pro",
      name: "Pro",
      computerSize: "standard",
      monthlyPriceCents: 445_200,
      annualPriceCents: 6_678_000,
      computerHours: 200,
      storageLimitBytes: 61e9,
      memberLimit: 12,
    },
  ],
} satisfies Partial<BillingStatus>;

it("shows the Founding clock, configured benefits and pre-tax prices", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2031-04-07T09:00:00Z"));
  const { container, root } = await renderChoice({
    ...cloudStatus,
    cloudPricing: {
      ...cloudStatus.cloudPricing,
      foundingEndsAt: new Date(Date.now() + 90_000_000).toISOString(),
      foundingRemainingSlots: 7,
      foundingTotalSlots: 11,
      showcase: {
        banner: { title: "Example campaign" },
        tiers: { pro: { tagline: "Example tagline" } },
        rows: [
          {
            group: "Example group",
            label: "Example add-on",
            values: { trial: false, standard: true, pro: "Advanced" },
          },
        ],
      },
    },
  });
  const timer = container.querySelector('[role="timer"]');
  expect(timer?.textContent).toContain("01Days01Hours00Minutes00Seconds");
  expect(container.querySelector("progress")?.value).toBe(4);
  expect(container.querySelector("s")?.textContent).toBe("318.000đ");
  expect(container.querySelector("[data-plan-price]")?.textContent).toBe("212.000đ");
  for (const text of [
    "Example campaign",
    "Example tagline",
    "Example add-onExcluded",
    "Example add-onAdvanced",
    "Places remaining: 7",
    "Prices exclude VAT (+5%)",
    "≈ 7.000đ per day",
    "−33%",
  ]) {
    expect(container.textContent).toContain(text);
  }
  act(() => root.unmount());
  container.remove();
});

it("explains each yearly offer and charges the chosen plan independently of Founding", async () => {
  const { container, root } = await renderChoice({
    ...cloudStatus,
    canManage: true,
    byokTiers: [
      cloudStatus.byokTiers[0],
      { ...cloudStatus.byokTiers[1], annualPriceCents: 6_210_540 },
    ],
  });
  const yearly = [...container.querySelectorAll("button")].find((b) =>
    b.textContent?.startsWith("Yearly"),
  )!;
  expect(yearly.textContent).toContain("2 months free");
  expect(container.textContent?.match(/extra 7% off/g)).toHaveLength(1);
  await settle(() => yearly.click());
  expect([...container.querySelectorAll("[data-plan-price]")].map((e) => e.textContent)).toEqual([
    "3.180.000đ",
    "5.914.800đ",
  ]);
  expect(container.textContent).toContain("Save 1.717.200đ");
  expect(container.textContent).not.toContain("Founding price");
  billing.createOrder.mockResolvedValue({ id: "yearly-pro" });
  await settle(() =>
    [...container.querySelectorAll("button")]
      .find((b) => b.textContent?.startsWith("Choose Pro"))!
      .click(),
  );
  expect(billing.createOrder).toHaveBeenCalledWith({ tier: "pro", interval: "year" });
  act(() => root.unmount());
  container.remove();
});

it("shows trial, plan multipliers and real limits without showcase copy", async () => {
  const { container, root } = await renderChoice(cloudStatus);
  expect(
    [...container.querySelectorAll(".pricing-name h3")].map((heading) => heading.textContent),
  ).toEqual(["Free trial", "Standard", "Pro"]);
  for (const text of ["1X", "2.5X", "Storage7 GB", "Storage61 GB", "Members12", "Most popular"]) {
    expect(container.textContent).toContain(text);
  }
  expect(container.querySelector('[role="timer"]')).toBeNull();
  act(() => root.unmount());
  container.remove();
});

it("offers no trial to someone who cannot start one", async () => {
  const { container, root } = await renderChoice({ ...cloudStatus, trialAvailable: false });
  expect(
    [...container.querySelectorAll(".pricing-name h3")].map((heading) => heading.textContent),
  ).toEqual(["Standard", "Pro"]);
  act(() => root.unmount());
  container.remove();
});

it("shows each plan's credits in place of the usage multiple", async () => {
  const { container, root } = await renderChoice({
    ...cloudStatus,
    cloudPricing: { ...cloudStatus.cloudPricing, trialCredits: 500 },
    byokTiers: [
      { ...cloudStatus.byokTiers[0], computerCredits: 2000 },
      { ...cloudStatus.byokTiers[1], computerCredits: 4000 },
    ],
  });
  expect(
    [...container.querySelectorAll("[data-testid=plan-credits]")].map((cell) => cell.textContent),
  ).toEqual(["500", "2,000 mỗi tháng", "4,000 mỗi tháng"]);
  expect(container.textContent).not.toMatch(/Usage level|2\.5X|vCPU|RAM/);
  act(() => root.unmount());
  container.remove();
});

it("never shows a small positive price as free per day or fully discounted", async () => {
  const { container, root } = await renderChoice({
    ...cloudStatus,
    byokTiers: cloudStatus.byokTiers.map((tier) =>
      tier.tier === "standard" ? { ...tier, monthlyPriceCents: 1_260 } : tier,
    ),
  });
  expect(container.textContent).not.toContain("≈ 0đ");
  expect(container.textContent).toContain("≈ 40đ per day");
  expect(container.textContent).not.toContain("−100%");
  act(() => root.unmount());
  container.remove();
});

it("offers an invite when a trial round expires", async () => {
  const { container, root } = await renderChoice({
    prepaid: true,
    state: "canceled",
    trialEndsAt: "2026-01-01T00:00:00Z",
    creditPurchasesEnabled: false,
    prepaidTrialInvite: {
      used: 1,
      limit: 3,
      extensionDays: 15,
      extensionComputerPercent: 25,
      url: "https://example.test/sign-up?ref=test",
    },
    byokTiers: [
      {
        tier: "standard",
        name: "Standard",
        computerSize: "standard",
        monthlyPriceCents: 590000,
        annualPriceCents: 5900000,
      },
    ],
  });
  expect(container.textContent).toContain("Invite a friend for 15 days of extra trial time");
  act(() => root.unmount());
  container.remove();
});

it("a lapsed buyer refused for too many people learns why and can reach the members", async () => {
  space.selected = "space-a";
  billing.status.mockResolvedValue({
    ...status,
    byokFreeUntil: null,
    funding: "byok",
    access: false,
    prepaid: true,
    state: "canceled",
    canPay: true,
    creditPurchasesEnabled: false,
    byokTiers: [
      {
        tier: "standard",
        name: "Starter",
        monthlyPriceCents: 199000,
        annualPriceCents: 1990000,
        computerSize: "standard",
        memberLimit: 5,
      },
      {
        tier: "pro",
        name: "Team",
        monthlyPriceCents: 599000,
        annualPriceCents: 5990000,
        computerSize: "large",
        memberLimit: 20,
      },
    ],
  });
  billing.createOrder.mockRejectedValue(
    Object.assign(new Error("Cần bớt 1 người trước khi chuyển sang gói Standard."), {
      code: "PLAN_MEMBER_LIMIT",
      status: 409,
    }),
  );
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await settle(() =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <QueryUserProvider value="user-a">
          <MemoryRouter>
            <SubscriptionGate fallback={null}>MEMBERS_SETTINGS</SubscriptionGate>
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  const button = () =>
    [...container.querySelectorAll("button")].find((b) =>
      /Choose Starter/.test(b.textContent ?? ""),
    );
  await vi.waitFor(async () => {
    await act(flush);
    expect(button()).toBeDefined();
    expect(button()!.disabled).toBe(false);
  });
  // Another tab moves on; this screen still bills, and manages, the organization it opened for.
  space.selected = "space-b";
  await settle(() => button()!.click());
  const text = container.textContent ?? "";
  expect(text).toContain("Cần bớt 1 người");
  await vi.waitFor(async () => {
    await act(flush);
    expect(container.textContent).toContain("Members of org-a");
  });
  act(() => root.unmount());
});

it("shows why an order was refused", async () => {
  const reason = "Ưu đãi này đã hết lượt.";
  billing.createOrder.mockRejectedValueOnce(new Error(reason));
  const { container, root } = await renderChoice({ ...cloudStatus, canManage: true });
  try {
    const choose = await vi.waitFor(() => {
      const button = [...container.querySelectorAll("button")].find((node) =>
        node.textContent?.includes("Choose Standard"),
      );
      expect(button?.disabled).toBe(false);
      return button!;
    });
    await act(async () => choose.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(reason);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it("tells a member without payment permission who can help", async () => {
  const { container, root } = await renderChoice({
    ...cloudStatus,
    canPay: false,
    canManage: false,
  });
  try {
    expect(container.textContent).toContain("Ask your organization owner or an admin.");
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.find((node) => node.textContent?.includes("Choose Standard"))?.disabled).toBe(
      true,
    );
    expect(buttons.find((node) => node.textContent?.includes("Start trial"))?.disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
