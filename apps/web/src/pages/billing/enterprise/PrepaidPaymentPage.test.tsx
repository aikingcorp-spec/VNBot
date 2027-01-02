// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { BillingOrder } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { onlineManager, QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getOrder: vi.fn(),
  createOrder: vi.fn(),
  createTopUpOrder: vi.fn(),
  selectSpace: vi.fn(),
  requestCompanyInvoice: vi.fn(),
  eraseInvoiceDetails: vi.fn(),
  spaces: [] as string[],
  emitFrame: null as ((frame: { type: string }) => void) | null,
}));

vi.mock("@lingui/react/macro", async (importOriginal) => {
  return {
    ...(await importOriginal<typeof import("@lingui/react/macro")>()),
    Trans: ({ children }: { children?: ReactNode }) => children,
  };
});

vi.mock("../../../lib/query/rpc", () => {
  const rpc = {
    billing: {
      getOrder: mocks.getOrder,
      createOrder: mocks.createOrder,
      createTopUpOrder: mocks.createTopUpOrder,
      requestCompanyInvoice: mocks.requestCompanyInvoice,
      eraseInvoiceDetails: mocks.eraseInvoiceDetails,
    },
    notifications: {
      subscribe: async (_input: unknown, { signal }: { signal: AbortSignal }) =>
        new ReadableStream({
          start(controller) {
            mocks.emitFrame = (frame) => controller.enqueue(frame);
            signal.addEventListener(
              "abort",
              () => {
                mocks.emitFrame = null;
                controller.close();
              },
              { once: true },
            );
          },
        }),
    },
  };
  return {
    rpc,
    selectedSpaceId: () => "space-1",
    selectSpace: mocks.selectSpace,
    createSpaceRpc: () => rpc,
    rpcForSpace: (spaceId: string) => {
      mocks.spaces.push(spaceId);
      return rpc;
    },
  };
});

import { activateUiLocale } from "../../../lib/locale/i18n";
import { createQueryRoot as createRoot } from "../../../lib/query/query-root.test-support";
import { PrepaidPaymentPage } from "./PrepaidPaymentPage";

const pendingOrder: BillingOrder = {
  id: "ord_1",
  code: "VNBABC12345",
  tier: "standard",
  tierName: "Standard",
  interval: "month",
  amount: 299_000,
  receivedAmount: 0,
  currency: "vnd",
  status: "pending",
  expiresAt: "2030-01-01T12:30:00.000Z",
  paidAt: null,
  periodStartsAt: null,
  periodEndsAt: null,
  createdAt: "2030-01-01T12:00:00.000Z",
  payment: {
    bankCode: "MB",
    bankName: "MB Bank",
    accountNumber: "0123456789",
    accountHolder: "CONG TY VNBOT",
    transferContent: "VNBABC12345",
    qrUrl: "https://qr.sepay.vn/img?acc=0123456789&bank=MB&amount=299000&des=VNBABC12345",
  },
};

beforeEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  vi.resetAllMocks();
  mocks.emitFrame = null;
  mocks.spaces.length = 0;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  if (i18n.locale === "vi") await activateUiLocale("en");
  document.body.innerHTML = "";
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

function AppDestination() {
  return <div data-testid="app-home">Home{useLocation().search}</div>;
}

async function renderPage(
  initialEntry = "/billing/pay/ord_1",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container, client);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/billing/pay/:orderId" element={<PrepaidPaymentPage />} />
          <Route path="/share/bot/:token" element={<div>Returned to share</div>} />
          <Route path="/app" element={<AppDestination />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  return { container, unmount: () => act(() => root.unmount()) };
}

it("renders the QR, bank transfer details, and switches to paid on realtime organization notification", async () => {
  const paidOrder: BillingOrder = {
    ...pendingOrder,
    status: "paid",
    receivedAmount: 299_000,
    paidAt: "2030-01-01T12:02:00.000Z",
    periodStartsAt: "2030-01-01T12:02:00.000Z",
    periodEndsAt: "2030-01-31T12:02:00.000Z",
    credit: 180_000,
  };
  mocks.getOrder.mockResolvedValueOnce(pendingOrder).mockResolvedValueOnce(paidOrder);

  const { container, unmount } = await renderPage();
  await vi.waitFor(() => expect(container.textContent).toContain("VNBABC12345"));
  expect(container.textContent).toContain("MB Bank");
  expect(container.textContent).toContain("0123456789");
  expect(container.textContent).toContain("CONG TY VNBOT");
  expect(container.querySelector("img[alt='Bank transfer QR code']")?.getAttribute("src")).toBe(
    pendingOrder.payment.qrUrl,
  );
  expect(container.textContent).not.toMatch(/simulate/i);

  // Realtime organization event flips the page straight to paid without polling
  await act(async () => {
    mocks.emitFrame?.({ type: "organizations" });
  });
  await vi.waitFor(() =>
    expect(container.querySelector('[data-testid="prepaid-payment-paid"]')).not.toBeNull(),
  );
  expect(container.textContent).toContain("Payment confirmed");
  // What the old plan was worth explains why the amount paid is under the price beside it.
  expect(container.querySelector('[data-testid="prepaid-payment-credit"]')?.textContent).toContain(
    "180",
  );
  await unmount();
});

it.each([
  [true, "Gói mới bắt đầu và kỳ dùng thử kết thúc ngay khi VNBot nhận đủ tiền."],
  [false, "Gói bắt đầu ngay khi VNBot nhận đủ tiền."],
] as const)(
  "shows the Vietnamese payment terms before the QR, endsTrial=%s",
  async (endsTrial, message) => {
    expect(await activateUiLocale("vi")).toBe("vi");
    mocks.getOrder.mockResolvedValueOnce({ ...pendingOrder, endsTrial });
    const { container, unmount } = await renderPage();
    const qr = await vi.waitUntil(() =>
      container.querySelector("img[alt='Mã QR chuyển khoản ngân hàng']"),
    );
    const beforeQr = document.createRange();
    beforeQr.selectNodeContents(container);
    beforeQr.setEndBefore(qr);
    expect(beforeQr.toString()).toContain(message);
    expect(beforeQr.toString()).toContain("Gói Cloud không kèm mô hình AI.");
    await unmount();
  },
);

it.each([
  { terms: { startsAt: "2030-04-02T12:00:00Z" }, message: "Starts Apr 2, 2030" },
  { terms: { endsTrial: true }, message: "your trial ends as soon as VNBot confirms full payment" },
  { terms: { credit: 30000 }, message: "Your plan starts as soon as VNBot confirms full payment" },
])(
  "puts Cloud limits and the quoted start before the QR for $terms",
  async ({ terms, message }) => {
    mocks.getOrder.mockResolvedValueOnce({ ...pendingOrder, ...terms });
    const { container, unmount } = await renderPage();
    const qr = await vi.waitUntil(() =>
      container.querySelector("img[alt='Bank transfer QR code']"),
    );
    const beforeQr = document.createRange();
    beforeQr.selectNodeContents(container);
    beforeQr.setEndBefore(qr);
    expect(beforeQr.toString()).toContain(message);
    expect(beforeQr.toString()).toContain("does not include an AI model");
    expect(beforeQr.toString()).toContain("When your computer is off");
    if ("startsAt" in terms) expect(beforeQr.toString()).not.toContain("as soon as");
    if ("credit" in terms) expect(beforeQr.toString()).toContain("30,000");
    await unmount();
  },
);

it.each([{ refunded: true }, { appliedToUpgrade: true }])(
  "does not promise a replaced or refunded renewal %o",
  async (flags) => {
    mocks.getOrder.mockResolvedValueOnce({
      ...pendingOrder,
      status: "paid",
      periodStartsAt: "2099-01-01",
      periodEndsAt: "2099-02-01",
      ...flags,
    });
    const { container, unmount } = await renderPage();
    await vi.waitFor(() =>
      expect(container.textContent).toContain(
        "refunded" in flags ? "Refunded" : "went toward your upgrade",
      ),
    );
    expect(container.textContent).not.toContain("2099");
    await unmount();
  },
);
it("tells a buyer who paid too much how to get it back", async () => {
  const supportUrl = "https://support.example.test/chat";
  const overpaid = { ...pendingOrder, status: "paid" as const, overpaidAmount: 299000 };
  mocks.getOrder.mockResolvedValueOnce({ ...overpaid, supportUrl });
  const taken = await renderPage();
  await vi.waitFor(() => expect(taken.container.textContent).toContain("Đã nhận thừa 299.000 đ"));
  expect(taken.container.querySelector(`a[href="${supportUrl}"]`)).not.toBeNull();
  await taken.unmount();

  mocks.getOrder.mockResolvedValueOnce(overpaid);
  const none = await renderPage();
  await vi.waitFor(() => expect(none.container.textContent).toContain("Đã nhận thừa"));
  expect(none.container.querySelector('a[target="_blank"]')).toBeNull();
  await none.unmount();
});

it.each(["pending", "underpaid", "expired"] as const)(
  "asks for no more money while a transfer for a %s order is being checked",
  async (status) => {
    const supportUrl = "https://support.example.test/chat";
    mocks.getOrder.mockResolvedValueOnce({
      ...pendingOrder,
      status,
      heldAmount: 100000,
      supportUrl,
    });
    const page = await renderPage();
    await vi.waitFor(() =>
      expect(page.container.textContent).toContain("Please do not transfer again"),
    );
    expect(page.container.textContent).toContain("100,000");
    expect(page.container.querySelector("img[src*='qr']")).toBeNull();
    expect(page.container.textContent).not.toContain("Create new payment order");
    expect(page.container.querySelector(`a[href="${supportUrl}"]`)).not.toBeNull();
    await page.unmount();
  },
);

it("says how long the price and QR code hold, until they no longer do", async () => {
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  mocks.getOrder.mockResolvedValueOnce({ ...pendingOrder, expiresAt: at(3_600_000) });
  const open = await renderPage();
  await vi.waitFor(() =>
    expect(
      open.container.querySelector('[data-testid="prepaid-payment-held"]')?.textContent,
    ).toContain("create a new"),
  );
  await open.unmount();

  // Money already sent stays with this order, so its buyer is never told to start another.
  mocks.getOrder.mockResolvedValueOnce({
    ...pendingOrder,
    status: "underpaid",
    receivedAmount: 100_000,
    // The server's countdown decides, whatever this browser's clock says.
    expiresAt: at(-86_400_000),
    refreshAfterMs: 3_600_000,
  });
  const part = await renderPage();
  await vi.waitFor(() =>
    expect(
      part.container.querySelector('[data-testid="prepaid-payment-held"]')?.textContent,
    ).toContain("the amount left may change"),
  );
  expect(part.container.textContent).not.toContain("create a new");
  await part.unmount();

  // A part-paid order stays open after that, but no longer at a held price.
  mocks.getOrder.mockResolvedValueOnce({
    ...pendingOrder,
    status: "underpaid",
    receivedAmount: 100_000,
    expiresAt: at(-3_600_000),
  });
  const late = await renderPage();
  await vi.waitFor(() => expect(late.container.textContent).toContain("Underpaid"));
  expect(late.container.querySelector('[data-testid="prepaid-payment-held"]')).toBeNull();
  await late.unmount();
});

it("breaks down the Founding price and VAT on the quoted order", async () => {
  mocks.getOrder.mockResolvedValueOnce({
    ...pendingOrder,
    amount: 429000,
    vatRatePercent: 10,
    foundingMonths: 3,
  });
  const { container, unmount } = await renderPage();
  await vi.waitFor(() =>
    expect(container.textContent).toContain("390.000đ + VAT 10% (39.000đ) = 429.000đ"),
  );
  expect(container.textContent).toContain("giá ưu đãi 3 tháng đầu, chỉ gói tháng");
  await unmount();
});

it("shows the underpaid banner and remaining shortfall amount", async () => {
  mocks.getOrder.mockResolvedValueOnce({
    ...pendingOrder,
    status: "underpaid",
    receivedAmount: 100_000,
    payment: { ...pendingOrder.payment, qrUrl: "https://example.test/shortfall-qr" },
  });

  const { container, unmount } = await renderPage();
  await vi.waitFor(() => expect(container.textContent).toContain("Underpaid"));
  expect(container.textContent).toContain("Còn thiếu 199.000 đ");
  expect(container.querySelector("img[alt='Bank transfer QR code']")?.getAttribute("src")).toBe(
    "https://example.test/shortfall-qr",
  );
  expect(container.textContent).toContain("199,000");
  await unmount();
});

it("waits for the current balance before showing a cached QR on reopening", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  const fresh = deferred<BillingOrder>();
  mocks.getOrder.mockResolvedValueOnce(pendingOrder).mockReturnValueOnce(fresh.promise);
  const first = await renderPage(undefined, client);
  await vi.waitFor(() => expect(first.container.textContent).toContain(pendingOrder.code));
  await first.unmount();
  const { container, unmount } = await renderPage(undefined, client);
  try {
    expect(mocks.getOrder).toHaveBeenCalledTimes(2);
    expect(container.querySelector("img[alt='Bank transfer QR code']")).toBeNull();
    expect(container.textContent).not.toContain(pendingOrder.payment.accountNumber);
    const qrUrl = "https://example.test/qr?amount=199000";
    await act(async () =>
      fresh.resolve({
        ...pendingOrder,
        status: "underpaid",
        receivedAmount: 100_000,
        payment: { ...pendingOrder.payment, qrUrl },
      }),
    );
    await vi.waitFor(() => expect(container.textContent).toContain("Còn thiếu 199.000 đ"));
    expect(container.querySelector("img[alt='Bank transfer QR code']")?.getAttribute("src")).toBe(
      qrUrl,
    );
  } finally {
    await unmount();
  }
});

it("waits offline and fetches the order on reconnect without creating another order", async () => {
  mocks.getOrder.mockResolvedValue(pendingOrder);
  onlineManager.setOnline(false);
  const { container, unmount } = await renderPage();
  try {
    expect(container.textContent).toContain("Waiting for a connection");
    expect(mocks.getOrder).not.toHaveBeenCalled();
    await act(async () => onlineManager.setOnline(true));
    await vi.waitFor(() => expect(container.textContent).toContain(pendingOrder.code));
    expect(mocks.createOrder).not.toHaveBeenCalled();
  } finally {
    onlineManager.setOnline(true);
    await unmount();
  }
});

it.each(["underpaid", "paid"] as const)(
  "preserves the company invoice draft when returning offline and reconnecting with status %s",
  async (status) => {
    mocks.getOrder.mockResolvedValueOnce(pendingOrder).mockResolvedValue({
      ...pendingOrder,
      status,
      receivedAmount: status === "paid" ? pendingOrder.amount : 100_000,
    });
    const { container, unmount } = await renderPage();
    try {
      await vi.waitFor(() => expect(container.textContent).toContain(pendingOrder.code));
      container.querySelector("summary")!.click();
      container.querySelector<HTMLInputElement>("#invoice-company")!.value = "Công ty mẫu";
      await act(async () => {
        onlineManager.setOnline(false);
        window.dispatchEvent(new Event("focus"));
      });
      await vi.waitFor(() => expect(container.textContent).toContain("Waiting for a connection"));
      expect(container.querySelector("img[alt='Bank transfer QR code']")).toBeNull();
      expect(container.textContent).not.toContain(pendingOrder.payment.accountNumber);
      await act(async () => onlineManager.setOnline(true));
      await vi.waitFor(() =>
        expect(container.textContent).toContain(
          status === "paid" ? "Payment confirmed" : "Underpaid",
        ),
      );
      expect(container.querySelector<HTMLInputElement>("#invoice-company")?.value).toBe(
        "Công ty mẫu",
      );
      expect(container.querySelector("details")?.open).toBe(true);
      expect(mocks.requestCompanyInvoice).not.toHaveBeenCalled();
      expect(mocks.createOrder).not.toHaveBeenCalled();
    } finally {
      onlineManager.setOnline(true);
      await unmount();
    }
  },
);

it.each(["pending", "underpaid", "expired"] as const)(
  "says where to send the receipt of a %s order only where one is taken",
  async (status) => {
    const supportUrl = "https://support.example.test/chat";
    mocks.getOrder.mockResolvedValueOnce({ ...pendingOrder, status, supportUrl });
    const taken = await renderPage();
    await vi.waitFor(() => {
      const help = taken.container.querySelector('[data-testid="prepaid-payment-help"]');
      expect(help?.textContent).toContain(pendingOrder.code);
      expect(help?.querySelector("a")?.getAttribute("href")).toBe(supportUrl);
    });
    taken.unmount();

    mocks.getOrder.mockResolvedValueOnce({ ...pendingOrder, status });
    const none = await renderPage();
    await vi.waitFor(() => expect(none.container.textContent).toContain("Standard"));
    expect(none.container.querySelector('[data-testid="prepaid-payment-help"]')).toBeNull();
    none.unmount();
  },
);

it("offers creating a replacement order without exposing expired payment instructions", async () => {
  const replacement: BillingOrder = { ...pendingOrder, id: "ord_2", code: "VNBNEW99999" };
  mocks.getOrder
    .mockResolvedValueOnce({ ...pendingOrder, status: "expired" })
    .mockResolvedValueOnce(replacement);
  mocks.createOrder.mockResolvedValueOnce(replacement);

  const { container, unmount } = await renderPage();
  await vi.waitFor(() => expect(container.textContent).toContain("Create new payment order"));
  expect(container.textContent).not.toContain("Your plan starts");
  expect(container.querySelector("img[alt='Bank transfer QR code']")).toBeNull();
  expect(container.textContent).not.toContain(pendingOrder.payment.accountNumber);
  expect(container.textContent).not.toContain("299,000");
  expect(container.querySelector("button[aria-label^='Copy']")).toBeNull();
  expect(mocks.createOrder).not.toHaveBeenCalled();
  const button = [...container.querySelectorAll("button")].find((node) =>
    node.textContent?.includes("Create new payment order"),
  )!;
  await act(async () => button.click());
  await vi.waitFor(() =>
    expect(mocks.createOrder).toHaveBeenCalledWith({ tier: "standard", interval: "month" }),
  );
  await unmount();
});

it("keeps a refunded receipt open and shows the period still covered by a later payment", async () => {
  mocks.getOrder.mockResolvedValue({
    ...pendingOrder,
    status: "paid",
    refunded: true,
    refundedPeriodContinues: true,
    periodEndsAt: "2099-02-01",
  });
  const { container, unmount } = await renderPage(
    "/billing/pay/ord_1?next=%2Fshare%2Fbot%2Ftest-token",
  );
  await vi.waitFor(() => expect(container.textContent).toContain("Refunded"));
  expect(container.textContent).toContain("2099");
  expect(container.querySelector("#invoice-buyerName")).toBeNull();
  await unmount();
});
it("returns a confirmed order to its share", async () => {
  mocks.getOrder.mockResolvedValue({ ...pendingOrder, status: "paid" });
  const { container, unmount } = await renderPage(
    "/billing/pay/ord_1?next=%2Fshare%2Fbot%2Ftest-token",
  );
  await vi.waitFor(() => expect(container.textContent).toContain("Returned to share"));
  await unmount();
});

it("E02 reloads the same QR after a network interruption", async () => {
  mocks.getOrder
    .mockResolvedValueOnce(pendingOrder)
    .mockRejectedValueOnce(new Error("Failed to fetch"))
    .mockResolvedValue(pendingOrder);
  for (const online of [true, false, true]) {
    const page = await renderPage();
    if (online)
      await vi.waitFor(() =>
        expect(
          page.container.querySelector("img[alt='Bank transfer QR code']")?.getAttribute("src"),
        ).toBe(pendingOrder.payment.qrUrl),
      );
    else
      await vi.waitFor(() =>
        expect(page.container.textContent).toContain("Could not reach the server"),
      );
    await page.unmount();
  }
  expect(mocks.createOrder).not.toHaveBeenCalled();
});

it("submits VAT from the current order and shows the server acknowledgment", async () => {
  mocks.getOrder
    .mockResolvedValueOnce(pendingOrder)
    .mockResolvedValue({ ...pendingOrder, companyInvoice: "requested" });
  mocks.requestCompanyInvoice.mockResolvedValue({ ok: true });
  const { container, unmount } = await renderPage();
  await vi.waitFor(() => expect(container.querySelector("form")).not.toBeNull());
  const form = container.querySelector("form")!;
  await act(async () => form.requestSubmit());
  expect(form.querySelectorAll('[aria-invalid="true"]')).toHaveLength(5);
  expect(mocks.requestCompanyInvoice).not.toHaveBeenCalled();
  const details = {
    buyerName: "Test Buyer",
    companyName: "",
    phone: "0900000000",
    address: "Test address",
    taxId: "0000000000-001",
    email: "vat@example.test",
  };
  for (const [name, v] of Object.entries(details))
    (form.elements.namedItem(name) as HTMLInputElement).value = v;
  await act(async () => form.requestSubmit());
  await vi.waitFor(() =>
    expect(mocks.requestCompanyInvoice).toHaveBeenCalledWith({ orderId: pendingOrder.id, details }),
  );
  await vi.waitFor(() =>
    expect(form.querySelector('[role="status"]')?.textContent).toBe("VAT invoice details saved"),
  );
  await unmount();
});

it("deletes the saved invoice details only after a confirmation", async () => {
  const invoiceDetails = { buyerName: "Test Buyer", email: "vat@example.test" };
  mocks.getOrder
    .mockResolvedValueOnce({ ...pendingOrder, invoiceDetails })
    .mockResolvedValue(pendingOrder);
  mocks.eraseInvoiceDetails.mockResolvedValue({ ok: true });
  const { container, unmount } = await renderPage();
  const button = (label: string, from: ParentNode = document) =>
    [...from.querySelectorAll("button")].find(({ textContent }) => textContent === label);
  const buyer = () => container.querySelector<HTMLInputElement>("#invoice-buyerName")?.value;
  await vi.waitFor(() => expect(buyer()).toBe("Test Buyer"));
  await act(async () => button("Delete saved details", container)!.click());
  expect(mocks.eraseInvoiceDetails).not.toHaveBeenCalled();
  await act(async () => button("Delete")!.click());
  await vi.waitFor(() => expect(buyer()).toBe(""));
  expect(mocks.eraseInvoiceDetails).toHaveBeenCalledTimes(1);
  expect(button("Delete saved details", container)).toBeUndefined();
  await unmount();
});

it.each([
  ["requested", true],
  ["issued", false],
] as const)("offers no deletion for %s details", async (companyInvoice, hasForm) => {
  mocks.getOrder.mockResolvedValue({
    ...pendingOrder,
    companyInvoice,
    ...(hasForm && { invoiceDetails: { email: "vat@example.test" } }),
  });
  const { container, unmount } = await renderPage();
  await vi.waitFor(() => expect(container.textContent).toContain(pendingOrder.code));
  expect(Boolean(container.querySelector("form"))).toBe(hasForm);
  expect(container.textContent).not.toContain("Delete saved details");
  await unmount();
});

it("rechecks an open order at expiry and hides the old QR while waiting for confirmation", async () => {
  const now = new Date("2030-01-01T12:29:59.000Z");
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(now);
  const refreshed = deferred<BillingOrder>();
  mocks.getOrder.mockResolvedValueOnce(pendingOrder).mockReturnValueOnce(refreshed.promise);
  const { container, unmount } = await renderPage();
  try {
    await act(async () => vi.advanceTimersByTimeAsync(25));
    const qr = () => container.querySelector("img[alt='Bank transfer QR code']");
    expect(qr()).not.toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(qr()).toBeNull();
    expect(container.textContent).not.toContain(pendingOrder.payment.accountNumber);
    expect(mocks.getOrder).toHaveBeenCalledTimes(2);
    await act(async () => {
      refreshed.resolve({ ...pendingOrder, status: "expired" });
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(container.textContent).toContain("Payment order expired");
    expect(mocks.createOrder).not.toHaveBeenCalled();
    expect(mocks.getOrder).toHaveBeenCalledTimes(2);
  } finally {
    await unmount();
    vi.useRealTimers();
  }
});

it("uses server time for a partial payment and keeps the draft when the balance changes", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2030-01-01T12:35:00.000Z"));
  const fresh = deferred<BillingOrder>();
  const partial = {
    ...pendingOrder,
    status: "underpaid" as const,
    receivedAmount: 100_000,
    refreshAfterMs: 1000,
  };
  mocks.getOrder.mockResolvedValueOnce(partial).mockReturnValueOnce(fresh.promise);
  const { container, unmount } = await renderPage();
  try {
    await act(async () => vi.advanceTimersByTimeAsync(25));
    const company = container.querySelector<HTMLInputElement>("#invoice-company")!;
    company.value = "Công ty mẫu";
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(container.querySelector("button[aria-label^='Copy']")).toBeNull();
    expect(container.textContent).not.toContain("199.000");
    await act(async () => {
      fresh.resolve({
        ...partial,
        amount: 309_000,
        refreshAfterMs: 0,
        payment: { ...partial.payment, qrUrl: "https://example.test/new-qr" },
      });
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(container.textContent).toContain("Còn thiếu 209.000 đ");
    expect(container.querySelector<HTMLInputElement>("#invoice-company")?.value).toBe(
      "Công ty mẫu",
    );
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(mocks.getOrder).toHaveBeenCalledTimes(2);
    expect(mocks.createOrder).not.toHaveBeenCalled();
  } finally {
    await unmount();
    vi.useRealTimers();
  }
});

it.each([true, false])(
  "keeps transfer details during refresh before expiry (unexpired: %s)",
  async (unexpired) => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(Date.parse(pendingOrder.expiresAt) + (unexpired ? -5000 : 1)));
    const refreshed = deferred<BillingOrder>();
    mocks.getOrder.mockResolvedValueOnce(pendingOrder).mockReturnValueOnce(refreshed.promise);
    const { container, unmount } = await renderPage();
    try {
      await act(async () => vi.advanceTimersByTimeAsync(25));
      expect(container.textContent).toContain(pendingOrder.code);
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(Boolean(container.querySelector("img[alt='Bank transfer QR code']"))).toBe(unexpired);
      expect(Boolean(container.querySelector("button[aria-label^='Copy']"))).toBe(unexpired);
      expect(container.textContent?.includes(pendingOrder.payment.accountNumber)).toBe(unexpired);
      await act(async () => {
        refreshed.reject(
          Object.assign(
            new Error(
              "Thông tin thanh toán đã thay đổi. Đừng chuyển tiền cho đơn này. Vui lòng liên hệ hỗ trợ để kiểm tra.",
            ),
            { code: "CONFLICT" },
          ),
        );
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        "Payment details have changed. Do not transfer money for this order. Contact support.",
      );
      expect(container.textContent).not.toContain(pendingOrder.code);
      expect(mocks.createOrder).not.toHaveBeenCalled();
    } finally {
      await unmount();
      vi.useRealTimers();
    }
  },
);

it.each(["initial", "background"])(
  "rechecks after returning from the bank even with a delayed %s read",
  async (phase) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const late = deferred<BillingOrder>();
    const paid = { ...pendingOrder, status: "paid", receivedAmount: pendingOrder.amount };
    if (phase === "background") mocks.getOrder.mockResolvedValueOnce(pendingOrder);
    mocks.getOrder.mockReturnValueOnce(late.promise).mockResolvedValue(paid);
    const { container, unmount } = await renderPage();
    try {
      await act(async () => vi.advanceTimersByTimeAsync(25));
      if (phase === "background") {
        expect(container.textContent).toContain(pendingOrder.code);
        await act(async () => {
          mocks.emitFrame?.({ type: "organizations" });
          await vi.advanceTimersByTimeAsync(10);
        });
      }
      expect(mocks.getOrder).toHaveBeenCalledTimes(phase === "initial" ? 1 : 2);
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await vi.advanceTimersByTimeAsync(25);
      });
      expect(container.textContent).toContain("Payment confirmed");
      await act(async () => {
        late.resolve(pendingOrder);
        await vi.advanceTimersByTimeAsync(25);
      });
      expect(container.textContent).toContain("Payment confirmed");
      expect(container.querySelector("img[alt='Bank transfer QR code']")).toBeNull();
      expect(container.textContent).not.toContain(pendingOrder.code);
      expect(mocks.createOrder).not.toHaveBeenCalled();
    } finally {
      await unmount();
      vi.useRealTimers();
    }
  },
);

it("reads the order in the Space its address names, not the one another tab selected", async () => {
  mocks.getOrder.mockResolvedValue(pendingOrder);
  const { container, unmount } = await renderPage("/billing/pay/ord_1?space=space-2");
  await vi.waitFor(() => expect(container.textContent).toContain("VNBABC12345"));
  expect(new Set(mocks.spaces)).toEqual(new Set(["space-2"]));
  await unmount();
});

it.each(["", "?space=../other"])(
  "follows the selected Space for an address with %j",
  async (query) => {
    mocks.getOrder.mockResolvedValue(pendingOrder);
    const { container, unmount } = await renderPage(`/billing/pay/ord_1${query}`);
    await vi.waitFor(() => expect(container.textContent).toContain("VNBABC12345"));
    expect(mocks.spaces).not.toContain("space-2");
    expect(mocks.spaces.every((space) => space === "space-1")).toBe(true);
    await unmount();
  },
);

it.each([
  [undefined, "The extra amount extended your plan."],
  [20, "The extra amount bought additional credits."],
] as const)(
  "explains how an extra transfer amount was used (top-up credits: %s)",
  async (credits, message) => {
    mocks.getOrder.mockResolvedValue({
      ...pendingOrder,
      status: "paid",
      receivedAmount: pendingOrder.amount + 42_000,
      extraCredits: credits ? 1 : undefined,
      credits,
    });
    const { container, unmount } = await renderPage();
    try {
      await vi.waitFor(() => expect(container.textContent).toContain(message));
    } finally {
      await unmount();
    }
  },
);

it("acknowledges a small surplus without claiming it bought credits", async () => {
  mocks.getOrder.mockResolvedValue({
    ...pendingOrder,
    status: "paid",
    credits: 20,
    receivedAmount: pendingOrder.amount + 1,
    extraCredits: 0,
  });
  const { container, unmount } = await renderPage();
  await vi.waitFor(() =>
    expect(container.textContent).toContain("We received your full transfer."),
  );
  expect(container.textContent).not.toContain("bought additional credits");
  await unmount();
});
it("opens plan choice when a new top-up requires a plan", async () => {
  mocks.getOrder.mockResolvedValue({ ...pendingOrder, status: "expired", credits: 20 });
  mocks.createTopUpOrder.mockRejectedValue(
    Object.assign(new Error("Hãy chọn gói trước khi nạp thêm credits."), {
      code: "TOP_UP_PLAN_REQUIRED",
    }),
  );
  mocks.selectSpace.mockReturnValue(true);
  const { container, unmount } = await renderPage("/billing/pay/ord_1?space=space-2");
  try {
    const button = (label: string) =>
      [...container.querySelectorAll("button")].find((node) => node.textContent === label);
    await vi.waitFor(() => expect(button("Create new payment order")).toBeDefined());
    await act(async () => button("Create new payment order")!.click());
    await vi.waitFor(() => expect(button("Choose a plan")).toBeDefined());
    await act(async () => button("Choose a plan")!.click());
    expect(mocks.selectSpace).toHaveBeenCalledWith("space-2");
    expect(container.querySelector('[data-testid="app-home"]')?.textContent).toBe("Home?plans");
  } finally {
    await unmount();
  }
});
