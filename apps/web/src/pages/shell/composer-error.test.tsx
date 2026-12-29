// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import path from "node:path";
import { i18n } from "@lingui/core";
import { formatter } from "@lingui/format-po";
import type { BillingStatus } from "@rakazo/contracts";
import { COMPUTER_PROVIDER_UNAVAILABLE_ERROR } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});

vi.mock("../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: billing, showPlans: () => {} }),
}));

import type { ComposerErrorProps } from "./composer/composer-error";
import { ComposerError, useComposerCreditsNotice } from "./composer/composer-error";

let billing: BillingStatus | null = null;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(async () => {
  const filename = path.resolve("packages/i18n/locales/vi/messages.po");
  const catalog = await formatter().parse(readFileSync(filename, "utf8"), {
    locale: "vi",
    sourceLocale: "en",
    filename,
  });
  i18n.load("en", {});
  i18n.load(
    "vi",
    Object.fromEntries(
      Object.entries(catalog).map(([id, entry]) => [id, entry.translation || entry.message || id]),
    ),
  );
  i18n.activate("vi");
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  billing = null;
  i18n.activate("en");
});

function Notice(props: ComposerErrorProps) {
  const creditsNotice = useComposerCreditsNotice();
  return <ComposerError {...props} creditsNotice={creditsNotice} />;
}

function renderError(runError: string | null) {
  act(() => root?.unmount());
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const onDismissError = vi.fn();
  const onOpenConnections = vi.fn();
  const onOpenModels = vi.fn();
  const onOpenBilling = vi.fn();
  act(() => {
    root?.render(
      <Notice
        sendError={null}
        runError={runError}
        runErrorId="failed-run"
        onRunErrorPresented={() => {}}
        onOpenModels={onOpenModels}
        onOpenConnections={onOpenConnections}
        onOpenBilling={onOpenBilling}
        onDismissError={onDismissError}
        textareaRef={createRef()}
      />,
    );
  });
  return { onDismissError, onOpenConnections, onOpenModels, onOpenBilling };
}

const prepaid: BillingStatus = {
  prepaid: true,
  access: true,
  canManage: true,
  trialAvailable: false,
  trialDays: 0,
  state: "active",
  price: null,
  seats: 1,
  trialEndsAt: null,
  currentPeriodEndsAt: null,
  cancelAtPeriodEnd: false,
  hasCustomer: true,
  funding: "byok",
  creditPurchasesEnabled: false,
  computerCredits: { left: 0, total: 200 },
};

it("uses the prepaid balance and only offers billing when credit purchases are unavailable", () => {
  billing = prepaid;
  const { onOpenBilling } = renderError(null);
  const banner = container!.querySelector('[data-testid="composer-credits-exhausted"]')!;
  expect(banner.textContent).toContain("Bạn đã dùng hết credits.");
  const action = banner.querySelector<HTMLButtonElement>(
    '[data-testid="composer-credits-exhausted-action"]',
  )!;
  expect(action.textContent).toBe("Manage billing");
  act(() => action.click());
  expect(onOpenBilling).toHaveBeenCalledOnce();
  const dismiss = banner.querySelector<HTMLButtonElement>(
    '[data-testid="composer-credits-exhausted-dismiss"]',
  )!;
  act(() => dismiss.click());
  expect(banner.isConnected).toBe(false);
});

it("keeps the prepaid warning hidden while bought or gifted credits are left", () => {
  for (const extra of [{ bought: { left: 1 } }, { gift: { left: 1 } }]) {
    billing = {
      ...prepaid,
      computerUsagePercent: 100,
      computerCredits: { left: 0, total: 200, ...extra },
    };
    renderError(null);
    expect(container!.querySelector('[data-testid="composer-credits-exhausted"]')).toBeNull();
  }
});

it("trusts the balance counted together when each part rounds down to nothing", () => {
  billing = { ...prepaid, computerCredits: { left: 0, total: 200, spendable: 1 } };
  renderError(null);
  expect(container!.querySelector('[data-testid="composer-credits-exhausted"]')).toBeNull();
});

it("describes the Cloud allowance for prepaid plans without a credits balance", () => {
  billing = { ...prepaid, computerUsagePercent: 100, computerCredits: undefined };
  renderError(null);
  const banner = container!.querySelector('[data-testid="composer-credits-exhausted"]');
  expect(banner?.textContent).toContain("Bạn đã hết hạn mức máy Cloud.");
});

function errorDetails() {
  const details = container!.querySelector('[data-slot="disclosure"]')!;
  const trigger = details.querySelector<HTMLButtonElement>("button")!;
  expect(trigger.textContent).toBe("Details");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  return { details, trigger };
}

it("shows a saved server fault in Vietnamese and keeps dismiss", () => {
  const { onDismissError } = renderError("Internal server error");
  const error = container?.querySelector('[data-testid="composer-error"]');
  expect(error?.textContent).toContain("Đã có lỗi xảy ra. Hãy thử lại.");
  const { details, trigger } = errorDetails();
  expect(error?.textContent).not.toContain("Internal server error");
  act(() => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(details.querySelector("pre")?.textContent).toBe("Internal server error");
  act(() => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(details.querySelector("pre")).toBeNull();
  const dismiss = error?.querySelector<HTMLButtonElement>('[data-testid="composer-error-dismiss"]');
  expect(dismiss?.getAttribute("aria-label")).toBe("Dismiss error");
  act(() => dismiss?.click());
  expect(onDismissError).toHaveBeenCalledOnce();
});

it("opens redacted details for a rejected key and still offers the connection", () => {
  const { onOpenConnections } = renderError(
    'Headers.append: "Bearer example-key\nclient = Client(timeout=30)" is an invalid header value.',
  );
  const error = container?.querySelector('[data-testid="composer-error"]');
  expect(error?.textContent).toContain("từ chối khóa API");
  const action = error?.querySelector<HTMLButtonElement>('[data-testid="composer-error-action"]');
  expect(action?.textContent).toBe("Replace key");
  act(() => action?.click());
  expect(onOpenConnections).toHaveBeenCalledOnce();
  const { details, trigger } = errorDetails();
  expect(details.querySelector("pre")).toBeNull();
  expect(error?.textContent).not.toContain("example-key");
  act(() => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(error?.textContent).not.toContain("example-key");
  expect(details.querySelector("pre")?.textContent).toContain("[redacted]");
});

it("keeps credentials out of expanded gateway diagnostics", () => {
  const message = JSON.stringify({
    error: { message: "Request failed", api_key: "example-private-value" },
  });
  renderError(JSON.stringify({ error: { message } }));
  const { details, trigger } = errorDetails();
  expect(details.querySelector("pre")).toBeNull();
  expect(container?.textContent).not.toContain("example-private-value");
  act(() => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(details.querySelector("pre")?.textContent).toContain("Request failed");
  expect(details.querySelector("pre")?.textContent).toContain("[redacted]");
  expect(container?.textContent).not.toContain("example-private-value");
});

it("does not offer a model change for a computer outage or a broken transcript", () => {
  renderError(COMPUTER_PROVIDER_UNAVAILABLE_ERROR);
  const computer = container?.querySelector('[data-testid="composer-error"]');
  expect(computer?.textContent).toContain("Máy bot chưa sẵn sàng. Hãy thử lại sau.");
  expect(computer?.querySelector('[data-testid="composer-error-action"]')).toBeNull();

  renderError("Unmatched tool result in context");
  const transcript = container?.querySelector('[data-testid="composer-error"]');
  expect(transcript?.textContent).toContain(
    "Ngữ cảnh trò chuyện bị lỗi. Hãy thử lại hoặc bắt đầu cuộc trò chuyện mới.",
  );
  expect(transcript?.textContent).not.toContain("Nhà cung cấp mô hình trả về lỗi.");
  expect(transcript?.querySelector('[data-testid="composer-error-action"]')).toBeNull();
});

it("shows who can fix AI errors and never uses the generic message for connection or provider failures", () => {
  billing = { ...prepaid, canManage: false };
  renderError("Connect that model provider first");
  const owner = container?.querySelector('[data-testid="composer-error-owner"]');
  expect(owner?.textContent).toContain("Chủ Không gian");
  expect(container?.textContent).not.toContain("Đã có lỗi xảy ra");

  renderError('500: {"error":{"type":"server_error","message":"boom"}}');
  expect(container?.querySelector('[data-testid="composer-error-owner"]')?.textContent).toContain(
    "Nhà cung cấp AI",
  );
  expect(container?.textContent).not.toContain("Đã có lỗi xảy ra");
});

it("offers adding a backup AI when ChatGPT allowance ends with no model picker backup", () => {
  const { onOpenConnections } = renderError(
    '429: {"error":{"code":"usage_limit_reached","message":"You have hit your ChatGPT usage limit"}}',
  );
  const action = container?.querySelector<HTMLButtonElement>(
    '[data-testid="composer-error-action"]',
  );
  expect(action?.textContent).toBe("Thêm AI dự phòng");
  act(() => action?.click());
  expect(onOpenConnections).toHaveBeenCalledOnce();
});
