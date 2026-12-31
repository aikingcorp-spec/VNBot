// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { BillingStatus } from "@rakazo/contracts";
import { messages as vietnamese } from "@rakazo/i18n/locales/vi/messages.po";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BenefitsScreen from "../../../app/(settings)/benefits";
import { PrepaidPlans } from "./prepaid-plans";

const state = vi.hoisted(() => ({
  billingEnabled: false,
  demo: false,
  quoteError: null as Error | null,
  checkoutError: null as Error | null,
  openPlans: vi.fn(),
  openExternal: vi.fn(),
  checkout: vi.fn(),
  alert: vi.fn(),
}));

vi.mock("expo-router", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useLocalSearchParams: () => ({}),
}));
vi.mock("react-native", () => ({
  ActivityIndicator: () => <div role="status" />,
  Alert: { alert: state.alert },
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  TextInput: () => null,
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null, Rect: () => null }));
vi.mock("../../../lib/billing/billing", () => ({ openBillingPage: vi.fn() }));
vi.mock("../../../lib/native/native", () => ({ useMobileTokens: () => ({ foreground: "black" }) }));
vi.mock("../../../lib/platform/open-url", () => ({ openExternalUrl: state.openExternal }));
vi.mock("../../../lib/settings/settings-sheet", () => ({ openFromSettingsSheet: state.openPlans }));
vi.mock("../../../lib/query/query", () => ({
  accountRpcQuery: (proc: string) => ({ queryKey: [proc] }),
  rpcQuery: (proc: string) => ({ queryKey: [proc] }),
  useSave: () => ({ error: state.checkoutError, run: state.checkout, pending: false }),
}));
vi.mock("../../../lib/query/screen-query", () => ({
  useScreenQuery: ({ queryKey: [proc] }: { queryKey: string[] }) => {
    if (proc === "me") return { data: { billingEnabled: state.billingEnabled } };
    if (proc === "billing/benefits")
      return {
        data: {
          plan: "free",
          items: [],
          teamPreview: [],
          demoCoupon: state.demo ? "VNBOT20" : undefined,
        },
      };
    if (proc === "billing/demoQuote" && state.demo)
      return {
        data: {
          originalVnd: 199000,
          discountVnd: 0,
          totalVnd: 199000,
          renewalVnd: 199000,
          startsAt: null,
          gifts: [],
          coupon: "VNBOT20",
          qr: { size: 21, path: "M0 0h1v1h-1z" },
        },
      };
    return { error: state.quoteError, isError: Boolean(state.quoteError) };
  },
}));
vi.mock("../../native/native-segmented-control", () => ({ NativeSegmentedControl: () => null }));
vi.mock("../../native/native-action-button", () => ({
  NativeActionButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../settings/settings-group", () => ({
  SettingsGroup: ({ label, children }: { label?: string; children: ReactNode }) => (
    <section>
      {label ? <h2>{label}</h2> : null}
      {children}
    </section>
  ),
  SettingsRow: ({
    title,
    detail,
    onPress,
  }: {
    title: string;
    detail?: string;
    onPress?: () => void;
  }) =>
    onPress ? (
      <button type="button" onClick={onPress}>
        {title}
      </button>
    ) : (
      <p>
        {title}
        {detail}
      </p>
    ),
}));
vi.mock("./continue-prepaid", () => ({ ContinuePrepaid: () => null }));

const status: BillingStatus = {
  state: "active",
  prepaid: true,
  access: true,
  canManage: true,
  canPay: true,
  trialDays: 7,
  trialAvailable: false,
  price: null,
  seats: 1,
  trialEndsAt: null,
  currentPeriodEndsAt: null,
  cancelAtPeriodEnd: false,
  hasCustomer: false,
};

const host = () => document.body.appendChild(document.createElement("div"));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.activate("en");
  state.billingEnabled = false;
  state.demo = false;
  state.checkoutError = null;
  state.quoteError = null;
  vi.clearAllMocks();
});

afterEach(() => {
  document.body.replaceChildren();
});

it("omits empty benefits groups and presents unavailable billing without a dead link", async () => {
  const container = host();
  const root = createRoot(container);
  await act(async () => root.render(<BenefitsScreen />));
  expect(container.querySelector("h2")).toBeNull();
  expect(container.textContent).toBe("Coming soon");
  expect(container.querySelector("button")).toBeNull();
  expect(state.openExternal).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it("opens the in-app plan picker when billing is enabled", async () => {
  state.billingEnabled = true;
  const container = host();
  const root = createRoot(container);
  await act(async () => root.render(<BenefitsScreen />));
  const button = container.querySelector("button")!;
  expect(button.textContent).toBe("Explore Standard and Pro plans");
  await act(async () => button.click());
  expect(state.openPlans).toHaveBeenCalledWith(expect.anything(), {
    pathname: "/paywall",
    params: { dismissible: "1", plan: "team" },
  });
  await act(async () => root.unmount());
});

it("explains the AI connection and local files before opening QR checkout", async () => {
  state.billingEnabled = true;
  i18n.loadAndActivate({ locale: "vi", messages: vietnamese });
  const container = host();
  const root = createRoot(container);
  const starter = {
    tier: "standard",
    name: "Starter",
    monthlyPriceCents: 199000,
    annualPriceCents: 1990000,
    computerSize: "standard",
    computerHours: 100,
  } as const;
  await act(async () => root.render(<PrepaidPlans status={{ ...status, byokTiers: [starter] }} />));
  expect(container.textContent).toMatch(
    /AI bạn kết nối.*không kèm mô hình AI.*Khi bạn tắt máy.*tệp, ứng dụng.*Thanh toán bằng QR/,
  );
  expect(state.checkout).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it.each(["capability", "checkout", "quote"])(
  "shows Coming soon for disabled prepaid billing from %s",
  async (source) => {
    const unavailable = new Error("Prepaid billing is not enabled");
    state.billingEnabled = source !== "capability";
    if (source === "checkout") state.checkoutError = unavailable;
    if (source === "quote") state.quoteError = unavailable;
    const container = host();
    const root = createRoot(container);
    await act(async () => root.render(<PrepaidPlans status={status} />));
    expect(container.textContent).toBe("Coming soon");
    expect(state.checkout).not.toHaveBeenCalled();
    expect(state.alert).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  },
);

it("shows immediate activation before the demo QR without starting a payment", async () => {
  state.billingEnabled = true;
  state.demo = true;
  const container = host();
  const root = createRoot(container);
  await act(async () => root.render(<PrepaidPlans status={status} />));
  await act(async () =>
    [...container.querySelectorAll("button")].find((b) => b.textContent === "Xem đơn mẫu")!.click(),
  );
  expect(container.textContent).toMatch(
    /Gói mẫu bắt đầu ngay khi xác nhận thanh toán mô phỏng.*QR mẫu/,
  );
  expect(state.checkout).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
