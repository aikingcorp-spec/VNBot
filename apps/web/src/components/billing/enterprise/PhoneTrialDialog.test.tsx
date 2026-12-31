// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.flatMap((part, index) => [part, values[index] ?? ""]).join("");
  return {
    useLingui: () => ({ t, i18n: { locale: "en" } }),
    Trans: ({ children }: { children?: ReactNode }) => children,
  };
});

vi.mock("@rakazo/ui-web", () => {
  const Button = ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />;
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button,
    Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogContent: Container,
    DialogDescription: Container,
    DialogHeader: Container,
    DialogTitle: Container,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
  };
});

// The loader has its own tests; here it only has to be asked at the right moment.
const deviceCheck = vi.hoisted(() => ({ start: vi.fn() }));
vi.mock("../../../lib/billing/enterprise/trial-device", () => ({
  startTrialDeviceCheck: deviceCheck.start,
}));

const { billing } = vi.hoisted(() => ({
  billing: { requestTrialCode: vi.fn(), verifyTrialCode: vi.fn() },
}));
vi.mock("../../../lib/query/rpc", () => ({
  rpc: { billing },
  createSpaceRpc: () => ({ billing }),
  rpcForSpace: () => ({ billing }),
  selectedSpaceId: () => null,
}));

import { createQueryRoot as createRoot } from "../../../lib/query/query-root.test-support";
import { PhoneTrialDialog, PhoneTrialTerms } from "./PhoneTrialDialog";

beforeEach(() => {
  billing.requestTrialCode.mockReset();
  billing.verifyTrialCode.mockReset();
  deviceCheck.start.mockReset().mockReturnValue(async () => undefined);
  i18n.loadAndActivate({ locale: "en", messages: {} });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  document.body.innerHTML = "";
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

function setNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("requests a verification code and verifies it to activate the cardless trial", async () => {
  const requestTrialCode = billing.requestTrialCode.mockImplementation(async () => ({
    ok: true as const,
    expiresInSeconds: 600,
    resendAfterSeconds: 60,
  }));
  const verifyTrialCode = billing.verifyTrialCode.mockImplementation(async () => ({
    ok: true as const,
    trialEndsAt: "2030-01-08T00:00:00.000Z",
  }));
  const onOpenChange = vi.fn();
  const onGranted = vi.fn();

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <PhoneTrialDialog open onOpenChange={onOpenChange} trialDays={7} onGranted={onGranted} />,
    );
  });

  expect(container.textContent).toContain("7-day Standard trial");
  expect(container.textContent).toContain("about 10 hours of bot work");
  expect(container.textContent).toContain("through Zalo");
  const phoneInput = container.querySelector("#trial-phone-input") as HTMLInputElement;
  await act(async () => {
    setNativeValue(phoneInput, "0912345678");
  });
  const form = container.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  await vi.waitFor(() => expect(requestTrialCode).toHaveBeenCalledWith({ phone: "0912345678" }));

  const codeInput = await vi.waitFor(() => {
    const el = container.querySelector("#trial-code-input") as HTMLInputElement | null;
    expect(el).not.toBeNull();
    return el!;
  });
  await act(async () => {
    setNativeValue(codeInput, "654321");
  });
  const codeForm = container.querySelector("form")!;
  await act(async () => {
    codeForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  await vi.waitFor(() =>
    expect(verifyTrialCode).toHaveBeenCalledWith({ phone: "0912345678", code: "654321" }),
  );
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onGranted).toHaveBeenCalledTimes(1);

  await act(() => root.unmount());
});

it("B04 counts down a server refusal and enables sending again at expiry", async () => {
  const refused = Object.assign(new Error("Vui lòng thử lại sau 600 giây."), {
    data: { retryAfterSeconds: 600 },
  });
  billing.requestTrialCode.mockRejectedValue(refused);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    await act(async () =>
      root.render(
        <PhoneTrialDialog open onOpenChange={vi.fn()} trialDays={7} onGranted={vi.fn()} />,
      ),
    );
    await act(async () => setNativeValue(container.querySelector("input")!, "0912345678"));
    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const send = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(send.disabled).toBe(true);
    await act(async () => vi.advanceTimersByTime(599000));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Try again in 1s.");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(send.disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
    vi.useRealTimers();
  }
});

it("closes the verification form when commercial billing is unavailable", async () => {
  billing.requestTrialCode.mockRejectedValue(new Error("Prepaid billing is not enabled"));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <PhoneTrialDialog open onOpenChange={vi.fn()} trialDays={7} onGranted={vi.fn()} />,
      ),
    );
    await act(async () => setNativeValue(container.querySelector("input")!, "0912345678"));
    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(container.textContent).toBe("Billing is not available yet");
    expect(container.querySelector("form")).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it("states the trial in credits, without hours or machine sizes", () => {
  const cloudPricing = {
    trialHours: 17,
    trialStorageGB: 7,
    trialCredits: 500,
    listMonthlyVnd: { standard: 1, pro: 2 },
  };
  const text = renderToStaticMarkup(
    <PhoneTrialTerms trialDays={12} cloudPricing={cloudPricing} />,
  ).replaceAll("<!-- -->", "");
  expect(text).toContain("Dùng thử 12 ngày với 500 credits cho máy bot và 7 GB lưu trữ tệp.");
  expect(text).not.toMatch(/giờ máy tính|vCPU/);
});

async function submit(container: HTMLElement, selector: string, value: string) {
  await act(async () => setNativeValue(container.querySelector(selector)!, value));
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

it("checks the device only once the phone step is open, and sends its event with both calls", async () => {
  let events = 0;
  const collect = vi.fn(async () => `event-${++events}`);
  deviceCheck.start.mockReturnValue(collect);
  const requestTrialCode = billing.requestTrialCode.mockImplementation(async () => ({
    ok: true,
    resendAfterSeconds: 60,
  }));
  const verifyTrialCode = billing.verifyTrialCode.mockImplementation(async () => ({}));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const dialog = (open: boolean) => (
    <PhoneTrialDialog open={open} onOpenChange={vi.fn()} trialDays={7} onGranted={vi.fn()} />
  );
  try {
    await act(async () => root.render(dialog(false)));
    expect(deviceCheck.start).not.toHaveBeenCalled();
    await act(async () => root.render(dialog(true)));
    expect(deviceCheck.start).toHaveBeenCalledExactlyOnceWith(
      { billing },
      {
        open: expect.any(AbortSignal),
      },
    );
    expect(collect).not.toHaveBeenCalled();

    await submit(container, "#trial-phone-input", "0912345678");
    await vi.waitFor(() =>
      expect(requestTrialCode).toHaveBeenCalledWith({
        phone: "0912345678",
        deviceEvent: "event-1",
      }),
    );
    await vi.waitFor(() => expect(container.querySelector("#trial-code-input")).not.toBeNull());
    await submit(container, "#trial-code-input", "654321");
    await vi.waitFor(() =>
      expect(verifyTrialCode).toHaveBeenCalledWith({
        phone: "0912345678",
        code: "654321",
        deviceEvent: "event-1",
      }),
    );
    expect(collect).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
  }
});

it.each(["request", "verify"])("offers contact and plans for a %s trial refusal", async (stage) => {
  const refused = Object.assign(new Error("Không thể mở gói dùng thử."), {
    code: "TRIAL_START_UNAVAILABLE",
  });
  billing.requestTrialCode.mockResolvedValue({ resendAfterSeconds: 60 });
  if (stage === "request") billing.requestTrialCode.mockRejectedValueOnce(refused);
  else billing.verifyTrialCode.mockRejectedValueOnce(refused);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const onOpenChange = vi.fn();
  try {
    await act(async () =>
      root.render(
        <PhoneTrialDialog open onOpenChange={onOpenChange} trialDays={7} onGranted={vi.fn()} />,
      ),
    );
    await submit(container, "#trial-phone-input", "0912345678");
    if (stage === "verify") await submit(container, "#trial-code-input", "654321");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "This account or phone number may have already used a free trial.",
    );
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.some((node) => node.textContent === "Contact support")).toBe(true);
    await act(async () => buttons.find((node) => node.textContent === "Choose a plan")!.click());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  } finally {
    await act(() => root.unmount());
  }
});

it("shows remaining checks and clears the lockout when changing the number", async () => {
  billing.requestTrialCode.mockResolvedValue({ resendAfterSeconds: 60 });
  billing.verifyTrialCode
    .mockRejectedValueOnce(
      Object.assign(new Error("Mã xác minh không đúng."), {
        code: "PHONE_CODE_INVALID",
        data: { remainingChecks: 2 },
      }),
    )
    .mockRejectedValueOnce(
      Object.assign(new Error("Vui lòng thử lại sau 600 giây."), {
        data: { retryAfterSeconds: 600, remainingChecks: 0 },
      }),
    );
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <PhoneTrialDialog open onOpenChange={vi.fn()} trialDays={7} onGranted={vi.fn()} />,
      ),
    );
    await submit(container, "#trial-phone-input", "0912345678");
    await submit(container, "#trial-code-input", "654321");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Verification attempts left (2).",
    );
    await submit(container, "#trial-code-input", "123456");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Try again in");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Verification attempts left (0).",
    );
    const change = [...container.querySelectorAll("button")].find(
      (node) => node.textContent === "Change number",
    );
    await act(async () => change!.click());
    await act(async () =>
      setNativeValue(container.querySelector("#trial-phone-input")!, "0900000000"),
    );
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(
      false,
    );
  } finally {
    await act(() => root.unmount());
  }
});
