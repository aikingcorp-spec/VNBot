// @vitest-environment ctrl-dom
import { i18n } from "@lingui/core";
import type { ComputerSizeSetting } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { spaceQueries } from "../../lib/query/query";
import { CloudComputerSizes, ComputerSizeRow, useCloudComputers } from "./CloudComputerSizes";

const cloudComputers = vi.hoisted(() => ({ size: { get: vi.fn(), set: vi.fn() } }));
const computer = vi.hoisted(() => ({ stop: vi.fn(), boot: vi.fn() }));
vi.mock("../../lib/query/rpc", () => {
  const rpc = { cloudComputers, computer };
  return { rpc, rpcForSpace: () => rpc, createSpaceRpc: () => rpc, selectedSpaceId: () => null };
});
const toastError = vi.hoisted(() => vi.fn());
vi.mock("@rakazo/ui-web", () => ({
  toast: { error: toastError },
  Field: ({
    orientation: _orientation,
    ...props
  }: ComponentProps<"div"> & { orientation?: string }) => <div {...props} />,
  FieldLabel: ({ htmlFor: _htmlFor, ...props }: ComponentProps<"label">) => <span {...props} />,
  Button: ({
    size: _size,
    variant: _variant,
    ...props
  }: ComponentProps<"button"> & {
    size?: string;
    variant?: string;
  }) => <button {...props} />,
  RadioGroup: ({
    value,
    disabled,
    onValueChange,
    children,
  }: {
    value: string;
    disabled: boolean;
    onValueChange: (value: string) => void;
    children: ReactNode;
  }) => (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a test double; the items are real buttons.
    <fieldset
      data-value={value}
      disabled={disabled}
      onClick={(event) => {
        const next = (event.target as HTMLElement).dataset.level;
        if (next && next !== value) onValueChange(next);
      }}
    >
      {children}
    </fieldset>
  ),
  RadioGroupItem: ({ value }: { value: string }) => <button type="button" data-level={value} />,
  OptionSelect: ({
    value,
    options,
    disabled,
    onValueChange,
    "data-testid": testId,
  }: {
    value: string;
    options: Array<{ value: string; label: string }>;
    disabled: boolean;
    onValueChange: (value: string) => void;
    "data-testid": string;
  }) => (
    <select
      aria-label={testId}
      data-testid={testId}
      disabled={disabled}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

const account: ComputerSizeSetting = {
  savedSize: "standard",
  size: "standard",
  available: ["standard", "large"],
  canManage: true,
};
const space: ComputerSizeSetting = { ...account, savedSize: null, size: null };
const key = (scope: "account" | "space") =>
  spaceQueries(null, null).cloudComputers.size.get.queryKey({ input: { scope } });

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
  notifyManager.setScheduler((callback) => callback());
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function SpaceSize() {
  const { data } = useCloudComputers("space");
  return data ? <ComputerSizeRow scope="space" setting={data} /> : null;
}

async function render(ui: ReactNode = <CloudComputerSizes />) {
  await act(async () => {
    root.render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  });
  await act(flush);
}
function select(scope: "account" | "space") {
  return host.querySelector<HTMLSelectElement>(`[data-testid="computer-size-${scope}"]`);
}

async function choose(value: string, scope: "account" | "space" = "account") {
  const control = select(scope);
  if (!control) throw new Error("Missing computer size");
  await act(async () => {
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(flush);
}

it("keeps a confirmed size when the setting cannot refresh", async () => {
  cloudComputers.size.get.mockResolvedValueOnce(account).mockRejectedValue(new Error("offline"));
  cloudComputers.size.set.mockResolvedValue({ ok: true });
  await render();
  expect(select("account")?.value).toBe("standard");
  await choose("large");

  expect(cloudComputers.size.set).toHaveBeenCalledWith({ scope: "account", size: "large" });
  expect(cloudComputers.size.get).toHaveBeenCalledTimes(2);
  expect(select("account")?.value).toBe("large");
  expect(client.getQueryData(key("account"))?.savedSize).toBe("large");
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Applies on next start.");
  expect(toastError).not.toHaveBeenCalled();
});

it("leaves the previous size and shows the error when the save fails", async () => {
  cloudComputers.size.get.mockResolvedValue(account);
  cloudComputers.size.set.mockRejectedValue({ code: "INTERNAL_SERVER_ERROR" });
  await render();
  await choose("large");

  expect(cloudComputers.size.get).toHaveBeenCalledOnce();
  expect(select("account")?.value).toBe("standard");
  expect(client.getQueryData(key("account"))).toEqual(account);
  expect(toastError).toHaveBeenCalledWith("Could not change computer size");
  expect(host.querySelector('[role="status"]')).toBeNull();
});

it("keeps the effective size allowed by a newer read while remembering the confirmed choice", async () => {
  const saving = deferred<{ ok: true }>();
  const refreshed: ComputerSizeSetting = { ...account, available: ["standard"] };
  cloudComputers.size.get
    .mockResolvedValueOnce(account)
    .mockResolvedValueOnce(refreshed)
    .mockRejectedValue(new Error("offline"));
  cloudComputers.size.set.mockReturnValue(saving.promise);
  await render();
  await choose("large");
  await act(async () => client.invalidateQueries({ queryKey: key("account") }));
  await act(async () => saving.resolve({ ok: true }));
  await act(flush);

  expect(cloudComputers.size.get).toHaveBeenCalledTimes(3);
  expect(client.getQueryData(key("account"))?.available).toEqual(["standard"]);
  expect(client.getQueryData(key("account"))?.savedSize).toBe("large");
  expect(select("account")?.value).toBe("standard");
});

it("lets a Space follow the account until changed, and go back to it", async () => {
  cloudComputers.size.get.mockResolvedValueOnce(space).mockRejectedValue(new Error("offline"));
  cloudComputers.size.set.mockResolvedValue({ ok: true });
  await render(<SpaceSize />);
  expect(select("space")?.selectedOptions[0]?.textContent).toBe("Same as yours");

  await choose("large", "space");
  expect(cloudComputers.size.set).toHaveBeenLastCalledWith({ scope: "space", size: "large" });
  expect(select("space")?.value).toBe("large");

  await choose("account", "space");
  expect(cloudComputers.size.set).toHaveBeenLastCalledWith({ scope: "space", size: null });
  expect(select("space")?.selectedOptions[0]?.textContent).toBe("Same as yours");
});

it("lets a Space whose computer kept its own size go back to the account's", async () => {
  cloudComputers.size.get.mockResolvedValue({ ...space, size: "large" });
  cloudComputers.size.set.mockResolvedValue({ ok: true });
  await render(<SpaceSize />);
  expect(select("space")?.value).toBe("large");

  await choose("account", "space");
  expect(cloudComputers.size.set).toHaveBeenCalledWith({ scope: "space", size: null });
});

it("shows the measured backup size on the affected computer in settings", async () => {
  cloudComputers.size.get.mockResolvedValue({
    ...account,
    backupWarnings: [
      {
        id: "cloud-test",
        name: "Team",
        backupWarning: { reason: "bytes", size: 6657199309, limit: 5368709120 },
      },
    ],
  });
  await render();
  expect(host.textContent).toContain("Team");
  const warning = host.querySelector<HTMLButtonElement>('[data-slot="disclosure"] button')!;
  expect(warning.textContent).toMatch(/Backup skipped.*6\.21\s*GB.*5\s*GB/);
  await click(warning);
  expect(host.textContent).toContain("Máy bot chưa được sao lưu (6,2 GiB / giới hạn 5 GiB).");
});

it("keeps a backup warning but offers no size when the plan sets it", async () => {
  cloudComputers.size.get.mockResolvedValue({
    ...account,
    available: ["small"],
    size: "small",
    fixedByPlan: true,
    backupWarnings: [
      {
        id: "computer-1",
        name: "Example bot",
        backupWarning: { reason: "bytes", limit: 5e9, size: 9e9 },
      },
    ],
  });
  await render(<CloudComputerSizes />);
  await vi.waitFor(() => expect(host.textContent).toContain("Example bot"));
  expect(host.querySelector("select")).toBeNull();
  expect(host.textContent).not.toMatch(/small|large/i);
});

const prepaid: ComputerSizeSetting = {
  savedSize: null,
  size: "standard",
  available: ["small", "standard"],
  canManage: true,
  credits: {
    left: 1350,
    levels: [
      { size: "small", creditsPerHour: 10 },
      { size: "standard", creditsPerHour: 20 },
      { size: "large", creditsPerHour: 40, plan: "pro" },
    ],
    restarts: [],
  },
};
const level = (size: string) =>
  host.querySelector<HTMLElement>(`[data-testid="computer-power-${size}"]`);
const click = async (target: Element | null | undefined) => {
  if (!target) throw new Error("Missing control");
  await act(async () => (target as HTMLElement).click());
  await act(flush);
};
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent === label);

it("shows each power level's rate and how long the credits left last at it", async () => {
  cloudComputers.size.get.mockResolvedValue(prepaid);
  await render();

  expect(host.textContent).toContain("Sức mạnh máy");
  expect(host.textContent).toContain("Còn 1,350 credits");
  expect(level("small")?.textContent).toBe("Nhẹ10 credits mỗi giờDùng được khoảng 135 giờ");
  expect(level("standard")?.textContent).toBe("Thường20 credits mỗi giờDùng được khoảng 67 giờ");
  expect(level("large")?.textContent).toBe("Mạnh40 credits mỗi giờCó trên gói Pro");
  expect(host.querySelector("select")).toBeNull();
  expect(host.textContent).not.toMatch(/vCPU|GB|×/);
});

it("never rounds the time left up", async () => {
  cloudComputers.size.get.mockResolvedValue({
    ...prepaid,
    credits: { ...prepaid.credits!, left: 39 },
  });
  await render();

  expect(level("small")?.textContent).toContain("Dùng được khoảng 3 giờ 54 phút");
  expect(level("large")?.textContent).not.toContain("Dùng được");
  expect(level("standard")?.textContent).toContain("Dùng được khoảng 1 giờ 57 phút");
});

it("does not say out of credits while credits remain, even under a minute left", async () => {
  cloudComputers.size.get.mockResolvedValue({
    ...prepaid,
    credits: {
      ...prepaid.credits!,
      left: 1,
      levels: [
        { size: "small", creditsPerHour: 20 },
        { size: "standard", creditsPerHour: 80 },
      ],
    },
  });
  await render();

  expect(level("small")?.textContent).toContain("Dùng được khoảng 3 phút");
  expect(level("standard")?.textContent).toContain("Dưới 1 phút");
  expect(level("standard")?.textContent).not.toContain("Đã hết credits");

  client.clear();
  cloudComputers.size.get.mockResolvedValue({
    ...prepaid,
    credits: {
      ...prepaid.credits!,
      left: 0,
      levels: [{ size: "small", creditsPerHour: 20 }],
    },
  });
  await render();

  expect(level("small")?.textContent).toContain("Đã hết credits");
});

it("saves a chosen level, and asks for an upgrade instead of saving a locked one", async () => {
  cloudComputers.size.get.mockResolvedValue(prepaid);
  cloudComputers.size.set.mockResolvedValue({ ok: true });
  const onUpgrade = vi.fn();
  await render(<CloudComputerSizes onUpgrade={onUpgrade} />);

  await click(level("large")?.querySelector("button"));
  expect(cloudComputers.size.set).not.toHaveBeenCalled();
  await click(button("Upgrade"));
  expect(onUpgrade).toHaveBeenCalledOnce();

  await click(level("small")?.querySelector("button"));
  expect(cloudComputers.size.set).toHaveBeenCalledWith({ scope: "account", size: "small" });
});

it("says a running computer must restart for the new level, and restarts it", async () => {
  const restarting: ComputerSizeSetting = {
    ...prepaid,
    credits: {
      ...prepaid.credits!,
      restarts: [{ botId: "bot-a", name: null, runningSize: "standard", nextSize: "small" }],
    },
  };
  cloudComputers.size.get.mockResolvedValueOnce(restarting).mockResolvedValue(prepaid);
  computer.stop.mockResolvedValue({});
  computer.boot.mockResolvedValue({});
  await render();

  expect(host.textContent).toContain("đang chạy ở mức Thường. Mức Nhẹ áp dụng");
  expect(host.textContent).toContain("File vẫn giữ nguyên, chương trình đang chạy sẽ dừng.");
  expect(computer.stop).not.toHaveBeenCalled();
  await click(button("Khởi động lại ngay"));

  expect(computer.stop).toHaveBeenCalledWith({ botId: "bot-a" });
  expect(computer.boot).toHaveBeenCalledWith({ botId: "bot-a" });
  expect(computer.stop.mock.invocationCallOrder[0]).toBeLessThan(
    computer.boot.mock.invocationCallOrder[0]!,
  );
  expect(host.textContent).not.toContain("đang chạy ở mức");
});

it("reads the computers again when a restart fails", async () => {
  cloudComputers.size.get.mockResolvedValue({
    ...prepaid,
    credits: {
      ...prepaid.credits!,
      restarts: [
        { botId: "bot-a", name: "Researcher", runningSize: "standard", nextSize: "small" },
      ],
    },
  });
  computer.stop.mockResolvedValue({});
  computer.boot.mockRejectedValue(new Error("unavailable"));
  await render();
  await click(button("Khởi động lại ngay"));

  expect(cloudComputers.size.get).toHaveBeenCalledTimes(2);
  expect(toastError).toHaveBeenCalled();
});
